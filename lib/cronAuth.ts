import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

/**
 * Fails closed: in production a missing CRON_SECRET rejects every call.
 * In non-production an unset secret is allowed so local/dev runs can hit the route.
 * When set, `Authorization: Bearer <secret>` is compared in constant time.
 */
export function isCronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const auth = req.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(auth);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Only ONE deployment may run the scheduled jobs (Vercel staging and the self-hosted app share one database). CRON_ENABLED=true turns them on
 * (Coolify); unset or anything else turns them off in production (Vercel). Outside production they stay on so local runs work.
 */
export function cronEnabled(): boolean {
  const v = process.env.CRON_ENABLED?.trim().toLowerCase();
  if (v === undefined || v === "") return process.env.NODE_ENV !== "production";
  return v === "true" || v === "1";
}

/** Null = go ahead. 401 without the secret (always checked first); 204 with the secret when this deployment does not run crons. */
export function cronGate(req: NextRequest): Response | null {
  if (!isCronAuthorized(req)) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  if (!cronEnabled()) return new Response(null, { status: 204 });
  return null;
}
