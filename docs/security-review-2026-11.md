# Security review — November 2026 (updated 2026-11-29)

Scope: the web app (Next.js on Cloudflare Workers, Neon Postgres), admin
portal, Client Hub, Google integration, API routes, CI, and the Android
wrapper. Branch `app`. Deploy steps: `docs/runbooks/security-rollout-2026-11.md`.

**Status words used below**

- **Fixed (code)**: changed, tested locally, committed on `app`.
- **Live**: deployed to production and checked there (section
  "Production verification").
- **Verified**: checked by a test or a command whose output is quoted in this
  report.
- **Open**: not fixed; reason given.

**Deployed 2026-11-29.** `app` was merged into `main` (fast-forward);
production runs `78ee10d` (`5d838fb` plus the #21 fix). The production database has every migration
(`prisma migrate status`: "Database schema is up to date!"). Before the
deploy (2026-11-25) production sent `x-powered-by: Next.js` and the old CSP,
and `lib/auth.ts` contained the `userCount === 0` bootstrap.

## Summary

| # | Finding | Severity | Before | After | Commit |
|---|---|---|---|---|---|
| 1 | JSON-LD stored XSS | Medium (stored XSS on every public page) | Open, live | **Live**, verified (tests; prod DB scan clean; 35 live JSON-LD blocks escaped) | `1382576`, `d6bc30c` |
| 2 | First-login Super Admin bootstrap | Medium | Open, live | **Live**, verified (tests, staging) | `1382576` |
| 3 | Next.js 16.2.12 RCE advisories (Image Optimization, `use cache`, `next/og`), Server Actions DoS | **Critical** (new) | Open, live | **Live**: Next 16.4.6 | `4405831` |
| 4 | Google access/refresh tokens sent to the browser (`/admin/seo` payload) and returned by a Server Action to any staff role | **High** (new) | Open, live | **Live** | `b30d206` |
| 5 | Google tokens stored in plaintext | Medium | Open | **Live**: encrypted, and rotated 2026-11-29 (Disconnect → Connect) | `b30d206` |
| 6 | prosemirror-view paste XSS (admin editor), other high transitive advisories | High (new) | 6 critical / 30 high (prod deps) | 0 critical / 0 high (prod deps), re-checked 2026-11-29 | `4405831`, `5d838fb` |
| 7 | Admin login: per-email lockout abusable, no per-IP limit, fail-open on DB error | Medium | Open | **Live**; Turnstile keys set in the Worker; live Turnstile test pending | `d707daa` |
| 8 | Public 404 logger: unvalidated input, unlimited writes | Medium | Open | **Live**, verified (a test 404 was logged once) | `86576b6` |
| 9 | `data: any` Server Actions (mass assignment, no URL/JSON/length checks) | Medium | Open | **Live** (staging regression passed) | `bde8504` |
| 10 | CSP relies on `'unsafe-inline'` everywhere | Medium | Open | **Live**: admin/login/portal nonce CSP, no CSP errors in admin. Public: partly (see Remaining risks) | `c90049a` |
| 11 | `X-Powered-By` header | Low | Open, live | **Live**, verified (no header) | `c90049a` |
| 12 | `/api/internal/redirects` lists every redirect publicly | Low (new) | Open, live | **Live**, verified (404 without the key) | `c90049a` |
| 13 | Dummy redirects in production data | Low | Open, live | **Fixed**: both deleted in production (Admin → Redirects, audit-logged) | — |
| 14 | CI: checks not on `app`, no dependency audit, not a required gate | Medium | Open | **Live**: green on `app`/`main`; branch protection on `main` still needs a GitHub admin | `ab16ddf`, `5d838fb` |
| 15 | Admin session has no inactivity/absolute expiry (JWT renews forever) | Medium | Open | **Live** | `d707daa` |
| 16 | Rate limiters fail open | Low | By design | Reviewed; login fails closed | `d707daa` |
| 17 | Outbound webhook/WordPress/CRM URLs: http and internal hosts allowed | Medium | Open | **Live** | `7e8116f` |
| 18 | Android FileProvider exposes whole shared storage root | Low | Open | Fixed (code); app rebuild + device check pending | `bcbfe71` |
| 19 | Android release build not minified | Info | Open | Open (by choice, see below) | — |
| 20 | Lockout email sent to any typed address | Low (new) | Open | **Live** | `d707daa` |
| 21 | DB redirects never applied on Cloudflare: the middleware's self-fetch to its own domain fails with 522 | Medium (new, SEO/functional) | Open, live (pre-existing) | **Live** (lookup succeeds in Worker logs) | `78ee10d` |

No known Critical or High finding is open, in the code or in production.
Production checks for each item are in "Production verification
(2026-11-29)" below.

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
- **Migration (2026-11-29)**: `encrypt-google-tokens.mjs --apply` on
  production: 1 row, "encrypted and verified"; a second dry run shows
  `accessToken encrypted, refreshToken encrypted`.
- **Rotation (2026-11-29)**: the owner disconnected (revokes the old token at
  Google) and connected again. The dry run shows a new row
  (`cmx1q3xti…`) with `accessToken encrypted, refreshToken encrypted`, so the
  new tokens were written by the Worker with its key. `/admin/seo` loads
  Search Console data (9 clicks, avg. position 17.8, last 30 days) and the
  Worker log shows no errors. GA4 shows 0 sessions: the API call succeeds, but
  the site has no GA4 tag (no `gtag`/`googletagmanager` in the code or the
  home page HTML), so GA4 has nothing to report. Not a security issue.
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
The two demo redirects (`/amet-sed-voluptatem → /test`,
`/case-studies/corporis-fugiat-qui → /case-studies/khejur-gur-e-commerce`)
were deleted in production; Admin → Redirects shows "No redirects configured
yet."

**#21 (found 2026-11-29).** Live Worker logs (`wrangler tail`) showed
`Failed to load redirects: Error: redirects fetch failed: 522` on every
lookup: a Worker that `fetch()`es its own custom domain is sent to the zone
origin, which doesn't exist. So Admin redirects have not applied in
production (the lookup fails and the middleware falls through). Fix:
`lib/redirect-cache.ts` calls the Worker through the existing
`WORKER_SELF_REFERENCE` service binding (OpenNext runs the middleware inside
the Cloudflare request context, so the binding is available there); local
`next dev`/`start` keep using `fetch`. Evidence:
`tests/redirect-cache.test.ts`; full suite 543/543, `tsc`, lint and
`next build` pass. Deployed in `78ee10d`: live Worker logs now show
`GET https://tbjgrowthtech.com/api/internal/redirects - Ok` for each lookup
and no "Failed to load redirects". No redirect exists in production right
now, so a live 301 is checked the next time one is added.

### 14. CI (`.github/workflows/checks.yml`)
Runs on push to `main` and `app` and on every PR: server-action auth check,
lint of changed files, `tsc`, tests, **`pnpm audit --prod --audit-level=high`**
(new), production build. `.github/dependabot.yml` added. Making it a required
gate needs GitHub branch protection (repo admin; runbook step 7).
Verified on GitHub: the `checks` run is green on `5d838fb` (`app` and `main`).
Cloudflare Workers Builds needed `"packageManager": "pnpm@11.18.0"`
(`5d838fb`): its default pnpm 9 ignores the `pnpm-workspace.yaml` overrides
and stopped with `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`.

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

## Production verification (2026-11-29)

Read-only unless stated. The database host was checked to be the production
one (`ep-crimson-credit-…`) before each database step.

| Check | Result |
|---|---|
| `main` | `78ee10d` |
| Redirect lookup (#21) after deploy, `wrangler tail` | self-call to `/api/internal/redirects` Ok, no 522 |
| `prisma migrate status` | 20 migrations, "Database schema is up to date!" |
| `/`, `/blog`, `/case-studies`, `/services`, `/contact`, `/en-bd`, `/portal/login` | 200 |
| `/admin` signed out | 307 → `/login?from=%2Fadmin` |
| `x-powered-by` | absent |
| `/login` CSP | `'nonce-…' 'strict-dynamic'`, `script-src-attr 'none'`, `challenges.cloudflare.com` allowed (Turnstile) |
| Public CSP | `script-src-attr 'none'` |
| `/api/internal/redirects` without key | 404 |
| Admin (signed in): dashboard, posts, SEO, redirects, settings | load; no CSP errors in the console |
| Stored-XSS scan of the production DB (READ ONLY transaction, 660 text/JSON columns, values never printed) | 0 matches for `<script`, `</script`, `javascript:`, inline handlers, `<iframe`, `<!--`; 9 `schemaJson` rows (Post 2, CaseStudy 7), all valid JSON |
| Live JSON-LD: 13 pages (home, listings, 7 case studies, 2 posts), 35 blocks | all parse as JSON, no raw `<` |
| 404 logger: request to `/security-check-404-nov29` | one `NotFoundLog` row, count 1 |
| Google tokens | encrypted (`--apply`, then dry run); rotated by reconnect, new row encrypted; Search Console data loads |
| Demo redirects | deleted (write, approved by the owner) |
| `pnpm audit --prod` | 0 critical, 0 high, 2 moderate (glob, minimatch; OpenNext build tooling) |

Not checked in production yet: Turnstile after 3 failed logins (needs the
owner's password), Client Hub signed in, Android apps.

## Remaining risks

1. **#21**: deployed and the lookup succeeds; the first real redirect added
   in Admin should be opened once to confirm the 301.
2. **Google**: tokens encrypted and rotated. Check
   <https://myaccount.google.com/permissions> once for older grants of this
   app. GA4 reports 0 because no GA4 tag is installed on the site.
3. **Public-site CSP** still allows inline `<script>` elements. Escaping and
   sanitizing are the main protection there. Removing `'unsafe-inline'` would
   need nonces on every public page, which ends static/ISR caching.
4. **Still to test in production**: Turnstile, Client Hub
   inside pages, the Android apps.
5. **2 moderate advisories** in OpenNext's build tooling (glob, minimatch).
6. **Outbound URL check** can't see DNS: a public hostname resolving to a
   private address isn't caught (Workers can't reach private networks).
7. **Lint backlog**: CI lints changed files only; the rest of the codebase
   still has pre-existing lint errors.
8. **Local `.env` hygiene** (not in git): it contains bare connection strings
   with the production database password on lines without a variable name,
   plus commented-out keys. Clean it up; rotate anything that was ever pasted
   elsewhere.
9. **Branch protection / Dependabot alerts** are not on yet (GitHub admin):
   until then a direct push to `main` deploys without the checks.
