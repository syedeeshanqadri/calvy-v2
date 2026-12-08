# Server changes (Coolify app calvy-v2, uuid 5bw5zvzrptcxlqzc0otlxpe4)

Every change made on the VPS for this app, with how to undo it.

## 2026-11-29: tenant wildcard router `*.calvy.io` through custom container labels

**Why:** every `<slug>.calvy.io` returned Coolify's own "Site not available" 503 page (served by the proxy's catch-all error page): the app had domains `calvy.io` and `www.calvy.io` only, so Traefik had no router for tenant hosts. The Coolify UI rejects `https://*.calvy.io` in Domains.

**What (this app only, no global proxy change, no DNS challenge cert):**
1. `PATCH /api/v1/applications/<uuid>` with `is_container_label_readonly_enabled=false` and `custom_labels` = the 56 labels the container already had (`docs/server-changes/labels-current.txt`) plus 7 new ones (`docs/server-changes/labels-proposed.txt`):
   ```
   traefik.http.routers.calvy-wildcard.entrypoints=https
   traefik.http.routers.calvy-wildcard.rule=HostRegexp(`^[a-z0-9-]+\.calvy\.io$`)
   traefik.http.routers.calvy-wildcard.tls=true
   traefik.http.routers.calvy-wildcard.priority=10
   traefik.http.routers.calvy-wildcard.service=calvy-wildcard
   traefik.http.routers.calvy-wildcard.middlewares=gzip-no-media
   traefik.http.services.calvy-wildcard.loadbalancer.server.port=3000
   ```
   TLS: Cloudflare (proxied, SSL mode Full, not strict) terminates TLS for `*.calvy.io`; the origin uses Traefik's default certificate, so the router has no certresolver. Do not switch Cloudflare to Full (strict) without adding a cert for `*.calvy.io` (it would return 526 on tenant hosts).
2. `POST /api/v1/applications/<uuid>/restart` (deployment `gbhaajdqgchbw06hnbnm2awd`). The restart rebuilt the compose with the new labels; no rebuild was needed. New container `5bw5zvzrptcxlqzc0otlxpe4-20261129T122949`, healthy; the previous one (`...T114321`) was replaced.

**IMPORTANT: readonly labels are now OFF.** Future domain/port changes in Coolify need manual label edits: Coolify no longer regenerates `custom_labels` when domains, the exposed port, noindex or basic auth change. If you change a domain or the port, update the matching `traefik.http.routers.*` / `services.*` lines by hand (and keep the `calvy-wildcard` lines).

**Result (tested after the restart):** origin direct (`curl -k --resolve`) and through Cloudflare: all 10 sample tenants `https://<slug>.calvy.io/` return 200 with the right business title; a random subdomain returns the app's own "Not Found" page (HTTP 200, `noindex`), not the Coolify 503; `/book`, `/book-now`, `/api/health`, `/robots.txt`, `/manifest.json`, static assets, gzip and HSTS work on a tenant host; apex, www, `/api/health` and `/<slug>` unchanged (200). The only CSP violation on tenant pages is the Cloudflare Web Analytics beacon (see docs/audit/step-43/report.md finding 3).

**Env check (names only):** `TRUST_CLOUDFLARE_IP` exists on the app (value not read). `TRUSTED_PROXY_HOPS` is not set (the code default of 1 applies).

**How to undo:**
1. Turn readonly labels back on; Coolify then regenerates the stock labels (the exact set in `docs/server-changes/labels-current.txt`):
   `PATCH /api/v1/applications/<uuid>` body `{"is_container_label_readonly_enabled":true}`
2. `POST /api/v1/applications/<uuid>/restart`.
   Run both through `ssh vps` with the token from `/root/.coolify-api.env` (never printed). To restore the old set without readonly, PATCH `custom_labels` = base64 of `labels-current.txt` instead.

**Follow-up (pre-launch, docs/PLAN.md):** restrict this app's Traefik routers (including `calvy-wildcard`) to Cloudflare's IP ranges with an `ipAllowList` middleware via labels, so `cf-connecting-ip` cannot be spoofed by hitting the origin directly. Traefik's static config has no `forwardedHeaders.trustedIPs`, so `X-Forwarded-For` carries Cloudflare's address; the app needs `TRUST_CLOUDFLARE_IP=1` to see the visitor.

## 2026-12-07: deleted the production QA account `qa-held-mxdfc8sz` (owner-approved)

**Why:** a test sign-up made on calvy.io to verify the "Almost live" screen for held (bot-check fallback) sites (PR #121). It used an `@example.com` address, which must not be used for anything that sends email (use `delivered@resend.dev`). The owner approved deleting it and everything it created.

**What (database only; no container, env or proxy change):** a one-off script run with `node -` inside the app container (`docker exec -i ... node -`), in three modes:
1. Dry run (counts): business 1, user 1, lead 1, NotificationOutbox 2 (`platform.form` "New signup" to the team, sent; `auth.verify` to the QA address, failed), Staff 1, Service 3, WorkingHours 5, PasswordResetToken 1. Everything else 0 (42 places checked: every table with a foreign key to the user or business, plus Lead, NotificationOutbox by business / recipient / payload, NotificationOptOut, EmailLog, VerificationToken, EmailDuplicateReport, WhatsApp tables, AdminSession view-as). No sessions table (JWT); rate-limit counters are in Redis and expire.
2. Backup of every row above: `/root/backups/calvy-v2/qa-held-mxdfc8sz-20261207T153230Z.json` on the VPS (root only, mode 600, 12,566 bytes).
3. Delete in one transaction (outbox rows, lead, then the business, whose staff, services and hours cascade, then the user, whose token cascades). Recount: 0 in all 42 places; `https://qa-held-mxdfc8sz.calvy.io` answers 404.

**Not touched:** `AuditLog` and `AdminAuditLog` (append-only; this account had no rows in either).

**How to undo:** re-insert the rows from the backup JSON in dependency order (user, business, staff, services, working hours, token, lead, outbox), for example with a small Prisma script run the same way (`createMany` per table). There is no reason to restore a QA account; the backup exists for the audit trail.

## 2026-12-07: deleted the production check account `unpub-check-mxdgpyov` (owner-approved)

**Why:** a test sign-up made on calvy.io (address `delivered+unpub-mxdgpyov@resend.dev`) to verify PR #123: a site is not public during the wizard (404, not in the sitemap), the signed-in owner sees the "Preview — not public yet" bar, and the last screen says "Almost live" for a fallback sign-up. The owner approved deleting it and everything it created.

**What (database only; no env, proxy or app setting change):** the same script as above (slug and an owner-address guard changed), copied into the app container `5bw5zvzrptcxlqzc0otlxpe4-20261207T155935` and run with `node`:
1. Dry run (counts): business 1, user 1, lead 1, NotificationOutbox 2, Staff 1, Service 3, WorkingHours 5, PasswordResetToken 1 (15 rows). Everything else 0, in the same 42 places.
2. Backup of every row above: `/root/backups/calvy-v2/unpub-check-mxdgpyov-20261207T161103Z.json` on the VPS (root only, mode 600, 12,413 bytes, 15 rows).
3. Delete in one transaction. Recount: 0 in all 42 places; `https://unpub-check-mxdgpyov.calvy.io` answers 404. The temporary script was removed from the container and from `/root`.

**Not touched:** `AuditLog` and `AdminAuditLog` (no rows for this account in either).

**How to undo:** as above, re-insert the rows from the backup JSON in dependency order. No reason to restore it; the backup is for the audit trail.

## 2026-12-07: applied migration `20261207170000_verify_before_public` by hand after a production outage (owner-approved)

**Why:** PR #126 merged at 17:13Z and Coolify auto-deployed it, but its migration was never applied. Every tenant page and most API routes on calvy.io returned 500 (Prisma P2022, column `Business.deletedAt` does not exist) from about 17:13Z to 17:21Z. Staging (calvy-v2.vercel.app, same database) was down too.

**Root cause:** no automatic step applies migrations on deploy. The Coolify app has no pre-deployment command (`pre_deployment_command` is empty in the API), even though docs/selfhost.md and the Dockerfile say it is `npm run db:deploy:prod`. The Vercel build runs only `prisma generate && next build`, and CI migrates only a throwaway database. Every earlier migration was applied by step 9 of `/ship` (`npm run db:migrate` from the laptop right after the merge). #126 was merged by hand without that step.

**What (database only; no env, proxy or app setting change):**
1. Backup of the `User` and `Business` rows: `/root/backups/calvy-v2/pre-verify-migration-20261207T172059Z.json` on the VPS (root only, mode 600, 103,858 bytes, 31 users, 28 businesses).
2. `prisma migrate deploy` in the app container `5bw5zvzrptcxlqzc0otlxpe4-20261207T171307` at 17:21:20Z. It applied only this migration, which adds columns: `User.disabledAt`, `User.verifyBy`, `User.verifyRemindersSent` (default 0), `Business.deletedAt`, `Business.deletedReason`.
3. Checked afterwards: tenant pages, the sitemap and `/api/health` answer normally again.

**Follow-up:** branch `fix/migrations-on-deploy` makes the image's entrypoint run `prisma migrate deploy` before the server starts (docs/selfhost.md). The Coolify pre-deployment command stays empty, because Coolify runs it in the old container.

**How to undo:** roll the code back to before #126 first, then drop the five columns and delete the `_prisma_migrations` row for `20261207170000_verify_before_public`. The columns hold no data that existed before the migration.

## 2026-12-08: production cron moved into Coolify scheduled tasks (owner-approved)

**Why:** the only scheduler, cron-job.org job `8782530`, called `https://calvy-v2.vercel.app/api/cron/notifications`, which is Vercel staging. Production (calvy.io on Coolify) never received a cron call, so the verification-expiry step (PR #129, which never runs on Vercel) did not run. The owner wants ONE source of cron: production only.

**What (Coolify app settings for this app only; no env, proxy or database change):** two scheduled tasks on app `5bw5zvzrptcxlqzc0otlxpe4`, created through the Coolify API on the server. Each runs inside the app's own container, calls the route on `127.0.0.1:3000` with `Bearer $CRON_SECRET` read from the container env, and exits 0 only on HTTP 200 (`process.exit(r.status-200)`), so a 204 or 401 shows as a failed run. Coolify limits the command to 255 characters.

| Task | uuid | Schedule (UTC) | Route |
|---|---|---|---|
| `notifications-cron` | `jbnfne436a8ektzb2xpghoa8` | `*/2 * * * *` | `/api/cron/notifications` |
| `account-deletions-cron` | `szsggu8lxlmeppawqofnpbwv` | `30 21 * * *` | `/api/cron/account-deletions` |

A first attempt with a longer command returned 500 (Coolify `scheduled_tasks.command` is varchar(255)) and created nothing.

**Checked:** the first three `notifications-cron` runs (15:15, 15:16, 15:18Z) all ended with `success` (exit 0, so HTTP 200). The first run started the 7-day clock for the 7 unverified owners: `verifyBy` = 2026-12-15 15:15Z. Their reminders are due 2026-12-11 and 2026-12-14 (15:15Z), the soft delete 2026-12-15 and the hard delete 2027-01-14.

**Vercel staging:** `CRON_ENABLED` exists there for Production and Preview (set 2026-11-29). It is a Secret, so its value cannot be read back. With it unset or anything but `true`/`1`, every cron route on Vercel answers 204 and does no work (`lib/cronAuth.ts`), and the verification-expiry step also refuses to run on any Vercel deployment. The owner disables cron-job.org job `8782530`.

**How to undo:** delete the tasks (`DELETE /api/v1/applications/5bw5zvzrptcxlqzc0otlxpe4/scheduled-tasks/<task uuid>` through the Coolify API on the server, or Coolify → app → Scheduled Tasks). Then cron runs only wherever cron-job.org points.
