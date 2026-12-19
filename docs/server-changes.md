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

## 2026-12-09: production moved to its own database, PostgreSQL 18 on this VPS (owner-approved)

**Why:** production (calvy.io) and staging (calvy-v2.vercel.app, local dev) shared one Neon database in us-east-2, far from the VPS. The owner chose a free database next to the app over a paid Neon project. (A Neon Frankfurt project was prepared first and then not used; nothing was written to it. The owner deletes it.)

**What:**
1. **New Coolify resource** (shared server, owner-approved): PostgreSQL `calvy-prod-db`, uuid `vbidish4adzmbsagvomrnio5`, image `postgres:18-alpine` (18.7, same as Neon), project `calvy` / `production`, network `coolify` only, `is_public=false` (no host port), memory 1 GB (swap 1 GB total, reservation 256 MB), 1 CPU, restart `unless-stopped`, volume `postgres-data-vbidish4adzmbsagvomrnio5` at `/var/lib/postgresql`. User/database `calvy`; password `openssl rand -hex 32` generated on the server, never printed.
2. **Coolify S3 storage** `calvy-r2-backups` (uuid `u5xsxmtiamfrk3r552qq47w0`): Cloudflare R2 bucket `calvy-db-backups`, region `auto`, path style. Validated.
3. **Window 07:44:36Z to 07:54:00Z (9.5 min):** both scheduled tasks paused through the API; `pg_dump --format=custom --no-owner --no-privileges` from Neon run inside the new container (17 s, 271,722 bytes) and `pg_restore --no-owner --no-privileges --single-transaction --exit-on-error` into `calvy` (only the `SCHEMA public` entry skipped, it already exists); dump file deleted.
4. **Verified before the switch:** all 69 tables identical (row counts and an md5 of every row, 1,885 rows); `_prisma_migrations` identical (64) and `prisma migrate status` up to date; triggers (2), foreign keys (57) and indexes (181) equal; no sequences or identity columns (text ids); clinic, city-care-clinic and alex-johnson-studio services and appointments identical; the WhatsApp config decrypts with production's `NOTIFY_SECRET_KEY` (checked inside the app container); no `e2e-admin@calvy.test` user.
5. **Switch:** Coolify env `DATABASE_URL` and `DIRECT_URL` of app `5bw5zvzrptcxlqzc0otlxpe4` updated in place to the internal URL (`…@vbidish4adzmbsagvomrnio5:5432/calvy`, built on the server, never printed); new env `PROD_DB_HOSTS=vbidish4adzmbsagvomrnio5`. Coolify restart (no rebuild), deployment `qrvx4ftqvjw8q7glztep9zl4`, finished 07:52:51Z. New container log: `migrations: up to date`; its database host is `vbidish4adzmbsagvomrnio5`. `NOTIFY_SECRET_KEY` and the VAPID keys unchanged.
6. **After the switch:** re-compare against Neon still 69/69 identical (nothing was written during the window). Scheduled tasks re-enabled 07:54Z; the 07:54:02Z `notifications-cron` run succeeded and exists only in the new database (CronRun 476 vs Neon 475). `/api/health`: `"db":"up","cron":"ok"`. The cron was stale for about one second (07:44:02 to 07:54:03); the stale alert needs 20 minutes, so none was emailed.
7. **Backups:** Coolify scheduled backup `brimwubefrlvn3jyedofc7nx`: `0 2 * * *` UTC, database `calvy`, save to R2, 14 days in R2 and 14 days locally, missing-backup notice after 2 days. First backup run at once: 07:54Z, 267,881 bytes, present in R2. **Test restore:** downloaded from R2 into a throwaway local Postgres 18: `pg_restore` exit 0, all 69 tables identical to production (counts and hashes); the copy was deleted.
8. `.env.local`: `PROD_DB_HOSTS` placeholder replaced with `vbidish4adzmbsagvomrnio5`. Vercel env not touched (database variables last changed 37–44 days ago); staging stays on Neon and now shows `"cron":"stale"`, which is expected.

**Open:** Coolify has no email channel configured, so a failed backup does not notify anyone yet (follow-up chosen by the owner). Rs 10 test booking on clinic not made (the owner decides; online payments are on).

**How to undo (roll back to Neon):** pipe the Neon `DATABASE_URL`/`DIRECT_URL` (same values as in `.env.local`) to `PATCH /api/v1/applications/5bw5zvzrptcxlqzc0otlxpe4/envs` through the API on the server, set `PROD_DB_HOSTS` back, restart the app. **Data written after 07:54Z on 2026-12-09 lives only in the Coolify database;** dump `calvy` and restore it into Neon first if it must survive. Delete the backup schedule, the S3 storage and the database resource only with the owner's written OK (the volume holds production data).

## 2026-12-09: backup monitor env on the app (owner-approved)

**Why:** Coolify has no email channel, so a failed daily backup to R2 would notify nobody. The app now checks the bucket itself (lib/backupHeartbeat.ts, docs/selfhost.md section 9.2).

**What (app `5bw5zvzrptcxlqzc0otlxpe4` env only; no container, proxy or database change):** four new runtime env names, values from `~/.config/calvy/r2-backup.env`, sent from the laptop to the Coolify API over ssh without echoing: `R2_BACKUP_ENDPOINT`, `R2_BACKUP_BUCKET`, `R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY` (not build variables). The app only lists the bucket (ListObjectsV2); it never reads, writes or deletes a backup. Same R2 key pair Coolify uses for the upload (a separate read-only key would be better; Cloudflare R2 → Manage API tokens).

**Side effect to clean up:** Coolify's bulk env endpoint also created a *preview* copy of each name (4 extra entries, `is_preview=true`). Previews are not used for this app; the API token has no delete permission, so delete them by hand: Coolify → calvy-v2 → Environment Variables → Preview Deployments → the four `R2_BACKUP_*` rows.

**How to undo:** delete the four `R2_BACKUP_*` variables (and their preview copies) in Coolify and restart; the monitor then logs `[backup] backup monitor off` and stops checking.

## 2026-12-15: database backup before ending the city-care-clinic Cashfree test subscription (owner-requested in the step-34 brief)

**Why:** step 34 moves all of Calvy's own payments to Razorpay. The old Cashfree test subscription of `city-care-clinic` (one ACTIVE row, professional, monthly, period end 2027-01-10) is to be ended, after the owner's OK on the exact change.

**What:** one full custom-format dump of the production database, `pg_dump -Fc` run inside the `calvy-prod-db` container, written to `/root/backups/calvy-prod-pre-citycare-cashfree-end-20261215-0542.dump` on the VPS (about 500 KB, 423 entries, listing checked with `pg_restore -l`). Nothing else on the server was changed; the subscription itself is NOT changed yet.

**How to undo / restore:** the file is only a backup (delete it with `rm` when no longer needed, with the owner's OK). To restore, follow the runbook in docs/selfhost.md section 9.3, with this file as the dump.

## 2026-12-15: city-care-clinic Cashfree test subscription: end attempted, NOT done (no change made)

**Why:** the owner approved "end it now": cancel the mandate at Cashfree first, and only after Cashfree confirms, set the row ENDED and move the business to Free.

**What happened:** the production app container has no Cashfree credentials (CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENV are all unset there, checked by length only), so the Cashfree cancel could not be sent. As agreed, nothing was changed: the subscription row (`cmxh9gszs001v13wj86upcjfo`) is still ACTIVE and the business is still on its paid plan. Only the backup from the entry above exists.

**Options:** (1) cancel the mandate in the Cashfree dashboard by hand (subscription id starts `calvy_sub_cmvm`), then have the row ended in the database; or (2) give the owner's OK to end the row in the database only, leaving the Cashfree side to expire or be cancelled by hand.

## 2026-12-15: city-care-clinic Sandbox Cashfree subscription ended in the database (owner-approved)

**Why:** it was a Sandbox test subscription (nothing live at Cashfree to cancel); the owner asked to end the row and move the business to Free.

**What (production database, one transaction):** `Subscription cmxh9gszs001v13wj86upcjfo`: state ACTIVE → ENDED, endedReason "ended by owner", pending change and charge cleared, currentPeriodEnd set to now. `Business city-care-clinic`: plan business → free, planStatus active → free. No Cashfree call was made. Backup taken first: `/root/backups/calvy-prod-pre-citycare-cashfree-end-20261215-0542.dump` (entry above).

**How to undo:** restore the two rows from that dump, or set the subscription back to ACTIVE (previous period end 2027-01-10) and the business back to plan business, planStatus active.

## 2026-12-15: meta-review-clinic and sharma-family-clinic moved to Free (owner-requested, test data)

**Why:** both are test clinics on an admin-set Professional plan with no subscription. Since step 37 an India clinic on Premium pays Calvy's Rs 10 fee; the owner does not want test data charged on an admin-set plan.

**Backup first:** `/root/backups/calvy-prod-pre-clinic-test-free-20261215.dump` on the VPS (pg_dump -Fc of the production database, taken just before the change).

**What (production database):** `UPDATE "Business" SET plan='free', "planStatus"='free'` for slugs `meta-review-clinic` and `sharma-family-clinic` (2 rows, both had plan professional / active and no Subscription rows). Nothing else changed.

**How to undo:** `UPDATE "Business" SET plan='professional', "planStatus"='active' WHERE slug IN ('meta-review-clinic','sharma-family-clinic')`, or restore the two rows from the dump.

## 2026-12-15: "Calvy Test Clinic" created on production (owner-requested, TEST DATA)

**Why:** a clinic for the owner's manual testing of the clinic queue, reception and doctor screens on the live site.

**Backup first:** `/root/backups/calvy-prod-pre-test-clinic-20261215.dump` on the VPS (pg_dump -Fc, 532,710 bytes, 437 entries listed by pg_restore -l).

**What (production database, through the SSH tunnel, one-off script, passwords generated at random and written only to `~/.config/calvy/test-clinic-logins.txt`, mode 600):**
- `Business` slug `test-clinic-calvy` (Clinic, India/INR, Free, token mode, queue control Both, onboarding complete, owner verified) and its owner `User`.
- 2 `Staff` (Dr. Ahmed Test, Dr. Sana Test), 2 `Service` (Rs 400 / Rs 500), 2 `StaffService`, 4 `TokenSession` (per doctor: "Clinic hours" Mon-Sat 10:00-14:00 and a "Today test session" on Tuesdays, 4 hours ending 23:59 because a session cannot cross midnight), max 5 tokens, 10 min each.
- 3 `User` + 3 `TeamMember` (Doctor A and B linked to their Staff, one Reception), all addresses are plus-tagged (`+owner`, `+dra`, `+drb`, `+reception`) of the owner's own Gmail.
- `Coupon` CALVY / `CLINICTEST` (target FEE, 100%, 20 uses, this business only).
- 5 sample bookings made through the live `POST /api/bookings` (3 for Dr. Ahmed, 2 for Dr. Sana, today, patients "Test Patient One..Five", emails `+p1..+p5`), each using CLINICTEST (5 `CouponRedemption` rows; no payment taken).

**How to find it all for the pre-launch cleanup:** the business `test-clinic-calvy` (everything under it cascades), the five users `+owner`, `+dra`, `+drb`, `+reception` (Users are not deleted by the cascade, delete them by email), the clients `+p1..+p5`, and Coupon `CLINICTEST`.

**How to undo:** restore from the dump, or after the owner's written OK delete the business, those users, the clients and the coupon.

## 2026-12-16: the four Calvy Test Clinic passwords rotated (owner-requested)

**Why:** the old passwords were printed into a working session by mistake. Test data only, nothing left the machine.

**Backup first:** `/root/backups/calvy-prod-pre-test-pw-rotate-20261216.dump` on the VPS (pg_dump -Fc, 553,495 bytes, 437 entries listed by pg_restore -l).

**What:** `User.password` (bcrypt, cost 12) for the owner, Doctor A, Doctor B and Reception of `test-clinic-calvy`, in one transaction through the SSH tunnel. New passwords are random and were written only to `~/.config/calvy/test-clinic-logins.txt` (mode 600). Verified by a headless login on calvy.io: all four pass.

**How to undo:** restore the four `User.password` values from the dump (or just rotate again).


## 2026-12-19: production checklist run (PR D, step-59)

- What: `tests/prod/prod-checklist.spec.ts` (run with `playwright.prod.config.ts`, not part of CI) was run several times against the Calvy Test Clinic on production. Each run created 8 test bookings (tagged `delivered+pd-<tag>-*@resend.dev`), one Dr B leave day, and toggled queue control and the notes toggle, then deleted every row it created and restored the settings. The final run's results are in `docs/qa/prod-checklist/results.md`.
- Backup first: local `pg_dump -Fc` through the SSH tunnel, `~/Backups/calvy/prod-20261219-1603-before-prD.dump` (outside the repo).
- Manual clean-up after two early runs: 8 `Customer` rows and 13 `NotificationOutbox` rows created by those runs (all `pd-` test recipients, found by exact filter) were deleted by hand; the spec now cleans both tables itself.
- Side effect: each test booking created an unpaid Rs 10 Razorpay order (no one pays it); the close-session test queued 3 customer emails to `resend.dev` test addresses.
- Undo: nothing to undo; the clinic's row counts were verified equal to the start of the run.
