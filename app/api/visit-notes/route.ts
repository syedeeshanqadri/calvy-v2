import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseBody, parseQuery, id } from "@/lib/validation/common";
import { queueScopeOf, roleOf } from "@/lib/queueScope";
import { noteAccess, cleanNote } from "@/lib/visitNotes";
import { loadNote, saveNote } from "@/lib/visitNotesDb";

export const dynamic = "force-dynamic";

const NEED = ["queue.control", "customers.view", "appointments.view_own", "appointments.view_all"] as const;

async function who() {
  const s = await accessSession([...NEED]);
  const businessId = s?.user?.businessId;
  if (!s || !businessId) return null;
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { doctorNotesForReception: true } });
  const role = roleOf(s.access);
  return { s, businessId, role, scope: queueScopeOf(s.access), access: noteAccess(role, !!b?.doctorNotesForReception) };
}

// One visit's note. 404 when the visit is not in this person's scope; 403 for reception while the owner keeps notes private.
async function GET_handler(req: NextRequest) {
  const c = await who();
  if (!c) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = parseQuery(req.url, z.object({ appointmentId: id }));
  if (!q.ok) return q.res;
  if (!c.access.read) return NextResponse.json({ error: "Doctor notes are private to the doctor and the owner.", access: c.access }, { status: 403 });
  const note = await loadNote(c.businessId, q.data.appointmentId, c.scope);
  if (note === undefined) return NextResponse.json({ error: "Visit not found." }, { status: 404 });
  return NextResponse.json({ note, access: c.access });
}

async function PUT_handler(req: NextRequest) {
  const c = await who();
  if (!c) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = await parseBody(req, z.object({ appointmentId: id, body: z.string().max(20_000) }));
  if (!parsed.ok) return parsed.res;
  if (!c.access.write) return NextResponse.json({ error: "Only the doctor and the owner can write notes.", access: c.access }, { status: 403 });
  const clean = cleanNote(parsed.data.body);
  if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
  if (!(await saveNote(c.businessId, parsed.data.appointmentId, c.scope, c.s.access.userId, clean.body))) return NextResponse.json({ error: "Visit not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export const GET = safeRoute(GET_handler);
export const PUT = safeRoute(PUT_handler);
