import { connection } from "next/server";
import LoginForm from "./LoginForm";

// Rendered per request: the CSP nonce (middleware.ts) has to reach this
// page's scripts, and the Turnstile site key is read from the Worker's
// runtime variables rather than baked in at build time.
export default async function LoginPage() {
  await connection();
  return <LoginForm turnstileSiteKey={process.env.TURNSTILE_SITE_KEY || null} />;
}
