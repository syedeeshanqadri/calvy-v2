import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { accessSession, appointmentWhere, clientWhere } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseQuery } from "@/lib/validation/common";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { parseSearch, type ClinicPatientRow } from "@/lib/clinicLists";

export const dynamic = "force-dynamic";

const query = z.object({ q: z.string().max(80).optional().catch(undefined) });

/** The Patients tab: the people this login may see (a doctor sees only their own patients), newest visit first, with a search by name, phone or email. */
async function GET_handler(req: NextRequest) {
  const s = await accessSession("customers.view");
  const businessId = s?.user?.businessId;
  if (!s || !businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = parseQuery(req.url, query);
  if (!q.ok) return q.res;
  const biz = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
  const tz = safeTimeZone(biz.timezone);
  const search = parseSearch(q.data.q ?? "");
  const rows = await prisma.client.findMany({
    where: {
      businessId, ...clientWhere(s.access),
      ...(search.text ? { OR: [{ name: { contains: search.text, mode: "insensitive" } }, { email: { contains: search.text, mode: "insensitive" } }, ...(search.digits ? [{ phone: { contains: search.digits } }] : [])] } : {}),
    },
    select: { id: true, name: true, phone: true, email: true, lastVisit: true, _count: { select: { appointments: { where: appointmentWhere(s.access) } } } },
    orderBy: [{ lastVisit: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 200,
  });
  const patients: ClinicPatientRow[] = rows.map((c) => ({ id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "", visits: c._count.appointments, lastVisit: c.lastVisit ? utcToZoned(c.lastVisit, tz).date : null }));
  return NextResponse.json({ patients, capped: rows.length === 200 });
}

export const GET = safeRoute(GET_handler);
