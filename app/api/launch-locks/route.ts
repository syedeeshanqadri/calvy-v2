import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getLaunchLocks } from "@/lib/launchLocks";
import { safeRoute } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Public: which launch locks are on (the pricing, billing and onboarding screens grey things out from it). Enforcement is on the server routes. */
async function GET_handler() {
  return NextResponse.json(await getLaunchLocks(prisma), { headers: { "Cache-Control": "no-store" } });
}
export const GET = safeRoute(GET_handler);
