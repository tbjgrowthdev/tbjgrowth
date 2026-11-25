"use server";

import { normalizeSchemaJsonInput } from "@/lib/json-ld";
import { prisma } from "@/lib/prisma";
import { contentInputError } from "@/lib/admin-input";
import { revalidatePath, revalidatePublicSite } from "@/lib/revalidate";
import { slugify } from "@/lib/utils";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { TRANSITIONS, transitionContent, type WorkflowAction } from "@/lib/workflow";
import { guardMutation } from "@/lib/action-guard";
import { sanitizeRichText } from "@/lib/sanitize";
import { logAudit } from "@/lib/audit-log";
import { recordVersion } from "@/lib/versioning";
import { checkStale } from "@/lib/stale-check";
import { syncTaxonomy } from "@/lib/content-relations";
import { captureError } from "@/lib/error-monitor";
import { checkDeleteDependencies, deleteAuditLabel, type DeleteOptions } from "@/lib/dependency-check";

// Metadata only — excludes content so the audit log doesn't bloat. The SEO
// fields here are read back out by lib/seo-change-log to build the SEO
// Change Impact log, so keep this in parity with SEO_CHANGE_FIELDS.
function postSnapshot(post: Record<string, unknown>) {
  return {
    title: post.title,
    slug: post.slug,
    status: post.status,
    isIndexable: post.isIndexable,
    allowFollow: post.allowFollow,
    metaTitle: post.metaTitle,
    metaDescription: post.metaDescription,
    focusKeyword: post.focusKeyword,
    secondaryKeywords: post.secondaryKeywords,
    canonicalUrl: post.canonicalUrl,
    schemaJson: post.schemaJson,
    ogImage: post.ogImage,
    twitterCard: post.twitterCard,
    ogTitle: post.ogTitle,
    ogDescription: post.ogDescription,
    twitterTitle: post.twitterTitle,
    twitterDescription: post.twitterDescription,
    twitterImage: post.twitterImage,
    maxSnippet: post.maxSnippet,
    maxImagePreview: post.maxImagePreview,
    maxVideoPreview: post.maxVideoPreview,
    authorId: post.authorId,
    reviewerId: post.reviewerId,
    seoReviewerId: post.seoReviewerId,
    approverId: post.approverId,
    publishedAt: post.publishedAt,
  };
}

export async function getPosts() {
  try {
    await requireSession();
    return await prisma.post.findMany({
      include: { author: true, categories: true },
      orderBy: { createdAt: "desc" },
    });
  } catch (error) {
    console.error("Failed to fetch posts:", error);
    return [];
  }
}

export async function getPost(id: string) {
  try {
    await requireSession();
    return await prisma.post.findUnique({
      where: { id },
      include: { categories: true, tags: true },
    });
  } catch (error) {
    console.error("Failed to fetch post:", error);
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- checked by contentInputError (lib/admin-input.ts) before use
export async function createPost(data: any) {
  try {
    const session = await requirePermission("CREATE");
    const inputError = contentInputError(data);
    if (inputError) return { success: false, error: inputError };
    const slug = slugify(data.slug || data.title);

    if (!slug) {
      return { success: false, error: "Slug cannot be empty" };
    }
    const schemaJson = normalizeSchemaJsonInput(data.schemaJson);
    if (!schemaJson.ok) return { success: false, error: schemaJson.error };

    // Content always starts as a draft, including AI-assisted drafts — the
    // caller's requested status is never trusted directly; it only reaches
    // PUBLISHED/SCHEDULED/APPROVED through the workflow transitions below,
    // which check the matching permission (PUBLISH/SCHEDULE/APPROVE) first.
    const post = await prisma.post.create({
      data: {
        title: data.title,
        slug,
        content: sanitizeRichText(data.content),
        excerpt: data.excerpt,
        featuredImage: data.featuredImage,
        featuredImageAlt: data.featuredImageAlt,
        metaTitle: data.metaTitle,
        metaDescription: data.metaDescription,
        focusKeyword: data.focusKeyword,
        secondaryKeywords: data.secondaryKeywords,
        canonicalUrl: data.canonicalUrl,
        twitterCard: data.twitterCard,
        ogImage: data.ogImage,
        ogTitle: data.ogTitle,
        ogDescription: data.ogDescription,
        twitterTitle: data.twitterTitle,
        twitterDescription: data.twitterDescription,
        twitterImage: data.twitterImage,
        schemaJson: schemaJson.value,
        status: "DRAFT",
        isIndexable: data.isIndexable ?? true,
        allowFollow: data.allowFollow ?? true,
        maxSnippet: data.maxSnippet ?? -1,
        maxImagePreview: data.maxImagePreview || "large",
        maxVideoPreview: data.maxVideoPreview ?? -1,
        authorId: session.user.id,
        categories: data.categoryIds?.length ? { connect: data.categoryIds.map((id: string) => ({ id })) } : undefined,
        tags: data.tagIds?.length ? { connect: data.tagIds.map((id: string) => ({ id })) } : undefined,
      },
    });
    revalidatePath("/admin/posts");
    revalidatePath("/blog");
    await logAudit({
      action: "create",
      category: "Content",
      entityType: "Post",
      entityId: post.id,
      entityLabel: post.title,
      after: postSnapshot(post),
    });
    await recordVersion(
      "POST",
      post.id,
      { ...post, categories: (data.categoryIds || []).map((id: string) => ({ id })), tags: (data.tagIds || []).map((id: string) => ({ id })) },
      { id: session.user.id, name: session.user.name ?? null, email: session.user.email ?? null },
      data.changeSummary || "Initial version"
    );
    return { success: true, data: post };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to create post:", error);
    if (error.code === "P2002") {
      return { success: false, error: "A post with this slug already exists" };
    }
    return { success: false, error: "Failed to create post" };
  }
}

// The last meaningful line of an error (Prisma puts the actual reason last), for showing to the admin.
function shortReason(error: unknown): string {
  const lines = String((error as { message?: string } | null)?.message || error || "unknown error")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] || "unknown error").slice(0, 200);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- checked by contentInputError (lib/admin-input.ts) before use
export async function updatePost(id: string, data: any) {
  try {
    const session = await requirePermission("EDIT");
    const inputError = contentInputError(data, { partial: true });
    if (inputError) return { success: false, error: inputError };
    const slug = slugify(data.slug || data.title);

    if (!slug) {
      return { success: false, error: "Slug cannot be empty" };
    }
    const schemaJson = normalizeSchemaJsonInput(data.schemaJson);
    if (!schemaJson.ok) return { success: false, error: schemaJson.error };

    const before = await prisma.post.findUnique({ where: { id } });
    if (!before) {
      return { success: false, error: "Post not found" };
    }
    const staleError = checkStale(data.expectedUpdatedAt, before.updatedAt);
    if (staleError) {
      return { success: false, error: staleError, stale: true };
    }

    // Status moves through transitionContent()/the workflow actions below,
    // not through this general-purpose save — editing content never changes
    // its lifecycle stage as a side effect.
    const post = await prisma.post.update({
      where: { id },
      data: {
        title: data.title,
        slug,
        content: sanitizeRichText(data.content),
        excerpt: data.excerpt,
        featuredImage: data.featuredImage,
        featuredImageAlt: data.featuredImageAlt,
        metaTitle: data.metaTitle,
        metaDescription: data.metaDescription,
        focusKeyword: data.focusKeyword,
        secondaryKeywords: data.secondaryKeywords,
        canonicalUrl: data.canonicalUrl,
        twitterCard: data.twitterCard,
        ogImage: data.ogImage,
        ogTitle: data.ogTitle,
        ogDescription: data.ogDescription,
        twitterTitle: data.twitterTitle,
        twitterDescription: data.twitterDescription,
        twitterImage: data.twitterImage,
        schemaJson: schemaJson.value,
        isIndexable: data.isIndexable ?? true,
        allowFollow: data.allowFollow ?? true,
        maxSnippet: data.maxSnippet ?? -1,
        maxImagePreview: data.maxImagePreview || "large",
        maxVideoPreview: data.maxVideoPreview ?? -1,
      },
    });
    // Not a nested { set } on the update above — that needs a transaction,
    // which the production Neon HTTP adapter rejects (lib/content-relations.ts).
    await syncTaxonomy("POST", id, { categoryIds: data.categoryIds, tagIds: data.tagIds });
    revalidatePath("/admin/posts");
    revalidatePath(`/admin/posts/${id}`);
    revalidatePath("/blog");
    revalidatePath(`/blog/${slug}`);
    await logAudit({
      action: "update",
      category: "Content",
      entityType: "Post",
      entityId: post.id,
      entityLabel: post.title,
      before: before ? postSnapshot(before) : undefined,
      after: postSnapshot(post),
    });
    await recordVersion(
      "POST",
      post.id,
      { ...post, categories: (data.categoryIds || []).map((id: string) => ({ id })), tags: (data.tagIds || []).map((id: string) => ({ id })) },
      { id: session.user.id, name: session.user.name ?? null, email: session.user.email ?? null },
      data.changeSummary
    );
    return { success: true, data: post };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to update post:", error);
    if (error.code === "P2002") {
      return { success: false, error: "A post with this slug already exists" };
    }
    // Recorded in ErrorLog (Monitoring) so the real cause is visible without worker logs.
    await captureError({ message: `updatePost(${id}): ${error?.message || String(error)}`, stack: error?.stack ?? null, path: `/admin/posts/${id}`, source: "server" });
    return { success: false, error: `Failed to update post: ${shortReason(error)}` };
  }
}

// Blocked when other content depends on this item, unless options.force is
// set (the UI passes it after showing the list). See checkDeleteDependencies.
export async function deletePost(id: string, options?: DeleteOptions) {
  try {
    await requirePermission("DELETE");
    const { blocked, dependencies } = await checkDeleteDependencies("POST", id, options);
    if (blocked) return blocked;
    const before = await prisma.post.findUnique({ where: { id } });
    await prisma.post.delete({
      where: { id },
    });
    revalidatePath("/admin/posts");
    revalidatePublicSite();
    await logAudit({
      action: "delete",
      category: "Content",
      entityType: "Post",
      entityId: id,
      entityLabel: deleteAuditLabel(before?.title, dependencies),
      before: before ? postSnapshot(before) : undefined,
    });
    return { success: true };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to delete post:", error);
    return { success: false, error: "Failed to delete post" };
  }
}

export async function transitionPost(id: string, action: WorkflowAction, comment?: string) {
  const permission = TRANSITIONS[action]?.permission;
  if (!permission) return { success: false as const, error: `Unknown workflow action "${action}"` };
  return guardMutation(permission, () => transitionContent("POST", id, action, comment));
}
