# Self-hosting on a VPS (Coolify) — step 42

Calvy runs as one Docker image on a VPS with Coolify (Traefik + Let's Encrypt) at `calvy.io`. **Since 2026-12-09 production has its own database: PostgreSQL 18 on the same VPS (Coolify resource `calvy-prod-db`, section 9), backed up daily to Cloudflare R2.** The env values are the Vercel ones except the URL and database ones. `calvy-v2.vercel.app` is staging and stays on the old Neon database together with local dev (`.env.local`); tenant sites there are served by path, `/slug`.

Nothing in `lib/payments/**`, `lib/subscriptions/**`, `app/api/billing/**` or the payment webhooks changed in this step.

## 1. Env values

Set in Coolify → the application → Environment Variables. Never paste values into git, chat or logs.

| Group | Names | Same as Vercel? |
|---|---|---|
| Database | `DATABASE_URL`, `DIRECT_URL` (both the internal URL of `calvy-prod-db`, no pooler), `PROD_DB_HOSTS` (its internal host, for the e2e fixture denylist), `SHADOW_DATABASE_URL` (not needed at runtime) | **Different**: Vercel and `.env.local` point at Neon |
| Auth | `NEXTAUTH_SECRET`, `SUPER_ADMIN_EMAIL`, `ADMIN_SETUP_SECRET`, `TRACKING_SECRET`, `NOTIFY_SECRET_KEY`, `NOTIFY_EMAIL` | **Same** (a different `NEXTAUTH_SECRET` would sign everyone out of one side and `NOTIFY_SECRET_KEY` breaks links already emailed) |
| **URLs** | `NEXTAUTH_URL=https://calvy.io`, `NEXT_PUBLIC_APP_URL=https://calvy.io`, `NEXT_PUBLIC_ROOT_DOMAIN=calvy.io` | **Change** |
| Email | `RESEND_API_KEY`, `EMAIL_FROM` | Same |
| Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `FEATURE_ONLINE_PAYMENTS`; Razorpay is the only gateway for Calvy's own money (the Rs 10 fee and plan billing, India and abroad). `CALVY_PAYMENT_GATEWAY` and `CALVY_INDIA_PLAN_GATEWAY` are ignored now (remove them if set). `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` are optional: only to keep reading and reconciling subscriptions that were created on Cashfree before the move | Same |
| OAuth / Meta / Turnstile | `GOOGLE_CLIENT_ID/SECRET`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Same |
| Push / monitoring | `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | Same |
| Storage | `BLOB_READ_WRITE_TOKEN` | Same (Vercel Blob keeps working off Vercel; uploads and reads go through the token and public blob URLs) |
| Rate limit | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Same |
| Cron | `CRON_SECRET` (same), **`CRON_ENABLED=true`** | **New**. Vercel must have `CRON_ENABLED=false` (or unset) |
| Client IP | `TRUSTED_PROXY_HOPS=1` (default), `TRUST_CLOUDFLARE_IP` unset while the DNS is grey cloud | **New** |

**Build variables.** `NEXT_PUBLIC_*` values are baked into the JavaScript at build time. In Coolify tick "Build Variable" for `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ROOT_DOMAIN`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_SENTRY_DSN` (the Dockerfile declares them as build args). Changing one means a redeploy, not a restart.

Do **not** set `VERCEL`, `VERCEL_ENV` or `VERCEL_AUTOMATION_BYPASS_SECRET` on Coolify. `VERCEL` is how the app decides to render Vercel Analytics (off self-hosted).

## 2. Coolify settings

- **Source:** the GitHub repo, branch `main`. **Build pack:** Dockerfile (`/Dockerfile`, base directory `/`).
- **Port:** Ports Exposes `3000`.
- **Health check:** enabled, path `/api/health`, port `3000`, method GET, expected status `200`, start period 30s. (The image also has its own HEALTHCHECK.)
- **Pre-deployment command:** leave EMPTY. Coolify runs it in the existing (old) container, which does not have the new migration files (our first deploy log: "Pre-deployment command: No running containers found. Skipping.").
- **Migrations:** the image's entrypoint (`scripts/docker-entrypoint.sh`) is the source of truth. The new container runs `prisma migrate deploy` (uses `DIRECT_URL`) before `node server.js` and logs `migrations: up to date` or `migrations: applied N`. If the database cannot be reached yet (Prisma P1001/P1002/P1017, for example right after a server reboot), it logs `migrations: database not reachable yet, retrying in 5s` and retries for up to `MIGRATE_RETRY_SECONDS` (default 60); any other failure is not retried. If it fails, it logs `migrations: FAILED`, exits non-zero and never serves, so the deploy fails and the old container keeps serving. The image HEALTHCHECK start period (120s) covers the migration. CI builds the image and runs this entrypoint against a throwaway Postgres. `/ship` step 9 (`npm run db:migrate`) stays as a backup only.
- **Migrations are additive only (expand → migrate → contract):** the old container keeps running briefly against the new schema during every deploy (Vercel staging has its own database since 2026-12-09, so staging must be migrated separately: `npm run db:migrate` from the laptop applies to Neon). Never drop or rename a column/table, or make an existing column NOT NULL without a default, in the same release as the code change. Release 1 adds (expand) and the code stops using the old thing; a later release removes it (contract).
- **Domains:** `https://calvy.io,https://www.calvy.io` only (the Coolify UI rejects a wildcard here). Tenant subdomains `*.calvy.io` come from custom labels on this app (router `calvy-wildcard`, see docs/server-changes.md); Cloudflare (proxied, SSL Full) terminates TLS for them, so the router has `tls=true` and no cert resolver, and no DNS-challenge cert is needed. With "container label readonly" OFF, a domain or port change in Coolify does not update labels: edit them by hand.
- **Auto deploy:** off until the first cutover is checked; then on for `main`.
- **Resources:** about 150-300 MB RAM at runtime (1 GB server is enough to run). The image BUILD peaked at about 3.5 GB of RAM (measured in a 6 GB Colima VM, 4 CPUs, about 5 min cold), so build on a 4 GB+ server with 2 GB swap, or build in CI and have Coolify pull the image. Image size 935 MB.

## 3. Traefik wildcard certificate (Cloudflare DNS challenge)

Let's Encrypt only issues `*.calvy.io` through a DNS-01 challenge.

1. Cloudflare → My Profile → API Tokens → Create Token: permissions `Zone:DNS:Edit` and `Zone:Zone:Read`, scoped to the `calvy.io` zone only. Keep it out of git.
2. Coolify → Server → Proxy (Traefik) → edit the configuration: add the env `CF_DNS_API_TOKEN=<token>` to the proxy container, and a resolver:
   ```
   --certificatesresolvers.letsencrypt.acme.dnschallenge=true
   --certificatesresolvers.letsencrypt.acme.dnschallenge.provider=cloudflare
   ```
   (keep the existing `email`, `storage` and `httpchallenge` flags that Coolify generated for the other domains).
3. On the app, the wildcard domain gets its cert through that resolver (Coolify labels: `tls.certresolver=letsencrypt`, `tls.domains[0].main=calvy.io`, `tls.domains[0].sans=*.calvy.io`).
4. Cloudflare DNS, **grey cloud (DNS only)**: `A calvy.io → VPS IP`, `A *.calvy.io → VPS IP`, `CNAME www → calvy.io`.

## 4. Tenant routing behind Traefik

`proxy.ts` reads the `Host` header, which Traefik forwards unchanged, and rewrites `{slug}.calvy.io/<path>` to `/{slug}/<path>`. It is host-based (no Vercel header). With `NEXT_PUBLIC_ROOT_DOMAIN=calvy.io` tenants are served on subdomains; on `*.vercel.app` or `localhost` the app falls back to `/slug` paths (`lib/siteBase.ts`). The only `vercel.app` strings in the code are that fallback test.

## 5. Client IP (rate limits, audit logs, Turnstile)

`clientIp()` reads `x-forwarded-for` from the **right**: Traefik appends the address it saw, so the last entry (with `TRUSTED_PROXY_HOPS=1`) is the real client and anything the client forged to the left is ignored. If you ever put another proxy in front (Cloudflare orange cloud), either set `TRUSTED_PROXY_HOPS=2` or set `TRUST_CLOUDFLARE_IP=1` to use `cf-connecting-ip`. Do not set `TRUST_CLOUDFLARE_IP=1` while the site is grey cloud: a client could then send that header itself.

## 6. Scheduled jobs (cron-job.org)

Only ONE deployment runs jobs: production. `CRON_ENABLED=true` on Coolify, `false` on Vercel (staging's own Neon database therefore shows `"cron":"stale"` in `/api/health`; that is expected). A disabled deployment still checks the secret (wrong secret: 401) and then answers `204` without doing anything. `vercel.json` no longer schedules anything.

Both calls: `GET`, header `Authorization: Bearer <CRON_SECRET>`, timeout 60 s, notify on failure. No Vercel bypass header is needed against calvy.io.

| Job | URL | Schedule (UTC) |
|---|---|---|
| Notifications, reminders, holds, subscriptions | `https://calvy.io/api/cron/notifications` | `*/2 * * * *` |
| Account deletions (30-day grace) | `https://calvy.io/api/cron/account-deletions` | `30 21 * * *` |

The existing cron-job.org job `8782530` points at `calvy-v2.vercel.app`; at cutover change its URL to calvy.io, drop the `x-vercel-protection-bypass` header, and create the second (daily) job, which before ran from Vercel's own cron.

## 7. External dashboards to update at cutover

- **Google OAuth:** add `https://calvy.io/api/auth/callback/google` to Authorized redirect URIs and `https://calvy.io` to JavaScript origins (keep the vercel.app ones for staging).
- **Meta (WhatsApp) webhook:** callback URL `https://calvy.io/api/whatsapp/webhook` (same verify token); app domains and the Embedded Signup allowed domains get `calvy.io`.
- **Cloudflare Turnstile:** add `calvy.io` (a wildcard `*.calvy.io` is not needed, the widget is on the apex only) to the widget's hostnames.
- **cron-job.org:** section 6.
- **Payment gateway webhooks — do at payment testing, not now:** Razorpay is the only gateway for Calvy's own money: ONE webhook, `https://calvy.io/api/billing/razorpay/webhook`, signed with `RAZORPAY_WEBHOOK_SECRET`, with these events on: `order.paid`, `payment.captured`, `payment.failed`, `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `payment_link.paid`, `refund.processed` and the dispute events `payment.dispute.created`, `payment.dispute.under_review`, `payment.dispute.won`, `payment.dispute.lost`, `payment.dispute.closed` (disputes are shown in Admin → Payments; Calvy issues no refunds). The old Cashfree webhook URLs stay reachable but are dormant and can be removed from the Cashfree dashboard. Then each business's own gateway webhook `/api/payments/webhook/[key]`. Their URLs are built from `NEXT_PUBLIC_APP_URL`, so they follow the new domain once the env is switched; the dashboards still need the new URL.
- **Resend:** verify the sending domain is unchanged (no URL involved).

## 8. Rollback

Migrations are additive, so rolling back the code only means pointing traffic at the previous deployment. Production and Vercel no longer share a database: pointing traffic at Vercel serves the Neon data, which stopped at the 2026-12-09 split. To roll back the database itself, see section 9.4.

1. Fast: in Cloudflare set `A calvy.io` and `A *.calvy.io` back to the old target (or Vercel's), TTL 60 s. Tenant subdomains on Vercel need wildcard DNS there, so for a full rollback use the Vercel project's own `calvy.io` domain config.
2. Move `CRON_ENABLED`: set `false` on Coolify first, then `true` on Vercel, and point cron-job.org back. Never both `true`.
3. In Coolify use "Rollback" on the previous successful deployment of the app (images are kept) if the new build is the problem and the host is fine.
4. Never roll the database back; if a migration is the cause, fix forward.

## 9. Production database (Coolify Postgres on the VPS) and backups

Moved from the shared Neon database on 2026-12-09 (docs/server-changes.md). Neon stays as the staging/dev database (Vercel + `.env.local`).

### 9.1 What runs

| | |
|---|---|
| Coolify resource | `calvy-prod-db`, uuid `vbidish4adzmbsagvomrnio5`, project `calvy` / environment `production` |
| Image | `postgres:18-alpine` (PostgreSQL 18.7, same major as Neon) |
| Network | Coolify network `coolify` only. **Not public:** no public port, no host port binding |
| Internal URL | `postgresql://calvy:<password>@vbidish4adzmbsagvomrnio5:5432/calvy` (user and database `calvy`; the 64-hex password exists only in Coolify and the container env `POSTGRES_PASSWORD`) |
| Storage | named volume `postgres-data-vbidish4adzmbsagvomrnio5` at `/var/lib/postgresql` (PG18 layout, data under `18/`) |
| Limits | memory 1 GB (no extra swap), reservation 256 MB, 1 CPU |
| Restart | `unless-stopped` (app container too); Docker starts at boot, and the app entrypoint retries the database for 60 s, so a reboot recovers without manual steps |

**Reaching it from the laptop** (verification, `prisma migrate status`, one-off queries): an SSH tunnel, never a public port. Find the container IP with `ssh vps 'docker inspect vbidish4adzmbsagvomrnio5 --format "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}"'`, then `ssh -f -N -L 127.0.0.1:15432:<ip>:5432 vps`. The local URL lives in `~/.config/calvy/coolify-pg.env` (mode 600, `COOLIFY_PG_URL`, `sslmode=disable` because the traffic is inside the tunnel).

### 9.2 Backups

- **Coolify scheduled backup** `brimwubefrlvn3jyedofc7nx` on the resource: daily `0 2 * * *` UTC (the server timezone is UTC), `pg_dump --format=custom` of database `calvy`.
- **Off-site:** Coolify S3 storage `calvy-r2-backups` (uuid `u5xsxmtiamfrk3r552qq47w0`), Cloudflare R2 bucket `calvy-db-backups`. Object key: `data/coolify/backups/databases/root-team-0/calvy-prod-db-vbidish4adzmbsagvomrnio5/pg-dump-calvy-<unix time>-<id>.dmp`. The R2 keys are in `~/.config/calvy/r2-backup.env` on the laptop and in Coolify; never in git.
- **Retention:** 14 days in R2 and 14 days locally on the VPS (`/data/coolify/backups/...`).
- **Status:** Coolify → `calvy-prod-db` → Backups, or `GET /api/v1/databases/vbidish4adzmbsagvomrnio5/backups/brimwubefrlvn3jyedofc7nx/executions` through the API on the server.
- **First backup and test restore:** 2026-12-09 07:54Z, 267,881 bytes, restored into a throwaway local Postgres 18: all 69 tables identical to production (counts and content hashes).
- **Failure alert (our own monitor, `lib/backupHeartbeat.ts`):** Coolify has no email channel set up, so the production server checks the bucket itself (instrumentation.ts, first check 2 minutes after start, then hourly, only where `CRON_ENABLED=true`). It lists the bucket read-only (ListObjectsV2 under `data/coolify/backups/databases/`) with the Coolify app env `R2_BACKUP_ENDPOINT`, `R2_BACKUP_BUCKET`, `R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY` (optional `R2_BACKUP_PREFIX`); without them it logs `[backup] backup monitor off` and does nothing. **Stale = the newest `.dmp` is 26 hours old or more, or is 1 KB or smaller, or none exists.** Then team@calvy.io gets one email a day while it stays stale, and one when it recovers; Admin → Overview shows a green `Backup: ok (last at …)` tile or a red `Backup stale` tile (state in `CronMonitor`, job `backup`). If R2 itself cannot be read, the last known backup time decides, and a server that never saw a backup waits 26 hours from its start. Startup log line: `[backup] backup monitor on …`.
- **A backup only counts once a restore has worked:** do the test restore (9.3 A) every month (PLAN.md has the reminder).

### 9.3 Restore from backup (runbook)

**A. Test restore (monthly, touches nothing in production).** On the laptop, with `brew install postgresql@18` (keg-only, binaries in `/opt/homebrew/opt/postgresql@18/bin`):

1. Download the newest `.dmp` from R2 (Cloudflare dashboard → R2 → `calvy-db-backups`, or `curl --aws-sigv4 "aws:amz:auto:s3"` with the keys passed in a curl config on stdin, never on the command line).
2. Throwaway cluster, socket only: `initdb -D /tmp/calvy-restore -U calvy --auth=trust`, then `pg_ctl -D /tmp/calvy-restore -o "-p 55432 -k /tmp -c listen_addresses=''" -l /tmp/calvy-restore.log -w start`, then `createdb -h /tmp -p 55432 -U calvy calvy_restore_test`.
3. `pg_restore -h /tmp -p 55432 -U calvy -d calvy_restore_test --no-owner --no-privileges --exit-on-error <file>.dmp` must exit 0.
4. Compare per-table row counts with production through the tunnel (9.1). Set the test database to UTC first (`alter database calvy_restore_test set timezone='UTC'`) if you compare text or hashes, because timestamps print in the session timezone.
5. `pg_ctl -D /tmp/calvy-restore stop`, then delete the cluster and the `.dmp` (it holds customer data).

**B. Real restore into production** (data loss or corruption). Ask the owner first; it is a production change.

1. Pause both Coolify scheduled tasks (`PATCH /api/v1/applications/5bw5zvzrptcxlqzc0otlxpe4/scheduled-tasks/<uuid>` with `{"enabled":false}`; uuids in 9.4 below and docs/server-changes.md). Optionally stop the app in Coolify so nothing writes.
2. Take a backup of the current state first (Coolify → Backups → Backup now) even if it is broken, so the restore can be undone.
3. Copy the chosen `.dmp` into the database container: `docker cp <file>.dmp vbidish4adzmbsagvomrnio5:/tmp/restore.dmp` (download it on the VPS, or copy it from `/data/coolify/backups/...` if the local copy still exists).
4. `docker exec vbidish4adzmbsagvomrnio5 pg_restore -U calvy -d calvy --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error /tmp/restore.dmp`, then remove `/tmp/restore.dmp`.
5. If the volume itself is gone, start the resource again in Coolify (an empty data directory is initialised with the same user, password and database from the resource settings), then step 4.
6. Restart the app (`POST /api/v1/applications/5bw5zvzrptcxlqzc0otlxpe4/restart`); its log must say `migrations: up to date` (or `applied N` if the backup is older than the latest migration).
7. Re-enable the scheduled tasks, check `/api/health` (`"db":"up"`, `"cron":"ok"` after the next run), sign in, open a tenant site. Log it in docs/server-changes.md.

### 9.4 Roll back to Neon

Point Coolify `DATABASE_URL` and `DIRECT_URL` back at the Neon URLs (the same values as `DATABASE_URL`/`DIRECT_URL` in `.env.local`; pipe them to `PATCH /api/v1/applications/5bw5zvzrptcxlqzc0otlxpe4/envs`, never echo them), then restart the app (staging and production then share Neon again). **Data written after the 2026-12-09 split lives only in the Coolify database:** copy it over first (pg_dump of `calvy` → restore into Neon) if it must survive. Scheduled tasks: `notifications-cron` `jbnfne436a8ektzb2xpghoa8`, `account-deletions-cron` `szsggu8lxlmeppawqofnpbwv`.

## 10. Notes

- **Uploads (Vercel Blob):** the adapter (`lib/storage.ts`) passes `BLOB_READ_WRITE_TOKEN` explicitly to `put`/`del`/`list`, so it does not depend on running on Vercel; files are public `*.public.blob.vercel-storage.com` URLs (allowed in the CSP). The dev `.env.local` has no Blob token, so a real upload could not be tried in step 42: after the first Coolify deploy, upload a logo in Settings and open the URL.
- **`/api/icon`** moved from the Edge to the Node runtime (it only uses `next/og`).
- **Analytics:** `@vercel/analytics` renders only when `VERCEL` is set.
- **Docker in CI:** the `docker-build` job builds the image on every PR (no push).
- **Local proof:** `docker build -t calvy:test --build-arg NEXT_PUBLIC_APP_URL=https://calvy.io --build-arg NEXT_PUBLIC_ROOT_DOMAIN=calvy.io .`, then `docker run` with `-e` for each env name and `-e NEXTAUTH_URL=http://localhost:3100 -p 3100:3000`.
