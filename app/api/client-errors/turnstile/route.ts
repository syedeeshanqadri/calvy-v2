import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseBody } from "@/lib/validation/common";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { logger } from "@/lib/logger";
import { failureCode } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

const schema = z.object({
  reason: z.enum(["timeout", "script-failed", "not-loaded", "widget-error"]),
  code: z.string().regex(/^\d{3,8}$/).optional(),
  waitedMs: z.number().int().min(0).max(120_000).optional(),
  page: z.enum(["signup", "login"]),
});

/**
 * The browser could not get a Turnstile token (blocked script, widget error code, or no token within the wait). Logs why, with the browser, so a failed
 * sign-up can be explained. Public by design (nobody is signed in on /signup): strictly validated, small, rate limited, stores nothing, no keys.
 */
async function POST_handler(req: NextRequest) {
  const rl = await rateLimit(`turnstile-client:${clientIp(req)}`, 20, 10 * 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;
  const { page, ...client } = parsed.data;
  logger.warn("[turnstile] the browser could not get a token", { page, client, shownAs: failureCode({ client }), userAgent: (req.headers.get("user-agent") ?? "").slice(0, 160) });
  return NextResponse.json({ ok: true });
}

export const POST = safeRoute(POST_handler);
