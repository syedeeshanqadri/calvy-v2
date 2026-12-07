# Self-hosting on a VPS (Coolify) — step 42

Calvy runs as one Docker image on a VPS with Coolify (Traefik + Let's Encrypt) at `calvy.io`. **The database is the existing Neon DB, shared with Vercel**, and the env values are the Vercel ones except the URL ones. `calvy-v2.vercel.app` keeps running on the same DB as staging (tenant sites there are served by path, `/slug`).

Nothing in `lib/payments/**`, `lib/subscriptions/**`, `app/api/billing/**` or the payment webhooks changed in this step.

## 1. Env values

Set in Coolify → the application → Environment Variables. Never paste values into git, chat or logs.

| Group | Names | Same as Vercel? |
|---|---|---|
| Database | `DATABASE_URL`, `DIRECT_URL`, `SHADOW_DATABASE_URL` (not needed at runtime) | Same |
| Auth | `NEXTAUTH_SECRET`, `SUPER_ADMIN_EMAIL`, `ADMIN_SETUP_SECRET`, `TRACKING_SECRET`, `NOTIFY_SECRET_KEY`, `NOTIFY_EMAIL` | **Same** (a different `NEXTAUTH_SECRET` would sign everyone out of one side and `NOTIFY_SECRET_KEY` breaks links already emailed) |
| **URLs** | `NEXTAUTH_URL=https://calvy.io`, `NEXT_PUBLIC_APP_URL=https://calvy.io`, `NEXT_PUBLIC_ROOT_DOMAIN=calvy.io` | **Change** |
| Email | `RESEND_API_KEY`, `EMAIL_FROM` | Same |
| Payments | `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`, `RAZORPAY_*`, `FEATURE_ONLINE_PAYMENTS` | Same |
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
- **Migrations:** the image's entrypoint (`scripts/docker-entrypoint.sh`) is the source of truth. The new container runs `prisma migrate deploy` (uses `DIRECT_URL`) before `node server.js` and logs `migrations: up to date` or `migrations: applied N`. If it fails, it logs `migrations: FAILED`, exits non-zero and never serves, so the deploy fails and the old container keeps serving. The image HEALTHCHECK start period (120s) covers the migration. CI builds the image and runs this entrypoint against a throwaway Postgres. `/ship` step 9 (`npm run db:migrate`) stays as a backup only.
- **Migrations are additive only (expand → migrate → contract):** the old container (and Vercel staging, same database) keeps running briefly against the new schema. Never drop or rename a column/table, or make an existing column NOT NULL without a default, in the same release as the code change. Release 1 adds (expand) and the code stops using the old thing; a later release removes it (contract).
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

Only ONE deployment may run jobs, because both share the database. `CRON_ENABLED=true` on Coolify, `false` on Vercel. A disabled deployment still checks the secret (wrong secret: 401) and then answers `204` without doing anything. `vercel.json` no longer schedules anything.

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
- **Payment gateway webhooks — do at payment testing, not now:** Cashfree (Calvy's own plan billing and the Rs 10 fee), Razorpay (plan billing), and each business's own gateway webhook `/api/payments/webhook/[key]`. Their URLs are built from `NEXT_PUBLIC_APP_URL`, so they follow the new domain once the env is switched; the dashboards still need the new URL.
- **Resend:** verify the sending domain is unchanged (no URL involved).

## 8. Rollback

The DB is shared and migrations are additive, so rolling back only means pointing traffic at the previous deployment.

1. Fast: in Cloudflare set `A calvy.io` and `A *.calvy.io` back to the old target (or Vercel's), TTL 60 s. Tenant subdomains on Vercel need wildcard DNS there, so for a full rollback use the Vercel project's own `calvy.io` domain config.
2. Move `CRON_ENABLED`: set `false` on Coolify first, then `true` on Vercel, and point cron-job.org back. Never both `true`.
3. In Coolify use "Rollback" on the previous successful deployment of the app (images are kept) if the new build is the problem and the host is fine.
4. Never roll the database back; if a migration is the cause, fix forward.

## 9. Later: move the database to Mumbai

The app and Neon are far apart today (Neon is in the region it was created in, the VPS elsewhere), which costs a round trip on every query. When the VPS and customers are in India: create a Neon project in `ap-south-1` (Mumbai), `pg_dump`/`pg_restore` (or Neon's branch import) during a short maintenance window with `CRON_ENABLED=false` on both sides, switch `DATABASE_URL`/`DIRECT_URL` on Coolify and Vercel together, run `npm run db:deploy:prod`, smoke-test sign-in and a booking, then re-enable cron. Keep the old project read-only for a week.

## 10. Notes

- **Uploads (Vercel Blob):** the adapter (`lib/storage.ts`) passes `BLOB_READ_WRITE_TOKEN` explicitly to `put`/`del`/`list`, so it does not depend on running on Vercel; files are public `*.public.blob.vercel-storage.com` URLs (allowed in the CSP). The dev `.env.local` has no Blob token, so a real upload could not be tried in step 42: after the first Coolify deploy, upload a logo in Settings and open the URL.
- **`/api/icon`** moved from the Edge to the Node runtime (it only uses `next/og`).
- **Analytics:** `@vercel/analytics` renders only when `VERCEL` is set.
- **Docker in CI:** the `docker-build` job builds the image on every PR (no push).
- **Local proof:** `docker build -t calvy:test --build-arg NEXT_PUBLIC_APP_URL=https://calvy.io --build-arg NEXT_PUBLIC_ROOT_DOMAIN=calvy.io .`, then `docker run` with `-e` for each env name and `-e NEXTAUTH_URL=http://localhost:3100 -p 3100:3000`.
