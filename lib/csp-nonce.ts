import { headers } from "next/headers";

/** The per-request CSP nonce middleware.ts set (lib/csp.ts), for our own inline scripts. */
export async function getCspNonce(): Promise<string | undefined> {
  return (await headers()).get("x-nonce") ?? undefined;
}
