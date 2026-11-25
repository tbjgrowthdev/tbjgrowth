# Environment Variables

Source: `.env.example` (copy to `.env` for local `next dev`; `.env*` is gitignored).

**Never put a real value in `wrangler.jsonc`.** This repo already hit that exact mistake once — a commit put every production secret into `wrangler.jsonc`'s `vars` block in plaintext; GitHub's push protection caught it before it reached the remote and the commits were rewritten out of history. Treat that as a live reminder, not a closed incident (`docs/runbooks/security.md`). For the deployed Worker, every real value lives in **Cloudflare dashboard → Workers & Pages → the Worker → Settings → Variables and Secrets**, never in this repo and never in Cloudflare's "Build variables" (those are build-time-only and invisible at runtime).

## Database

| Variable | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | `lib/prisma.ts` | **Pooled** Neon connection string (`pgbouncer=true`) — what the running app actually queries through, via the `PrismaNeonHttp` adapter. |
| `DIRECT_URL` | `prisma.config.ts` only | **Unpooled** Neon connection string. Used exclusively by the Prisma CLI (`migrate diff`/`migrate deploy`/`db execute`) and by CI's backup/restore scripts (as `DATABASE_URL_DIRECT` in GitHub Actions secrets — see `docs/backup-process.md`). Never read by the running app itself. |

## Auth

| Variable | Used by | Notes |
|---|---|---|
| `NEXTAUTH_SECRET` | NextAuth (JWT signing), read via `lib/env.ts`'s `getNextAuthSecret()` by both `lib/auth.ts` and `middleware.ts` | Must be set in the Worker's runtime **Secrets**, not Build variables — this exact distinction caused an incident previously. In production a missing value is an error on every login/admin request (never a silent fallback); locally the dev fallback is used with a console warning. Not needed at build time. |
| `CLIENT_SESSION_SECRET` | Client Hub (`/portal`): `lib/portal/session-cookie.ts` signs and verifies the `tbj_client_session` JWT (also in `middleware.ts`), and `lib/portal/auth.ts` HMACs the emailed sign-in codes with it | Separate from `NEXTAUTH_SECRET` on purpose, so a staff token can never pass as a client session. Random, 32+ bytes (`openssl rand -base64 48`). Worker runtime **Secret**, not a build variable. Missing in production = every portal request fails (no fallback); locally a dev fallback is used with a warning. Rotating it signs every client out and invalidates unused codes. |
| `NEXTAUTH_URL` | NextAuth | `http://localhost:3000` locally; the live site's URL in production. |
| `NEXT_PUBLIC_BASE_URL` | ~20 files across `lib/` and public page routes (sitemap, canonical/hreflang, schema.org URLs, search-engine ping, `robots.txt`) | The canonical site origin used to build absolute URLs server-side. Public (`NEXT_PUBLIC_*`), so it's inlined at build time too. |
| `CRON_SECRET` | every `app/api/cron/*` route | Bearer-token auth for cron/report endpoints, checked independently of any user session. Must match the value GitHub Actions workflows send. See `docs/deployment.md`. |

## Google (OAuth — Search Console + GA4)

| Variable | Used by |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | `lib/google-oauth.ts`, `app/api/google/connect`, `app/api/google/callback` — the OAuth flow behind `GoogleIntegration` (GSC + GA4 property access). |

## Email

| Variable | Used by |
|---|---|
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | `lib/email.ts` — every outbound email (booking notifications, contact form, replies to leads from `/admin/leads`, account-locked alerts, scheduled-job/automation failure notices). Replies to leads go to real customers, so `RESEND_FROM_EMAIL` must be an address on a domain verified in Resend: the `onboarding@resend.dev` fallback only delivers to the Resend account owner. Lead replies keep its address but replace the display name with "<admin name> at TBJ Growth". New-post newsletter emails (`lib/newsletter-campaigns.ts`) also go out from it, via Resend's batch API. `NEXTAUTH_SECRET` additionally signs newsletter unsubscribe links: rotating it breaks the links in emails already sent. `NEXT_PUBLIC_BASE_URL` is the site URL used in those emails' links. Every send, success or failure, is logged to `EmailLog`. |

## Push notifications (TBJ Admin app)

| Variable | Used by |
|---|---|
| `FCM_SERVICE_ACCOUNT_JSON` | `lib/push/fcm.ts` — the whole Firebase service-account key file (Firebase console → Project settings → Service accounts → Generate new private key) as one JSON string. Runtime Worker **secret**, never a build variable, never committed. Unset = push is a logged no-op (forms, bookings and approvals keep working). Setup: `mobile/README.md`. |
| `NEXT_PUBLIC_ANDROID_APK_URL` / `NEXT_PUBLIC_ANDROID_APP_VERSION` | `lib/mobile-app.ts` — the public client-app APK link and version shown on `/app`. Default URL `https://downloads.tbjgrowthtech.com/tbj-growth-tech.apk`; a non-https value is ignored. `NEXT_PUBLIC_` = inlined at **build** time, so set them as Cloudflare **build** variables and redeploy after changing. The admin APK needs no variable: it is the `tbj-admin.apk` object in the private R2 bucket bound as `APP_BUILDS` (`wrangler.jsonc`). |

## Media

| Variable | Used by |
|---|---|
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | `lib/cloudinary.ts` — upload/destroy for the Media Library and AI-generated images. |

## SEO data

| Variable | Used by |
|---|---|
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` | `lib/seo-services.ts` — Rank Tracker search volume/difficulty, and (optionally) the AI pipeline's Search Intent/Research stages for live search-volume and SERP data. Missing credentials degrade gracefully — those two stages fall back to reasoning without live data rather than failing. |

## Integration Hub

| Variable | Used by |
|---|---|
| `INTEGRATION_ENCRYPTION_KEY` | `lib/integrations/crypto.ts` — AES-256-GCM key encrypting stored credentials for Google Business Profile, Meta, CRM, Slack, WordPress, Webhooks, **and admin-entered AI provider API keys** (see `docs/database-schema.md`'s `Integration` model). Always an env secret — never stored in the database. Generate with `openssl rand -base64 32`. **Rotating this key without a migration plan orphans every already-stored credential** — they become undecryptable ciphertext. For AI keys this degrades gracefully (calls fall back to the `*_API_KEY` env var and Settings flags the stored key as unreadable), but the keys must be re-entered. Also encrypts the Google OAuth tokens in `GoogleIntegration` (`lib/google-token-crypto.ts`); after a rotation, reconnect Google. |
| `TURNSTILE_SITE_KEY` | `app/login/page.tsx` — Cloudflare Turnstile widget shown on the staff login after several failed attempts (`lib/login-protection.ts`) | Runtime variable (read per request, not a `NEXT_PUBLIC_` build variable). Needs `TURNSTILE_SECRET_KEY` too. Without both, the login falls back to the per-account lockout. |
| `TURNSTILE_SECRET_KEY` | `lib/login-protection.ts` — verifies Turnstile tokens with Cloudflare | Worker **Secret**. Cloudflare's test keys (site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`) always pass; use them only locally. |
| `CSP_STRICT_MODE` | `lib/csp.ts` — the nonce CSP on `/admin`, `/login`, `/portal` | Unset = `enforce`. `report-only` (browser reports, public policy enforced) or `off` are a rollout switch only. |

## AI Content Pipeline

| Variable | Used by | Notes |
|---|---|---|
| `AI_PROVIDER` | `lib/content-pipeline/providers/config.ts` | `anthropic` (default) \| `openai` \| `gemini` \| `xai` \| `openrouter` \| `cerebras`. The **server default** for which provider every **text** stage calls. A Super Admin can override it (and the model) from **Settings → AI Provider** without a redeploy — stored in the `AiSettings` table; this env var applies whenever no override is saved, and is the fallback if that table can't be read. See `docs/ai-workflow.md`. |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | `lib/content-pipeline/providers/anthropic.ts` | Anthropic's key, unless an admin entered one in Settings → AI Provider (**an admin-entered key overrides the env var**; removing it falls back to the env var). `ANTHROPIC_MODEL` is the default model when Settings doesn't override it. |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | `lib/content-pipeline/providers/openai.ts` | Same, for OpenAI (also used for image generation, see below). |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | `lib/content-pipeline/providers/gemini.ts` | Same, for Gemini (also used for image generation, see below). |
| `XAI_API_KEY` / `XAI_MODEL` | `lib/content-pipeline/providers/openai-compatible.ts` | xAI (Grok), `https://api.x.ai/v1`. Same override rule. Default model `grok-4.3`. |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | `lib/content-pipeline/providers/openai-compatible.ts` | OpenRouter, `https://openrouter.ai/api/v1`. Same override rule. Model ids are `vendor/model`; default `openai/gpt-5`. Not priced in cost tracking (the price depends on the upstream route), so jobs record tokens with unknown cost. |
| `CEREBRAS_API_KEY` / `CEREBRAS_MODEL` | `lib/content-pipeline/providers/openai-compatible.ts` | Cerebras, `https://api.cerebras.ai/v1`. Same override rule. Default model `gpt-oss-120b`; not priced in cost tracking. |
| `AI_IMAGE_PROVIDER` | `lib/content-pipeline/providers/config.ts` | `openai` (default) \| `gemini`. Server default for the Image stage, also overridable in Settings → AI Provider. **Separate** selection from `AI_PROVIDER` — Anthropic has no image-generation API, so the Image stage always needs one of the other two providers' key configured regardless of which text provider is active. |
| `OPENAI_IMAGE_MODEL` | `lib/content-pipeline/providers/openai-image.ts` | |
| `GEMINI_IMAGE_MODEL` | `lib/content-pipeline/providers/gemini-image.ts` | |

**Key precedence:** an API key entered in Settings → AI Provider (stored AES-256-GCM-encrypted in the `Integration` table) wins over the env var; with no stored key, or if the stored one can't be read or decrypted, the env var is used, so a deployment with no stored keys behaves exactly as before. The image providers (OpenAI, Gemini) use the same resolved key as their text counterparts. **Model precedence:** a model saved in Settings wins over `*_MODEL`, which wins over the built-in default.

Missing the key matching the active provider fails every AI-driven stage with `"No <Provider> API key is configured"` — the run just sits at its current stage, nothing is lost, and re-running the stage after setting the key picks up cleanly.

## Not in `.env.example` but required in CI (GitHub Actions secrets)

These never touch the running app — they're read only by `.github/workflows/*.yml` for backup/restore/uptime automation. See `docs/backup-process.md` / `docs/restore-process.md` for the full list and setup steps: `PRODUCTION_URL`, `DATABASE_URL_DIRECT`, `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `NEON_API_KEY`, `NEON_PROJECT_ID`, plus the same `CRON_SECRET` value as the Worker.
