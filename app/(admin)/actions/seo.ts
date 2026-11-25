"use server";

import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { MAX_NOT_FOUND_ROWS, clampHeader, normalizeNotFoundPath } from "@/lib/not-found-log";
import { withinIpAndGlobalLimits } from "@/lib/rate-limit";

// auth-check: public — called by the public 404 page to record missing paths.
// Anyone can call it with anything, so: the path is validated and bounded
// (lib/not-found-log.ts), calls are rate limited per IP and overall, a path
// already logged costs one UPDATE, and new rows stop once the table is full.
export async function logNotFound(path: unknown) {
  const normalized = normalizeNotFoundPath(path);
  if (!normalized) return;
  try {
    const headersList = await headers();
    if (!(await withinIpAndGlobalLimits({ headers: headersList }, "NOT_FOUND_IP_LIMITER", "NOT_FOUND_GLOBAL_LIMITER"))) {
      return;
    }

    const updated = await prisma.notFoundLog.updateMany({
      where: { path: normalized },
      data: { count: { increment: 1 } },
    });
    if (updated.count > 0) return;

    if ((await prisma.notFoundLog.count()) >= MAX_NOT_FOUND_ROWS) return;
    await prisma.notFoundLog.create({
      data: {
        path: normalized,
        referer: clampHeader(headersList.get("referer")),
        userAgent: clampHeader(headersList.get("user-agent")),
      },
    });
  } catch (error) {
    console.error("Failed to log 404:", error instanceof Error ? error.message : error);
  }
}
