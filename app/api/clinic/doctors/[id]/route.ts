import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { parseBody } from "@/lib/validation/common";
import { deactivateDoctor, doctorInputSchema, updateDoctor } from "@/lib/clinicDoctors";

export const dynamic = "force-dynamic";

async function PUT_handler(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const parsed = await parseBody(req, doctorInputSchema);
  if (!parsed.ok) return parsed.res;
  if (!(await updateDoctor(s.user.businessId, id, parsed.data))) return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

async function DELETE_handler(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const r = await deactivateDoctor(s.user.businessId, id);
  if (r === "missing") return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
  if (r === "upcoming") return NextResponse.json({ error: "This doctor still has upcoming bookings. Cancel or finish them first." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

export const PUT = safeRoute(PUT_handler);
export const DELETE = safeRoute(DELETE_handler);
