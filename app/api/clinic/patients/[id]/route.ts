import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession, appointmentWhere, clientWhere } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { roleOf } from "@/lib/queueScope";
import { noteAccess } from "@/lib/visitNotes";
import { notesForVisits } from "@/lib/visitNotesDb";
import { statusGroup } from "@/lib/clinicLists";

export const dynamic = "force-dynamic";

/** One patient: contact details and every visit this login may see, each with the doctor's note when notes are visible to this role. */
async function GET_handler(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const s = await accessSession("customers.view");
  const businessId = s?.user?.businessId;
  if (!s || !businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await props.params;
  const biz = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true, doctorNotesForReception: true } });
  const tz = safeTimeZone(biz.timezone);
  const today = utcToZoned(new Date(), tz).date;
  const c = await prisma.client.findFirst({
    where: { id, businessId, ...clientWhere(s.access) },
    select: {
      id: true, name: true, phone: true, email: true,
      appointments: {
        where: appointmentWhere(s.access), orderBy: { date: "desc" }, take: 100,
        select: { id: true, date: true, status: true, queueState: true, tokenNumber: true, patientName: true, patientAge: true, patientGender: true, price: true, staff: { select: { name: true } }, service: { select: { name: true } } },
      },
    },
  });
  if (!c) return NextResponse.json({ error: "Patient not found." }, { status: 404 });
  const access = noteAccess(roleOf(s.access), biz.doctorNotesForReception);
  const notes = access.read ? await notesForVisits(businessId, c.appointments.map((a) => a.id)) : {};
  return NextResponse.json({
    patient: { id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "" },
    notes: { canRead: access.read },
    visits: c.appointments.map((a) => {
      const z = utcToZoned(a.date, tz);
      return { id: a.id, date: z.date, time: z.time, token: a.tokenNumber, doctor: a.staff?.name ?? null, service: a.service.name, group: statusGroup({ status: a.status, queueState: a.queueState, date: z.date, today }), fee: a.price, forName: a.patientName, age: a.patientAge, gender: a.patientGender, note: notes[a.id] ?? null };
    }),
  });
}

export const GET = safeRoute(GET_handler);
