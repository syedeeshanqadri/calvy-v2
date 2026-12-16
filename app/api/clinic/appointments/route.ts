import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { accessSession, appointmentWhere } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseQuery, id } from "@/lib/validation/common";
import { bookingForLabel } from "@/lib/patients";
import { safeTimeZone, utcToZoned, zonedDayRange } from "@/lib/time";
import { RANGES, parseSearch, rangeDates, statusGroup, type ClinicAppointmentRow } from "@/lib/clinicLists";

export const dynamic = "force-dynamic";

const query = z.object({ range: z.enum(RANGES).catch("today"), doctor: id.optional().catch(undefined), q: z.string().max(80).optional().catch(undefined), status: z.string().max(20).optional().catch(undefined) });

/** The Appointments tab: visits in a date range, one doctor or all, with a search by name, phone or token. A doctor sees only their own (the scope wins over the filter). */
async function GET_handler(req: NextRequest) {
  const s = await accessSession(["appointments.view_all", "appointments.view_own"]);
  const businessId = s?.user?.businessId;
  if (!s || !businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = parseQuery(req.url, query);
  if (!q.ok) return q.res;
  const biz = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const tz = safeTimeZone(biz.timezone);
  const today = utcToZoned(new Date(), tz).date;
  const { from, to } = rangeDates(q.data.range, today);
  const search = parseSearch(q.data.q ?? "");

  const where: Record<string, unknown> = { businessId, status: { notIn: ["expired"] } };
  if (from || to) where.date = { ...(from ? { gte: zonedDayRange(from, tz).start } : {}), ...(to ? { lt: zonedDayRange(to, tz).start } : {}) };
  if (q.data.doctor) where.staffId = q.data.doctor;
  if (search.text) {
    where.OR = [
      { patientName: { contains: search.text, mode: "insensitive" } },
      { client: { name: { contains: search.text, mode: "insensitive" } } },
      ...(search.digits ? [{ client: { phone: { contains: search.digits } } }] : []),
      ...(search.token !== null ? [{ tokenNumber: search.token }] : []),
    ];
  }
  Object.assign(where, appointmentWhere(s.access));

  const rows = await prisma.appointment.findMany({
    where,
    select: {
      id: true, date: true, price: true, status: true, queueState: true, tokenNumber: true, isOnline: true, followUpOfId: true, patientName: true, patientAge: true, patientGender: true,
      client: { select: { id: true, name: true, phone: true } }, service: { select: { name: true } }, staff: { select: { name: true } }, payments: { where: { status: "PAID" }, select: { id: true }, take: 1 },
    },
    orderBy: [{ date: q.data.range === "past" || q.data.range === "all" ? "desc" : "asc" }, { tokenNumber: "asc" }],
    take: 300,
  });
  const out: ClinicAppointmentRow[] = rows.map((a) => {
    const z = utcToZoned(a.date, tz);
    return {
      id: a.id, token: a.tokenNumber, patient: bookingForLabel({ patientName: a.patientName, client: a.client }), phone: a.client.phone ?? "", age: a.patientAge, gender: a.patientGender,
      doctor: a.staff?.name ?? null, service: a.service.name, date: z.date, time: z.time, group: statusGroup({ status: a.status, queueState: a.queueState, date: z.date, today }),
      paid: a.payments.length > 0, fee: a.price, followUp: !!a.followUpOfId, online: a.isOnline, clientId: a.client.id,
    };
  }).filter((r) => !q.data.status || r.group === q.data.status);
  return NextResponse.json({ today, appointments: out, capped: rows.length === 300 });
}

export const GET = safeRoute(GET_handler);
