"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getGoogleIntegrationSummary, revokeGoogleToken } from "@/lib/google-oauth";
import { requirePermission, requireSession, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";

// Callable from the browser like every Server Action, so it returns only the
// summary (email, property, site). It used to return the whole row, which
// put the Google access and refresh tokens in the /admin/seo page payload and
// let any signed-in staff account read them.
export async function getGoogleIntegration() {
  await requireSession();
  return getGoogleIntegrationSummary();
}

export async function disconnectGoogle() {
  try {
    await requirePermission("INTEGRATION_MANAGEMENT");
    const integration = await prisma.googleIntegration.findFirst();
    if (integration) {
      // Revoke at Google too, so a copy of the token taken earlier stops
      // working. Revoking the refresh token also revokes its access tokens.
      await revokeGoogleToken(integration.refreshToken);
      await prisma.googleIntegration.delete({ where: { id: integration.id } });
      await logAudit({
        action: "delete",
        category: "Integrations",
        entityType: "GoogleIntegration",
        entityId: integration.id,
        entityLabel: integration.connectedEmail || integration.id,
        before: {
          connectedEmail: integration.connectedEmail,
          ga4PropertyId: integration.ga4PropertyId,
          gscSiteUrl: integration.gscSiteUrl,
          scope: integration.scope,
        },
      });
    }
    revalidatePath("/admin/seo");
    return { success: true };
  } catch (error) {
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to disconnect Google integration:", error);
    return { success: false, error: "Failed to disconnect" };
  }
}

export async function updateGoogleConfig(data: { ga4PropertyId?: string; gscSiteUrl?: string }) {
  try {
    await requirePermission("INTEGRATION_MANAGEMENT");
    const integration = await prisma.googleIntegration.findFirst();
    if (!integration) {
      return { success: false, error: "Connect Google first" };
    }
    await prisma.googleIntegration.update({
      where: { id: integration.id },
      data: {
        ga4PropertyId: data.ga4PropertyId?.trim() || null,
        gscSiteUrl: data.gscSiteUrl?.trim() || null,
      },
    });
    revalidatePath("/admin/seo");
    await logAudit({
      action: "update",
      category: "Integrations",
      entityType: "GoogleIntegration",
      entityId: integration.id,
      entityLabel: integration.connectedEmail || integration.id,
      before: { ga4PropertyId: integration.ga4PropertyId, gscSiteUrl: integration.gscSiteUrl },
      after: { ga4PropertyId: data.ga4PropertyId?.trim() || null, gscSiteUrl: data.gscSiteUrl?.trim() || null },
    });
    return { success: true };
  } catch (error) {
    if (error instanceof AuthError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to update Google config:", error);
    return { success: false, error: "Failed to save configuration" };
  }
}
