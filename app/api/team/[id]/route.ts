import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { accessSession } from "@/lib/access";
import { checkLimit, denialResponse } from "@/lib/limits";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS, sanitizePermissions } from "@/lib/permissions";
import { removeUserDevices } from "@/lib/pushQueue";
import { id, parseBody, text } from "@/lib/validation/common";
import { audit } from "@/lib/audit";
import { isManagerLike, ownerEmailVerified, unverifiedResponse } from "@/lib/verification";
import { removeMember, serializeMember } from "@/lib/teamDb";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: text(80).min(1).optional(),
  roleName: text(40).min(1).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  staffId: id.nullish(),
  kind: z.enum(["OTHER", "DOCTOR", "RECEPTION"]).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

// Owner only. A member can never reach this: accessSession("owner") refuses them with 403.
async function PATCH_handler(req: NextRequest, { params }: Ctx) {
  const s = await accessSession("owner");
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id: memberId } = await params;
  const businessId = s.user.businessId;

  const parsed = await parseBody(req, patchSchema);
  if (!parsed.ok) return parsed.res;
  const b = parsed.data;

  const existing = await prisma.teamMember.findFirst({ where: { id: memberId, businessId } });
  if (!existing) return NextResponse.json({ error: "Team member not found." }, { status: 404 });
  if (b.staffId && !(await prisma.staff.findFirst({ where: { id: b.staffId, businessId }, select: { id: true } }))) {
    return NextResponse.json({ error: "That staff record was not found." }, { status: 404 });
  }

  const nextKind = b.kind ?? existing.kind;
  const nextStaff = b.staffId !== undefined ? b.staffId : existing.staffId;
  if (nextKind === "DOCTOR" && !nextStaff) return NextResponse.json({ error: "Choose which doctor this login is for." }, { status: 400 });
  if (b.kind && b.kind !== existing.kind && b.kind !== "OTHER") {
    const denied = await checkLimit(businessId, b.kind === "DOCTOR" ? "doctorLogin" : "receptionLogin", { owner: true });
    if (denied) return denialResponse(denied);
  }

  const nextPerms = b.permissions ? sanitizePermissions(b.permissions) : undefined;
  // Widening a member to manager level needs a verified owner.
  if ((nextPerms || b.roleName !== undefined) && isManagerLike(nextPerms ?? existing.permissions, b.roleName ?? existing.roleName) && !isManagerLike(existing.permissions, existing.roleName) && !(await ownerEmailVerified(s.user.id))) return unverifiedResponse("team");
  const updated = await prisma.teamMember.update({
    where: { id: existing.id },
    data: {
      ...(b.name !== undefined && { name: b.name }),
      ...(b.roleName !== undefined && { roleName: b.roleName }),
      ...(nextPerms && { permissions: nextPerms }),
      ...(b.staffId !== undefined && { staffId: b.staffId }),
      ...(b.kind !== undefined && { kind: b.kind }),
    },
  });
  // Taking a permission away (or moving them to another staff record) ends their phone alerts at once: they turn them on again
  // and only get what they may now see. (The send-time check refuses them anyway; this also clears shared devices.)
  const revoked = !!nextPerms && existing.permissions.some((p) => !nextPerms.includes(p as never));
  const staffChanged = (b.staffId !== undefined && b.staffId !== existing.staffId) || (b.kind !== undefined && b.kind !== existing.kind);
  if (existing.userId && (revoked || staffChanged)) await removeUserDevices(existing.userId);
  if (nextPerms) {
    await audit({ businessId, actorId: s.user.id, action: "team.permissions_changed", target: existing.email, detail: { from: existing.permissions, to: nextPerms } });
  }
  return NextResponse.json({ member: serializeMember(updated) });
}

async function DELETE_handler(_req: NextRequest, { params }: Ctx) {
  const s = await accessSession("owner");
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id: memberId } = await params;
  const removed = await removeMember(memberId, s.user.businessId);
  if (!removed) return NextResponse.json({ error: "Team member not found." }, { status: 404 });
  await audit({ businessId: s.user.businessId, actorId: s.user.id, action: "team.member_removed", target: removed.email });
  return NextResponse.json({ ok: true });
}

export const PATCH = safeRoute(PATCH_handler);
export const DELETE = safeRoute(DELETE_handler);
