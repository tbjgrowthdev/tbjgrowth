"use server";

import prisma from "@/lib/prisma";
import { parseAdminInput, systemInput } from "@/lib/admin-input";
import { revalidatePath } from "@/lib/revalidate";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";

function systemSnapshot(system: Record<string, unknown>) {
  return {
    title: system.title,
    subtitle: system.subtitle,
    iconName: system.iconName,
    status: system.status,
    progress: system.progress,
    tagline: system.tagline,
  };
}

// Consumed by the public TBJSystems homepage component — stays unguarded.
// auth-check: public — public systems section
export async function getSystems() {
  try {
    return await prisma.tBJSystem.findMany({
      orderBy: { order: "asc" },
    });
  } catch (error) {
    console.error("Failed to fetch systems:", error);
    return [];
  }
}

export async function getSystem(id: string) {
  try {
    await requireSession();
    return await prisma.tBJSystem.findUnique({
      where: { id },
    });
  } catch (error) {
    console.error(`Failed to fetch system ${id}:`, error);
    return null;
  }
}

export async function createSystem(raw: unknown) {
  try {
    await requirePermission("CREATE");
    const input = parseAdminInput(systemInput, raw);
    if (!input.ok) return { success: false as const, error: input.error };
    const data = input.data;
    const system = await prisma.tBJSystem.create({
      data,
    });
    revalidatePath("/");
    revalidatePath("/admin/systems");
    await logAudit({
      action: "create",
      category: "Content",
      entityType: "TBJSystem",
      entityId: system.id,
      entityLabel: system.title,
      after: systemSnapshot(system),
    });
    return { success: true as const, system };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error("Failed to create system:", error);
    return { success: false as const, error: error.message };
  }
}

export async function updateSystem(id: string, raw: unknown) {
  try {
    await requirePermission("EDIT");
    const input = parseAdminInput(systemInput, raw, { partial: true });
    if (!input.ok) return { success: false as const, error: input.error };
    const data = input.data;
    const existing = await prisma.tBJSystem.findUnique({ where: { id } });
    const system = await prisma.tBJSystem.update({
      where: { id },
      data,
    });
    revalidatePath("/");
    revalidatePath("/admin/systems");
    await logAudit({
      action: "update",
      category: "Content",
      entityType: "TBJSystem",
      entityId: system.id,
      entityLabel: system.title,
      before: existing && systemSnapshot(existing),
      after: systemSnapshot(system),
    });
    return { success: true as const, system };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to update system ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}

export async function deleteSystem(id: string) {
  try {
    await requirePermission("DELETE");
    const before = await prisma.tBJSystem.findUnique({ where: { id } });
    await prisma.tBJSystem.delete({
      where: { id },
    });
    revalidatePath("/");
    revalidatePath("/admin/systems");
    await logAudit({
      action: "delete",
      category: "Content",
      entityType: "TBJSystem",
      entityId: id,
      entityLabel: before?.title,
      before: before && systemSnapshot(before),
    });
    return { success: true as const };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error(`Failed to delete system ${id}:`, error);
    return { success: false as const, error: error.message };
  }
}
