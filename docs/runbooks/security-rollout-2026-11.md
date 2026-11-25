# Security rollout, November 2026

Deploy steps for the security fixes on branch `app` (commits `1382576` to the
latest "security" commit). Do them **in this order**. Each step says how to
check it worked and how to undo it.

Nothing here has been applied to production yet.

## 0. Before anything: backup

1. Neon console → the project → **Branches** → **Create branch** from the
   production branch. Name it `backup-before-security-2026-11`. This is an
   instant, complete copy and the rollback point for steps 2 and 5.
2. Keep it until a week after step 5.

## 1. Staging check (Neon branch + local production build)

1. Create a second Neon branch from production, e.g. `security-staging`.
2. In a shell, point only that shell at it (`dotenv` never overrides a
   variable that is already set):
   ```powershell
   $env:DIRECT_URL="<staging branch direct URL>"
   $env:DATABASE_URL="<staging branch pooled URL>"
   ```
3. `npx prisma migrate status` must print the **staging** host and list
   `20261126000000_login_ip_and_404_path_indexes` as pending. Then
   `npx prisma migrate deploy`.
4. `node scripts/encrypt-google-tokens.mjs` (dry run) — then `--apply`.
   Needs the same `INTEGRATION_ENCRYPTION_KEY` as production.
5. `pnpm build` then `pnpm start`, and go through the regression list at the
   end of this file against `http://localhost:3000`.
6. Delete `security-staging` afterwards.

## 2. Database migration (production)

`20261126000000_login_ip_and_404_path_indexes` adds two indexes and nothing
else (no table or data change). Safe to run before or after the code deploy.

```powershell
npx prisma migrate status   # must print the PRODUCTION host
npx prisma migrate deploy
```

Rollback (only if needed):
`DROP INDEX "LoginAttempt_ip_createdAt_idx"; DROP INDEX "NotFoundLog_path_idx";`

## 3. Worker variables (Cloudflare → Worker → Settings → Variables and Secrets)

| Variable | Value | Why |
|---|---|---|
| `TURNSTILE_SITE_KEY` | from Cloudflare → Turnstile → Add widget (hostname `tbjgrowthtech.com`, mode Managed) | shown on the login page after failed attempts |
| `TURNSTILE_SECRET_KEY` | same widget, **Secret** | server-side check |
| `CSP_STRICT_MODE` | leave unset (= `enforce`). Set `report-only` only if the admin breaks after deploy | rollout switch for the nonce CSP |

Without the two Turnstile keys the login still works and is never weaker than
before: the old 5-failures-per-account lockout applies instead of the check.

## 4. Deploy the code

Merge `app` into `main` (Cloudflare Workers Builds deploys `main`). The deploy
also creates the new rate-limit bindings in `wrangler.jsonc`
(`LOGIN_IP_LIMITER`, `NOT_FOUND_IP_LIMITER`, `NOT_FOUND_GLOBAL_LIMITER`).

Check right after:

```powershell
curl.exe -sI https://tbjgrowthtech.com/ | findstr /i "x-powered-by content-security-policy"
curl.exe -sI https://tbjgrowthtech.com/login | findstr /i "content-security-policy"
curl.exe -s -o NUL -w "%{http_code}" https://tbjgrowthtech.com/api/internal/redirects
```

Expected: no `x-powered-by`; `/` has `script-src-attr 'none'`; `/login` has
`'nonce-…' 'strict-dynamic'`; the redirects endpoint returns `404`.
Then sign in to `/admin` and open a few pages with the browser console open:
there must be no CSP errors other than one for next-themes' inline script
(expected; a nonce'd copy replaces it).

If the admin, login or portal don't work: set `CSP_STRICT_MODE=report-only`
in the Worker variables (no code deploy needed) and report what the console
shows.

## 5. Google token encryption and rotation

The tokens were readable by any signed-in staff account (the `/admin/seo` page
payload). Treat the stored refresh token as exposed.

1. After step 4 is live: `node scripts/encrypt-google-tokens.mjs` (dry run;
   prints host, rows and whether each token is plaintext). It never prints
   tokens and writes no files.
2. `node scripts/encrypt-google-tokens.mjs --apply`. Each row is locked,
   encrypted, read back and checked before commit.
3. Rotate: in **Admin → SEO**, click **Disconnect** (this now revokes the token
   at Google), then **Connect Google** again. Also check
   <https://myaccount.google.com/permissions> for the connected Google account
   and remove any older grant for this app.
4. Check: the SEO dashboard shows GA4/GSC data again; run the dry run once
   more, every row must say `encrypted`.

Rollback: `node scripts/encrypt-google-tokens.mjs --decrypt` returns the rows
to plaintext. Do that **before** rolling the code back to a version older than
`b30d206`, because older code can't read encrypted tokens. If the key is lost,
reconnect Google (step 5.3); nothing else depends on the stored tokens.

## 6. Dummy redirects (production data)

`/api/internal/redirects` showed two leftover demo redirects:
`/amet-sed-voluptatem → /test` and
`/case-studies/corporis-fugiat-qui → /case-studies/khejur-gur-e-commerce`.
Delete them in **Admin → Redirects** (audit-logged), after the backup in step 0.

## 7. GitHub

- Settings → Branches → add rules for `main` and `app`: require a pull request
  and the `checks` status check.
- Settings → Code security: turn on Dependabot alerts and security updates
  (`.github/dependabot.yml` schedules the weekly PRs).

## Regression list (staging and after deploy)

- Login: wrong password ×3 → Turnstile appears; correct password + check
  passes → admin. 2FA account: code step still works after Turnstile.
- Admin: dashboard, posts (create/edit/save draft), pages with blocks, case
  study, service (features/process/FAQs), testimonial, partner, FAQ, system,
  settings (social URLs, fonts), media upload, redirects, team, profile
  (sessions list, 2FA), SEO dashboard (Google connected, 404 list).
- Integration Hub: webhook/WordPress connection test with an https URL; an
  http:// URL is refused with a clear message.
- Client Hub: portal login, files download, approvals, bookings, sign out.
- Android apps: admin app (biometric lock, push, downloads), client app
  (portal, app lock, push).
- Public site: home, blog post, case study, service, location, a 404 page (its
  path appears in Admin → SEO), newsletter signup, contact form.
- API: `/api/cron/*` with the cron secret, `/api/web-vitals`,
  `/api/internal/client-error`.
