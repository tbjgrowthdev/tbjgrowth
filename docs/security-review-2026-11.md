# Security review — November 2026 (updated 2026-11-25)

Scope: the web app (Next.js on Cloudflare Workers, Neon Postgres), admin
portal, Client Hub, Google integration, API routes, CI, and the Android
wrapper. Branch `app`. Deploy steps: `docs/runbooks/security-rollout-2026-11.md`.

**Status words used below**

- **Fixed (code)**: changed, tested locally, committed on `app`. Not in
  production until `app` is merged to `main` and deployed.
- **Verified**: checked by a test or a command whose output is quoted in this
  report.
- **Open**: not fixed; reason given.

Nothing in this report is deployed. Production (`tbjgrowthtech.com`, built
from `main`) still runs the old code: on 2026-11-25 it sent
`x-powered-by: Next.js` and the old CSP, and `origin/main:lib/auth.ts` still
contains the `userCount === 0` bootstrap.

## Summary

| # | Finding | Severity | Before | After | Commit |
|---|---|---|---|---|---|
| 1 | JSON-LD stored XSS | Medium (stored XSS on every public page) | Open, live | Fixed (code), verified by tests | `1382576`, `d6bc30c` |
| 2 | First-login Super Admin bootstrap | Medium | Open, live | Fixed (code), verified | `1382576` |
| 3 | Next.js 16.2.12 RCE advisories (Image Optimization, `use cache`, `next/og`), Server Actions DoS | **Critical** (new) | Open, live | Fixed (code): Next 16.4.6 | `4405831` |
| 4 | Google access/refresh tokens sent to the browser (`/admin/seo` payload) and returned by a Server Action to any staff role | **High** (new) | Open, live | Fixed (code) | `b30d206` |
| 5 | Google tokens stored in plaintext | Medium | Open | Fixed (code) + migration script; rotation pending | `b30d206` |
| 6 | prosemirror-view paste XSS (admin editor), other high transitive advisories | High (new) | 6 critical / 30 high (prod deps) | 0 critical / 0 high (prod deps) | `4405831` |
| 7 | Admin login: per-email lockout abusable, no per-IP limit, fail-open on DB error | Medium | Open | Fixed (code) | `d707daa` |
| 8 | Public 404 logger: unvalidated input, unlimited writes | Medium | Open | Fixed (code) | `86576b6` |
| 9 | `data: any` Server Actions (mass assignment, no URL/JSON/length checks) | Medium | Open | Fixed (code) | `bde8504` |
| 10 | CSP relies on `'unsafe-inline'` everywhere | Medium | Open | Admin/login/portal: nonce CSP. Public: partly (see Remaining risks) | `c90049a` |
| 11 | `X-Powered-By` header | Low | Open, live | Fixed (code) | `c90049a` |
| 12 | `/api/internal/redirects` lists every redirect publicly | Low (new) | Open, live | Fixed (code) | `c90049a` |
| 13 | Dummy redirects in production data | Low | Open, live | **Open**: needs your OK to delete production rows | — |
| 14 | CI: checks not on `app`, no dependency audit, not a required gate | Medium | Open | Workflow fixed; branch protection needs a GitHub admin | `ab16ddf` |
| 15 | Admin session has no inactivity/absolute expiry (JWT renews forever) | Medium | Open | Fixed (code): 7 days idle, 30 days absolute | `d707daa` |
| 16 | Rate limiters fail open | Low | By design | Reviewed; login now fails closed | `d707daa` |
| 17 | Outbound webhook/WordPress/CRM URLs: http and internal hosts allowed | Medium | Open | Fixed (code) | `7e8116f` |
| 18 | Android FileProvider exposes whole shared storage root | Low | Open | Fixed (code) | `bcbfe71` |
| 19 | Android release build not minified | Info | Open | Open (by choice, see below) | — |
| 20 | Lockout email sent to any typed address | Low (new) | Open | Fixed (code) | `d707daa` |

No known Critical or High finding is open **in the code on `app`**. Until it
is deployed, #1, #2, #3, #4 and #6 remain exploitable in production.

## Details

### 1. JSON-LD stored XSS
- **Before**: `<script type="application/ld+json">` printed `JSON.stringify`
  output and raw stored `schemaJson`. `</script><script>…` in a title or a
  schema override (any account that can edit content) ran for every visitor.
- **After**: `lib/json-ld.ts` `serializeJsonLd` escapes `< > &` U+2028 U+2029;
  stored schema is parsed and re-serialized, never printed; saves validate it.
- **Evidence**: `tests/json-ld.test.ts` (9 tests) including a source scan
  that fails if any file adds a raw `ld+json` script or prints `schemaJson`
  as HTML. All pass.

### 2. First-login Super Admin bootstrap
- **Before**: `authorize()` created a `SUPER_ADMIN` from the first login when
  the `User` table was empty (any reset/restore/new database).
- **After**: login never creates accounts; `npm run admin:create`
  (`scripts/create-super-admin.mjs`) needs database credentials.
- **Evidence**: `grep "user.create\|userCount" lib/auth.ts` finds nothing but
  the explanatory comment. Production: not exploitable while users exist, but
  the code is live until deploy.

### 3. Next.js advisories
- **Before**: `next@16.2.12`: critical RCE in Image Optimization, `use cache`,
  `next/og`; high SSRF in Image Optimization; high DoS via Server Actions.
- **After**: `next@16.4.6`, `eslint-config-next@16.4.6`,
  `@opennextjs/cloudflare@1.20.16`, `wrangler@4.159.0` (all released at least
  two weeks before this change).

### 4–5. Google OAuth tokens
- **Before**: `/admin/seo` passed the whole `GoogleIntegration` row to a client
  component (tokens in the page's RSC payload for anyone who can open it), and
  the `getGoogleIntegration` Server Action returned the row to **any** signed-in
  staff role (`requireSession` only). Tokens stored in plaintext; token
  exchange errors logged Google's response body.
- **After**: page and action get a token-free summary; tokens stored as
  `enc:v1:` AES-256-GCM (`INTEGRATION_ENCRYPTION_KEY`); legacy plaintext read
  and re-saved encrypted on use; disconnect revokes at Google; errors log
  HTTP status only. Migration: `scripts/encrypt-google-tokens.mjs` (dry run,
  `--apply`, `--decrypt` rollback, row lock, read-back check, no token output).
- **Rotation**: required after deploy because the refresh token was exposed
  (runbook step 5). Not done yet: needs the production deploy first.
- **Evidence**: `tests/google-token-crypto.test.ts` (app and script formats
  interoperate; tampering and wrong key throw).

### 6. Dependencies
- **Before** (`pnpm audit --prod`): 6 critical, 30 high, 32 moderate, 6 low.
- **After**: `pnpm audit --prod` → 2 moderate (glob ≤14.0.1, minimatch <11.0.1,
  both inside OpenNext's build tooling, fixes need major upgrades). Full
  `pnpm audit` (dev included) → the same 2 moderate.
- Direct bumps: Next, OpenNext, Tiptap 3.33.1, Prisma 7.10.1, sharp 0.35.5,
  sanitize-html 2.18.1. Transitive fixes pinned under `overrides` in
  `pnpm-workspace.yaml` (exact patched versions).

### 7. Admin login protection (`lib/login-protection.ts`)
- Per email+IP: 5 failures / 15 min → blocked. Per IP: 20 → blocked.
- Per email (any IP) or per IP: 3 → Cloudflare Turnstile required. An account
  is never locked for everyone, so typing someone's email can't lock them out.
- Without Turnstile keys the old per-email lockout applies (never weaker).
- Database error while counting → login refused (was: allowed).
- Cloudflare `LOGIN_IP_LIMITER` (10/min/IP) on every attempt.
- **Evidence**: `tests/login-protection.test.ts` (9 tests, including the
  fail-closed and Turnstile failure paths).

### 8. 404 logger
Path validated (site path, ≤512 chars, no control characters, query
dropped), headers truncated, Cloudflare per-IP (10/min) and global (120/min)
limits, one `UPDATE` for known paths, no new rows past 5,000. Index on
`NotFoundLog.path`. Evidence: `tests/input-validation.test.ts`.

### 9. Server Action validation (`lib/admin-input.ts`, Zod)
FAQ, partner, system, testimonial, service, site settings: unknown keys
dropped, URLs must be `http(s)` or `/path`, JSON-text fields must parse,
lengths bounded. Posts, pages, case studies, locations: URL and length
checks. Evidence: `tests/input-validation.test.ts`.

### 10–11. CSP and headers (`lib/csp.ts`)
- `/admin`, `/login`, `/portal`: `script-src 'self' 'nonce-…' 'strict-dynamic'`
  (no `'unsafe-inline'`), new nonce per request from `middleware.ts`.
  Inline layout scripts carry the nonce.
- Public pages: `'unsafe-inline'` kept (static/ISR HTML can't carry a nonce),
  plus `script-src-attr 'none'` (blocks `onerror=`-style payloads).
- `poweredByHeader: false`. `CSP_STRICT_MODE` = `report-only`/`off` as a
  rollout switch.
- Evidence: `tests/csp.test.ts`; local production build checks below.

### 12–13. Redirects
`/api/internal/redirects` now needs an HMAC key derived from
`NEXTAUTH_SECRET` (`lib/internal-request-key.ts`); middleware sends it.
Production currently exposes `/amet-sed-voluptatem → /test` and
`/case-studies/corporis-fugiat-qui → /case-studies/khejur-gur-e-commerce`.
Deleting them is a production data change; waiting for your OK.

### 14. CI (`.github/workflows/checks.yml`)
Runs on push to `main` and `app` and on every PR: server-action auth check,
lint of changed files, `tsc`, tests, **`pnpm audit --prod --audit-level=high`**
(new), production build. `.github/dependabot.yml` added. Making it a required
gate needs GitHub branch protection (repo admin; runbook step 7).
Not verified on GitHub yet: nothing has been pushed.

### 15–16. Sessions and rate limiters
- `AdminSession` now expires after 7 days without activity and 30 days after
  sign-in (`lib/session-tracking.ts`); the JWT cookie alone renewed forever.
- Public rate limiters (`lib/rate-limit.ts`) still fail open on a Cloudflare
  limiter outage, by design: they only bound noise (web vitals, error
  reports, newsletter, 404 log). Login doesn't depend on them: its database
  counts fail closed.

### 17. Outbound URLs (`lib/outbound-url.ts`)
https only, no credentials in the URL, no localhost/private/link-local IPs or
internal suffixes; checked on save and before each call; `redirect: "manual"`
and a 10 s timeout.

### 18–19. Android wrapper
- FileProvider narrowed from the whole shared storage to the app's own
  `Pictures/` (Capacitor camera capture) and cache.
- `minifyEnabled false` kept: the app is a thin WebView shell over the live
  site (no secrets or business logic in the APK), and enabling R8 needs a
  release build tested on real phones (push, biometric lock, downloads).
  Recommended for the next app release, with that test pass.
- Already fine: `allowBackup="false"`, `cleartext: false`,
  `allowMixedContent: false`, FileProvider `exported="false"`, navigation
  limited to `tbjgrowthtech.com`.

## Verification run (2026-11-25, local)

| Check | Result |
|---|---|
| `pnpm test` | 541 passed, 0 failed (was 511 before this work) |
| `tsc --noEmit` | no errors |
| ESLint on every file changed by this work | no errors |
| Server-action auth check | 384 exports in 74 files all run an auth check |
| `pnpm audit --prod` | before 6 critical / 30 high; after 0 / 0 (2 moderate) |
| `next build` (Next 16.4.6) | succeeded; `/login` and `/portal/login` render per request (ƒ) |
| Local production server, database deliberately unreachable | see below |

Local `next start` checks (no database, so nothing touched production):

- No `X-Powered-By` on any response.
- `/login`, `/portal/login`: one CSP header, `script-src 'self' 'nonce-…' 'strict-dynamic' https://challenges.cloudflare.com; script-src-attr 'none'`, a new nonce each request.
- `/`, `/api/*`: public CSP with `script-src-attr 'none'`.
- `/admin` without a session: 307 to `/login?from=%2Fadmin`.
- `/api/internal/redirects` without the key: 404.
- In the browser, `/login` hydrated and worked. Every inline script had the nonce except next-themes' (the only CSP report, expected; the nonce'd theme script ran, so the theme class was set).
- A sign-in attempt with the database down showed "Sign-in is temporarily unavailable…", so the brute-force check fails closed.
- Not checked here: the Turnstile widget and the admin pages after sign-in. Both need a database, so they're on the staging list.

## Staging regression (2026-11-28, Neon branch `ep-blue-pine-…`)

The staging branch is an older copy (data up to about 10 Nov), not a fresh
copy of production. Dev server (`next dev`) and a production build on
`:3100` both ran against it. Nothing external was triggered: IndexNow and
newsletter auto-send are off there, no post was published, no client email
was sent.

| Check | Result |
|---|---|
| Index migration on staging | Applied; both indexes exist |
| `encrypt-google-tokens.mjs` dry run → `--apply` → dry run | plaintext → encrypted, read-back verified |
| Encrypted token decrypts with the app's code | Yes. Google answered `invalid_grant`: this old copy's refresh token was already revoked at Google. Production is checked at reconnect (runbook step 5). |
| `/admin/seo` HTML | No `accessToken`, `refreshToken`, `ya29.` or `enc:v1`; only the connected email |
| Login with a stale session cookie (session not in this database) | Refused ("session has been revoked") |
| 5 failed logins, Turnstile not configured | 6th: "Too many failed login attempts" |
| 3 failed logins from one IP, Turnstile configured (test keys) | Next attempt without a token: `CAPTCHA_REQUIRED`; with a token: password is checked |
| Admin pages (dashboard, posts, pages, cases, services, locations, FAQs, testimonials, partners, systems, settings, redirects, team, profile, SEO, integrations, clients, media, audit log) | All 200 |
| FAQ, service, post, site settings: save | Saved ("FAQ updated", "Service updated", "Post updated", "Settings saved") |
| Service canonical URL `javascript:alert(1)` | Refused: "canonicalUrl: Must be an http(s) URL or a path starting with /"; database unchanged |
| Settings Facebook URL `javascript:…` | Refused; database unchanged |
| Outbound webhook `http://169.254.169.254/…` | Refused: "URL must start with https://"; nothing saved |
| Outbound webhook `https://127.0.0.1/hook` | Refused: "URL must point to a public host"; nothing saved |
| Missing page | 404 page shown, path logged in `NotFoundLog` (twice in dev mode, as React runs effects twice there) |
| Home, blog post, service page | Render; every JSON-LD block parses |
| Client Hub login page | Renders; only next-themes' script lacks the nonce (expected) |

Not tested: Google reconnect (you'll do it after deploy), Client Hub inside
pages (would email a real sign-in code), the Android apps (they load the
live site, so they're tested after deploy).

Seen, not caused by this work: the post editor's SchemaBuilder shows a React
hydration mismatch (it puts the current time in `dateModified`); an admin
page with a revoked session shows an error instead of redirecting to
`/login`.

Before the dev server was restarted it was still connected to the previous
database (probably production). Against it only page loads and 12 failed
logins with nonexistent `probe-…@example.invalid` addresses were made;
nothing was saved.

## Remaining risks

1. **Not deployed.** Every fix above is only on `app`. Production stays
   exposed to #1–#4 and #6 until the rollout runbook is done.
2. **Google refresh token** must be rotated after deploy (runbook step 5).
3. **Public-site CSP** still allows inline `<script>` elements. Escaping and
   sanitizing are the main protection there. Removing `'unsafe-inline'` would
   need nonces on every public page, which ends static/ISR caching.
4. **Still to test after deploy**: Google reconnect, Client Hub inside
   pages, the Android apps (see the staging section above for what passed).
5. **2 moderate advisories** in OpenNext's build tooling (glob, minimatch).
6. **Outbound URL check** can't see DNS: a public hostname resolving to a
   private address isn't caught (Workers can't reach private networks).
7. **Lint backlog**: CI lints changed files only; the rest of the codebase
   still has pre-existing lint errors.
8. **Local `.env` hygiene** (not in git): it contains bare connection strings
   with the production database password on lines without a variable name,
   plus commented-out keys. Clean it up; rotate anything that was ever pasted
   elsewhere.
