"use server";

import { cache } from "react";
import prisma from "@/lib/prisma";
import { parseAdminInput, siteSettingsInput } from "@/lib/admin-input";
import { revalidatePath } from "@/lib/revalidate";
import { requirePermission, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";
import { normalizeFontKey } from "@/lib/site-fonts";
import { ensureIndexNowKey } from "@/lib/search-engine-ping";

// Memoized per-request: the root layout, every detail page's generateMetadata,
// and the page component itself all call this for the same incoming request —
// cache() collapses those into a single DB query instead of one each.
export const getSiteSettings = cache(async function getSiteSettings() {
  try {
    let settings = await prisma.siteSetting.findFirst();
    if (!settings) {
      settings = await prisma.siteSetting.create({
        data: {
          phone: "",
          email: "",
          address: "",
        },
      });
    }
    return settings;
  } catch (error) {
    console.error("Failed to fetch site settings:", error);
    return null;
  }
});

export async function updateSiteSettings(id: string, raw: unknown) {
  try {
    await requirePermission("SETTINGS_MANAGEMENT");
    const input = parseAdminInput(siteSettingsInput, raw, { partial: true });
    if (!input.ok) return { success: false as const, error: input.error };
    const data: Record<string, unknown> = { ...input.data };
    // Fonts are an allowlist: anything else is refused, not stored.
    for (const [field, role, script] of [
      ["headingFont", "heading", "latin"],
      ["bodyFont", "body", "latin"],
      ["headingFontBn", "heading", "bengali"],
      ["bodyFontBn", "body", "bengali"],
    ] as const) {
      if (data && field in data) {
        if (data[field] === "" || data[field] == null) data[field] = null;
        else if (normalizeFontKey(String(data[field]), role, script) === null) return { success: false as const, error: `Unknown ${script} ${role} font` };
      }
    }
    const before = await prisma.siteSetting.findUnique({ where: { id } });
    const settings = await prisma.siteSetting.update({
      where: { id },
      data,
    });
    // Revalidate paths that use global settings
    revalidatePath("/", "layout");
    await logAudit({
      action: "update",
      category: "Settings",
      entityType: "SiteSetting",
      entityId: id,
      entityLabel: settings.email || settings.phone || id,
      before: before ?? undefined,
      after: settings,
    });
    return { success: true as const, settings };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error("Failed to update settings:", error);
    return { success: false as const, error: error.message };
  }
}

// Key generation is deliberately its own action, separate from the general
// Save Settings submit — lib/search-engine-ping.ts's notifySearchEnginesOfUrl
// never generates a key itself (so a background publish never has the
// surprising side effect of minting a new key); only this explicit admin
// action does.
export async function generateIndexNowKey() {
  try {
    await requirePermission("SETTINGS_MANAGEMENT");
    const key = await ensureIndexNowKey(true);
    revalidatePath("/admin/settings");
    await logAudit({
      action: "update",
      category: "Integrations",
      entityType: "SiteSetting",
      entityLabel: "IndexNow key regenerated",
    });
    return { success: true as const, key };
  } catch (caught) {
    const error = caught as { message: string; code?: string; stack?: string };
    if (error instanceof AuthError) {
      return { success: false as const, error: error.message };
    }
    console.error("Failed to generate IndexNow key:", error);
    return { success: false as const, error: error.message };
  }
}
