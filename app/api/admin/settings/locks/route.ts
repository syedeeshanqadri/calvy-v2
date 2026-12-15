import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { needsReauth, requireAdminApi } from "@/lib/admin/auth";
import { adminAudit } from "@/lib/admin/audit";
import { LOCK_KEYS, getLaunchLocks } from "@/lib/launchLocks";
import { parseBody } from "@/lib/validation/common";

export const dynamic = "force-dynamic";

const schema = z.object({
  clinicOnly: z.boolean(),
  premiumClosed: z.boolean(),
  reason: z.string().trim().min(8, "Give a reason (at least 8 characters).").max(500),
});

/** Reopen or close the two launch locks. Needs a reason and a fresh authenticator code; audited with before and after. */
async function PUT_handler(req: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.res;
  const re = needsReauth(gate.ctx);
  if (re) return re;
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;
  const before = await getLaunchLocks(prisma);
  const after = { clinicOnly: parsed.data.clinicOnly, premiumClosed: parsed.data.premiumClosed };
  await prisma.$transaction(async (tx) => {
    for (const [k, key] of Object.entries(LOCK_KEYS) as [keyof typeof LOCK_KEYS, string][]) {
      const value = after[k] ? "1" : "0";
      await tx.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    await adminAudit(tx, gate.ctx.user, { action: "settings.locks_changed", reason: parsed.data.reason, detail: { before, after } });
  });
  return NextResponse.json({ ok: true });
}
export const PUT = safeRoute(PUT_handler);
