import { requireAdminApi } from "@/lib/admin/auth";
import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBody } from "@/lib/validation/common";
import { adminAudit } from "@/lib/admin/audit";
import { CALVY_OWNER } from "@/lib/coupons/service";
import { CODE_PATTERN, normalizeCode } from "@/lib/coupons/rules";
import { canDelete, canEdit } from "@/lib/coupons/manage";

export const dynamic = "force-dynamic";

// Rules are in lib/coupons/manage.ts: code, kind and value are locked once the coupon has been used; delete only when never used (else archive).
const schema = z.object({
  active: z.boolean().optional(),
  archived: z.boolean().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  endsAt: z.string().max(40).nullable().optional(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  planIds: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  code: z.string().trim().max(40).optional(),
  kind: z.enum(["PERCENT", "FLAT"]).optional(),
  value: z.number().int().min(1).max(100_000_000).optional(),
});

async function PATCH_handler(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.res;
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;
  const d = parsed.data;
  const endsAt = d.endsAt === undefined ? undefined : d.endsAt === null ? null : new Date(d.endsAt);
  if (endsAt && Number.isNaN(endsAt.getTime())) return NextResponse.json({ error: "Not a valid date." }, { status: 400 });
  const code = d.code === undefined ? undefined : normalizeCode(d.code);
  if (code !== undefined && !CODE_PATTERN.test(code)) return NextResponse.json({ error: "The code is 3 to 24 letters, digits, dash or underscore." }, { status: 400 });
  try {
    const out = await prisma.$transaction(async (tx) => {
      const cur = await tx.coupon.findFirst({ where: { id, ownerKey: CALVY_OWNER }, include: { _count: { select: { redemptions: true } } } });
      if (!cur) return { status: 404, error: "Coupon not found." } as const;
      const kind = d.kind ?? cur.kind;
      const value = d.value ?? cur.value;
      const verdict = canEdit({ code, kind: d.kind, value: d.value }, cur, cur._count.redemptions);
      if (!verdict.ok) return { status: verdict.status, error: verdict.error } as const;
      if (kind === "PERCENT" && value > 100) return { status: 400, error: "A percentage is 1 to 100." } as const;
      if (cur.target === "FEE" && kind === "FLAT" && value > 1000) return { status: 400, error: "A flat fee coupon is at most 1000 paise (Rs 10)." } as const;
      const archiving = d.archived === true;
      await tx.coupon.update({
        where: { id },
        data: {
          ...(d.name !== undefined && { name: d.name }),
          ...(endsAt !== undefined && { endsAt }),
          ...(d.maxRedemptions !== undefined && { maxRedemptions: d.maxRedemptions }),
          ...(d.planIds !== undefined && cur.target === "SUBSCRIPTION" && { planIds: d.planIds }),
          ...(code !== undefined && { code }), ...(d.kind !== undefined && { kind: d.kind }), ...(d.value !== undefined && { value: d.value }),
          ...(d.active !== undefined && { active: d.active }),
          ...(d.archived !== undefined && { archivedAt: archiving ? new Date() : null }),
          ...(archiving && { active: false }),
        },
      });
      const action = d.archived === true ? "coupon.archive" : d.archived === false ? "coupon.unarchive" : "coupon.update";
      await adminAudit(tx, gate.ctx.user, { action, detail: { id, code: cur.code, before: { name: cur.name, active: cur.active, endsAt: cur.endsAt, maxRedemptions: cur.maxRedemptions, planIds: cur.planIds, kind: cur.kind, value: cur.value }, change: { ...d } } });
      return { ok: true } as const;
    });
    if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return NextResponse.json({ error: "That code is already taken." }, { status: 409 });
    throw e;
  }
}

async function DELETE_handler(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.res;
  const out = await prisma.$transaction(async (tx) => {
    const cur = await tx.coupon.findFirst({ where: { id, ownerKey: CALVY_OWNER }, include: { _count: { select: { redemptions: true } } } });
    if (!cur) return { status: 404, error: "Coupon not found." } as const;
    const verdict = canDelete(cur._count.redemptions);
    if (!verdict.ok) return { status: verdict.status, error: verdict.error } as const;
    await tx.coupon.delete({ where: { id } });
    await adminAudit(tx, gate.ctx.user, { action: "coupon.delete", detail: { id, code: cur.code, name: cur.name, target: cur.target, kind: cur.kind, value: cur.value } });
    return { ok: true } as const;
  });
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true });
}

export const PATCH = safeRoute(PATCH_handler);
export const DELETE = safeRoute(DELETE_handler);
