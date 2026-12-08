import { safeRoute } from "@/lib/api";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { rateLimitStatus } from "@/lib/ratelimit";
import { cronHealth } from "@/lib/cronHeartbeat";

export const dynamic = "force-dynamic";

// Liveness + database reachability for uptime monitors. Returns no secrets,
// versions or configuration, only up/down (and whether the cron is ok or stale).
async function GET_handler() {
  const headers = { "Cache-Control": "no-store" };
  try {
    await prisma.$queryRaw`SELECT 1`;
    // "ok" | "stale" only (stale = no successful notifications-cron run in 10 minutes). No times or counts here: this route is public.
    // A failed cron lookup never makes the app look down: it reads as stale.
    const cron = await cronHealth(prisma).catch(() => "stale" as const);
    // Names only, no secrets: a missing Upstash is reported as a warning, never as down.
    const rl = rateLimitStatus();
    return NextResponse.json({ status: "ok", db: "up", cron, rateLimit: rl.shared ? "shared" : "memory", ...(rl.warning ? { warnings: [rl.warning] } : {}) }, { headers });
  } catch (err) {
    logger.error("health check: database unreachable", { err });
    return NextResponse.json({ status: "degraded", db: "down" }, { status: 503, headers });
  }
}

export const GET = safeRoute(GET_handler);
