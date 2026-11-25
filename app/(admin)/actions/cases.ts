"use server";

import { normalizeSchemaJsonInput } from "@/lib/json-ld";
import { prisma } from "@/lib/prisma";
import { contentInputError } from "@/lib/admin-input";
import { revalidatePath, revalidatePublicSite } from "@/lib/revalidate";
import { slugify } from "@/lib/utils";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { TRANSITIONS, transitionContent, type WorkflowAction } from "@/lib/workflow";
import { guardMutation } from "@/lib/action-guard";
import { logAudit } from "@/lib/audit-log";
import { recordVersion } from "@/lib/versioning";
import { checkStale } from "@/lib/stale-check";
import { sanitizeRichText } from "@/lib/sanitize";
import { blocksUpdate } from "@/lib/blocks/save";
import { checkDeleteDependencies, deleteAuditLabel, type DeleteOptions } from "@/lib/dependency-check";

// SEO fields here are read back out by lib/seo-change-log to build the SEO
// Change Impact log, so keep this in parity with SEO_CHANGE_FIELDS.
function caseStudySnapshot(cs: Record<string, unknown>) {
  return {
    title: cs.title,
    slug: cs.slug,
    status: cs.status,
    isIndexable: cs.isIndexable,
    allowFollow: cs.allowFollow,
    isFeatured: cs.isFeatured,
    metaTitle: cs.metaTitle,
    metaDescription: cs.metaDescription,
    focusKeyword: cs.focusKeyword,
    secondaryKeywords: cs.secondaryKeywords,
    canonicalUrl: cs.canonicalUrl,
    schemaJson: cs.schemaJson,
    ogImage: cs.ogImage,
    twitterCard: cs.twitterCard,
    ogTitle: cs.ogTitle,
    ogDescription: cs.ogDescription,
    twitterTitle: cs.twitterTitle,
    twitterDescription: cs.twitterDescription,
    twitterImage: cs.twitterImage,
    maxSnippet: cs.maxSnippet,
    maxImagePreview: cs.maxImagePreview,
    maxVideoPreview: cs.maxVideoPreview,
    authorId: cs.authorId,
    reviewerId: cs.reviewerId,
    seoReviewerId: cs.seoReviewerId,
    approverId: cs.approverId,
    publishedAt: cs.publishedAt,
    blocks: cs.blocks,
  };
}

export async function getCaseStudies() {
  try {
    await requireSession();
    return await prisma.caseStudy.findMany({
      include: { author: true },
      orderBy: { createdAt: "desc" },
    });
  } catch (error) {
    console.error("Failed to fetch case studies:", error);
    return [];
  }
}

// Admin edit page only — returns drafts, so it needs a session.
export async function getCaseStudy(id: string) {
  try {
    await requireSession();
    return await prisma.caseStudy.findUnique({
      where: { id },
    });
  } catch (error) {
    console.error("Failed to fetch case study:", error);
    return null;
  }
}

/** Published case studies flagged to show on the home page, most recent first. */
// auth-check: public — public site; PUBLISHED only
export async function getFeaturedCaseStudies(limit = 6) {
  try {
    return await prisma.caseStudy.findMany({
      where: { isFeatured: true, status: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      take: limit,
    });
  } catch (error) {
    console.error("Failed to fetch featured case studies:", error);
    return [];
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- checked by contentInputError (lib/admin-input.ts) before use
export async function createCaseStudy(data: any) {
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

    const blocks = blocksUpdate(data.blocks);
    if (!blocks.ok) return { success: false, error: blocks.error };

    // Always starts as a draft — status only moves via transitionCaseStudy,
    // which checks PUBLISH/SCHEDULE/APPROVE.
    const caseStudy = await prisma.caseStudy.create({
      data: {
        title: data.title,
        slug,
        clientName: data.clientName,
        industry: data.industry,
        serviceType: data.serviceType,
        results: data.results,
        content: sanitizeRichText(data.content),
        ...blocks.data,
        excerpt: data.excerpt,
        websiteUrl: data.websiteUrl || null,
        featuredImage: data.featuredImage,
        featuredImageAlt: data.featuredImageAlt,
        imageGallery: data.imageGallery || [],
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
        isFeatured: data.isFeatured ?? false,
        authorId: session.user.id,
      },
    });
    revalidatePath("/admin/cases");
    revalidatePath("/case-studies");
    revalidatePath("/");
    await logAudit({
      action: "create",
      category: "Content",
      entityType: "CaseStudy",
      entityId: caseStudy.id,
      entityLabel: caseStudy.title,
      after: caseStudySnapshot(caseStudy),
    });
    await recordVersion(
      "CASE_STUDY",
      caseStudy.id,
      caseStudy,
      { id: session.user.id, name: session.user.name ?? null, email: session.user.email ?? null },
      data.changeSummary || "Initial version"
    );
    return { success: true, data: caseStudy };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to create case study:", error);
    if (error.code === "P2002") {
      return { success: false, error: "A case study with this slug already exists" };
    }
    return { success: false, error: "Failed to create case study" };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- checked by contentInputError (lib/admin-input.ts) before use
export async function updateCaseStudy(id: string, data: any) {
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

    const before = await prisma.caseStudy.findUnique({ where: { id } });
    if (!before) {
      return { success: false, error: "Case study not found" };
    }
    const staleError = checkStale(data.expectedUpdatedAt, before.updatedAt);
    if (staleError) {
      return { success: false, error: staleError, stale: true };
    }

    const blocks = blocksUpdate(data.blocks);
    if (!blocks.ok) return { success: false, error: blocks.error };

    const caseStudy = await prisma.caseStudy.update({
      where: { id },
      data: {
        title: data.title,
        slug,
        clientName: data.clientName,
        industry: data.industry,
        serviceType: data.serviceType,
        results: data.results,
        content: sanitizeRichText(data.content),
        ...blocks.data,
        excerpt: data.excerpt,
        websiteUrl: data.websiteUrl || null,
        featuredImage: data.featuredImage,
        featuredImageAlt: data.featuredImageAlt,
        imageGallery: data.imageGallery || [],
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
        isFeatured: data.isFeatured ?? false,
      },
    });
    revalidatePath("/admin/cases");
    revalidatePath(`/admin/cases/${id}`);
    revalidatePath("/case-studies");
    revalidatePath(`/case-studies/${slug}`);
    revalidatePath("/");
    await logAudit({
      action: "update",
      category: "Content",
      entityType: "CaseStudy",
      entityId: caseStudy.id,
      entityLabel: caseStudy.title,
      before: before ? caseStudySnapshot(before) : undefined,
      after: caseStudySnapshot(caseStudy),
    });
    await recordVersion(
      "CASE_STUDY",
      caseStudy.id,
      caseStudy,
      { id: session.user.id, name: session.user.name ?? null, email: session.user.email ?? null },
      data.changeSummary
    );
    return { success: true, data: caseStudy };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to update case study:", error);
    if (error.code === "P2002") {
      return { success: false, error: "A case study with this slug already exists" };
    }
    return { success: false, error: "Failed to update case study" };
  }
}

// Blocked when other content depends on this item, unless options.force is
// set (the UI passes it after showing the list). See checkDeleteDependencies.
export async function deleteCaseStudy(id: string, options?: DeleteOptions) {
  try {
    await requirePermission("DELETE");
    const { blocked, dependencies } = await checkDeleteDependencies("CASE_STUDY", id, options);
    if (blocked) return blocked;
    const before = await prisma.caseStudy.findUnique({ where: { id } });
    await prisma.caseStudy.delete({
      where: { id },
    });
    revalidatePath("/admin/cases");
    revalidatePublicSite();
    await logAudit({
      action: "delete",
      category: "Content",
      entityType: "CaseStudy",
      entityId: id,
      entityLabel: deleteAuditLabel(before?.title, dependencies),
      before: before ? caseStudySnapshot(before) : undefined,
    });
    return { success: true };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to delete case study:", error);
    return { success: false, error: "Failed to delete case study" };
  }
}

export async function transitionCaseStudy(id: string, action: WorkflowAction, comment?: string) {
  const permission = TRANSITIONS[action]?.permission;
  if (!permission) return { success: false as const, error: `Unknown workflow action "${action}"` };
  return guardMutation(permission, () => transitionContent("CASE_STUDY", id, action, comment));
}
