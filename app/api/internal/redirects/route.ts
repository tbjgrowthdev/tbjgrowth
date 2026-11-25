import prisma from "@/lib/prisma";
import { NextResponse } from "next/server";
import { INTERNAL_KEY_HEADER, isValidInternalKey } from "@/lib/internal-request-key";

// Called by middleware.ts (Edge runtime, no direct DB driver access) to
// resolve the redirect map. Only for that caller: the request must carry the
// internal key (lib/internal-request-key.ts). It used to be open, which
// published every redirect, old and hidden slugs included, in one request.
export async function GET(req: Request) {
  if (!(await isValidInternalKey(req.headers.get(INTERNAL_KEY_HEADER)))) {
    return new NextResponse(null, { status: 404 });
  }
  const redirects = await prisma.redirect.findMany({
    select: { source: true, destination: true, statusCode: true },
  });
  return NextResponse.json(redirects, { headers: { "Cache-Control": "no-store" } });
}
