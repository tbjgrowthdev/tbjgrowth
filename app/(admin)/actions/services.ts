"use server";

import { normalizeSchemaJsonInput } from "@/lib/json-ld";
import prisma from "@/lib/prisma";
import { parseAdminInput, serviceInput } from "@/lib/admin-input";
import { revalidatePath } from "@/lib/revalidate";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";
import { checkStale } from "@/lib/stale-check";
import { sanitizeRichText } from "@/lib/sanitize";
import { notifySearchEnginesOfUrl } from "@/lib/search-engine-ping";
import { checkDeleteDependencies, deleteAuditLabel, type DeleteOptions } from "@/lib/dependency-check";

// SEO fields here are read back out by lib/seo-change-log to build the SEO
// Change Impact log, so keep this in parity with SEO_CHANGE_FIELDS.
function serviceSnapshot(service: Record<string, unknown>) {
  return {
    title: service.title,
    slug: service.slug,
    subtitle: service.subtitle,
    isIndexable: service.isIndexable,
    allowFollow: service.allowFollow,
    metaTitle: service.metaTitle,
    metaDescription: service.metaDescription,
    focusKeyword: service.focusKeyword,
    secondaryKeywords: service.secondaryKeywords,
    canonicalUrl: service.canonicalUrl,
    schemaJson: service.schemaJson,
    ogImage: service.ogImage,
    twitterCard: service.twitterCard,
    ogTitle: service.ogTitle,
    ogDescription: service.ogDescription,
    twitterTitle: service.twitterTitle,
    twitterDescription: service.twitterDescription,
    twitterImage: service.twitterImage,
    maxSnippet: service.maxSnippet,
    maxImagePreview: service.maxImagePreview,
    maxVideoPreview: service.maxVideoPreview,
    order: service.order,
  };
}

// getServices / getServiceBySlug are consumed by public service pages — stay unguarded.
// auth-check: public — public service pages
export async function getServices() {
  try {
    return await prisma.agencyService.findMany({
      orderBy: { order: "asc" },
    });
  } catch (error) {
    console.error("Failed to fetch services:", error);
    return [];
  }
}

export async function getService(id: string) {
  try {
    await requireSession();
    return await prisma.agencyService.findUnique({
      where: { id },
      include: { faqs: { orderBy: { order: "asc" } } },
    });
  } catch (error) {
    console.error(`Failed to fetch service ${id}:`, error);
    return null;
  }
}

// auth-check: public — public service pages
export async function getServiceBySlug(slug: string) {
  try {
    return await prisma.agencyService.findUnique({
      where: { slug },
      include: { faqs: { orderBy: { order: "asc" } } },
    });
  } catch (error) {
    console.error(`Failed to fetch service with slug ${slug}:`, error);
    return null;
  }
}

export async function createService(raw: unknown) {
  try {
    await requirePermission("CREATE");
    const input = parseAdminInput(serviceInput, raw);
    if (!input.ok) return { success: false as const, error: input.error };
    const data = input.data;
    const schemaJson = normalizeSchemaJsonInput(data.schemaJson);
    if (!schemaJson.ok) return { success: false as const, error: schemaJson.error };
    const service = await prisma.agencyService.create({
      data: { ...data, schemaJson: schemaJson.value, content: data.content ? sanitizeRichText(data.content) : data.content },
    });
    revalidatePath("/");
    revalidatePath("/services");
    revalidatePath("/services/[slug]", "page");
    revalidatePath("/admin/services");
    await logAudit({
      action: "create",
      category: "Content",
      entityType: "AgencyService",
      entityId: service.id,
      entityLabel: service.title,
      after: serviceSnapshot(service),
    });
    // Services have no draft/review workflow — creating an indexable one is
    // the closest thing this content type has to Post/Page/CaseStudy's
    // "publish" event, so it gets the same search-engine notification.
    if (service.isIndexable && service.slug) {
      await notifySearchEnginesOfUrl(`/services/${service.slug}`);
    }
    return { success: true as const, service };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error("Failed to create service:", error);
    return { success: false as const, error: error.message };
  }
}

export async function updateService(id: string, raw: unknown) {
  try {
    await requirePermission("EDIT");
    const before = await prisma.agencyService.findUnique({ where: { id } });
    if (!before) {
      return { success: false as const, error: "Service not found" };
    }
    const expectedUpdatedAt = (raw as { expectedUpdatedAt?: string | Date | null } | null)?.expectedUpdatedAt;
    const input = parseAdminInput(serviceInput, raw, { partial: true });
    if (!input.ok) return { success: false as const, error: input.error };
    const updateData = input.data;
    const staleError = checkStale(expectedUpdatedAt, before.updatedAt);
    if (staleError) {
      return { success: false as const, error: staleError, stale: true };
    }
    const schemaJson = normalizeSchemaJsonInput(updateData.schemaJson);
    if (!schemaJson.ok) return { success: false as const, error: schemaJson.error };

    const service = await prisma.agencyService.update({
      where: { id },
      data: { ...updateData, schemaJson: schemaJson.value, content: updateData.content ? sanitizeRichText(updateData.content) : updateData.content },
    });
    revalidatePath("/");
    revalidatePath("/services");
    revalidatePath("/services/[slug]", "page");
    revalidatePath("/admin/services");
    await logAudit({
      action: "update",
      category: "Content",
      entityType: "AgencyService",
      entityId: service.id,
      entityLabel: service.title,
      before: before ? serviceSnapshot(before) : undefined,
      after: serviceSnapshot(service),
    });
    // Only the moment a service newly becomes indexable counts as its
    // "publish" event — an edit to an already-indexable service is a
    // routine update, not something to re-notify search engines about.
    if (service.isIndexable && service.slug && !before.isIndexable) {
      await notifySearchEnginesOfUrl(`/services/${service.slug}`);
    }
    return { success: true as const, service };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to update service ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}

// Blocked when other content depends on this item, unless options.force is
// set (the UI passes it after showing the list). See checkDeleteDependencies.
export async function deleteService(id: string, options?: DeleteOptions) {
  try {
    await requirePermission("DELETE");
    const { blocked, dependencies } = await checkDeleteDependencies("SERVICE", id, options);
    if (blocked) return blocked;
    const before = await prisma.agencyService.findUnique({ where: { id } });
    await prisma.agencyService.delete({
      where: { id },
    });
    revalidatePath("/");
    revalidatePath("/services");
    revalidatePath("/admin/services");
    await logAudit({
      action: "delete",
      category: "Content",
      entityType: "AgencyService",
      entityId: id,
      entityLabel: deleteAuditLabel(before?.title, dependencies),
      before: before ? serviceSnapshot(before) : undefined,
    });
    return { success: true as const };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to delete service ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}
