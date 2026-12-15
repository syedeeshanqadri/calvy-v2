import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseBody } from "@/lib/validation/common";
import { clinicSettingsSchema } from "@/lib/clinicSettings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const SELECT = { name: true, address: true, phone: true, mapsUrl: true, logoUrl: true, queueControl: true, doctorNotesForReception: true, maxAdvanceDays: true } as const;

async function GET_handler() {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await prisma.business.findUniqueOrThrow({ where: { id: s.user.businessId }, select: SELECT });
  const closes = await prisma.tokenSession.findFirst({ where: { businessId: s.user.businessId, isActive: true }, select: { bookingClosesMin: true } });
  return NextResponse.json({ ...b, bookingClosesMin: closes?.bookingClosesMin ?? null });
}

async function PATCH_handler(req: NextRequest) {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const businessId = s.user.businessId;
  const parsed = await parseBody(req, clinicSettingsSchema);
  if (!parsed.ok) return parsed.res;
  const { bookingClosesMin, mapsUrl, logoUrl, ...rest } = parsed.data;
  await prisma.$transaction(async (tx) => {
    await tx.business.update({ where: { id: businessId }, data: { ...rest, ...(mapsUrl !== undefined ? { mapsUrl: mapsUrl || null } : {}), ...(logoUrl !== undefined ? { logoUrl: logoUrl || null } : {}) } });
    if (bookingClosesMin !== undefined) await tx.tokenSession.updateMany({ where: { businessId }, data: { bookingClosesMin } });
  });
  await audit({ businessId, actorId: s.user.id ?? "owner", action: "settings.clinic_updated", detail: { fields: Object.keys(parsed.data) } });
  const b = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: SELECT });
  return NextResponse.json(b);
}

export const GET = safeRoute(GET_handler);
export const PATCH = safeRoute(PATCH_handler);
