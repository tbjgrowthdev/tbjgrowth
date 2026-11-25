"use server";

import prisma from "@/lib/prisma";
import { parseAdminInput, testimonialInput } from "@/lib/admin-input";
import { revalidatePath } from "@/lib/revalidate";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";

function testimonialSnapshot(t: Record<string, unknown>) {
  return { clientName: t.clientName, role: t.role, company: t.company, industry: t.industry, rating: t.rating, order: t.order };
}

// Consumed by the public Testimonials component — stays unguarded.
// auth-check: public — public testimonials section
export async function getTestimonials() {
  try {
    return await prisma.testimonial.findMany({
      orderBy: { order: "asc" },
    });
  } catch (error) {
    console.error("Failed to fetch testimonials:", error);
    return [];
  }
}

export async function getTestimonial(id: string) {
  try {
    await requireSession();
    return await prisma.testimonial.findUnique({
      where: { id },
    });
  } catch (error) {
    console.error(`Failed to fetch testimonial ${id}:`, error);
    return null;
  }
}

export async function createTestimonial(raw: unknown) {
  try {
    await requirePermission("CREATE");
    const input = parseAdminInput(testimonialInput, raw);
    if (!input.ok) return { success: false as const, error: input.error };
    const data = input.data;
    const testimonial = await prisma.testimonial.create({
      data,
    });
    revalidatePath("/");
    revalidatePath("/about");
    revalidatePath("/admin/testimonials");
    await logAudit({
      action: "create",
      category: "Content",
      entityType: "Testimonial",
      entityId: testimonial.id,
      entityLabel: testimonial.clientName,
      after: testimonialSnapshot(testimonial),
    });
    return { success: true as const, testimonial };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error("Failed to create testimonial:", error);
    return { success: false as const, error: error.message };
  }
}

export async function updateTestimonial(id: string, raw: unknown) {
  try {
    await requirePermission("EDIT");
    const input = parseAdminInput(testimonialInput, raw, { partial: true });
    if (!input.ok) return { success: false as const, error: input.error };
    const data = input.data;
    const existing = await prisma.testimonial.findUnique({ where: { id } });
    const testimonial = await prisma.testimonial.update({
      where: { id },
      data,
    });
    revalidatePath("/");
    revalidatePath("/about");
    revalidatePath("/admin/testimonials");
    await logAudit({
      action: "update",
      category: "Content",
      entityType: "Testimonial",
      entityId: testimonial.id,
      entityLabel: testimonial.clientName,
      before: existing && testimonialSnapshot(existing),
      after: testimonialSnapshot(testimonial),
    });
    return { success: true as const, testimonial };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to update testimonial ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}

export async function deleteTestimonial(id: string) {
  try {
    await requirePermission("DELETE");
    const before = await prisma.testimonial.findUnique({ where: { id } });
    await prisma.testimonial.delete({
      where: { id },
    });
    revalidatePath("/");
    revalidatePath("/about");
    revalidatePath("/admin/testimonials");
    await logAudit({
      action: "delete",
      category: "Content",
      entityType: "Testimonial",
      entityId: id,
      entityLabel: before?.clientName,
      before: before && testimonialSnapshot(before),
    });
    return { success: true as const };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to delete testimonial ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}
