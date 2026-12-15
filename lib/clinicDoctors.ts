import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { doctorInputSchema, type DoctorInput } from "@/lib/clinicDoctorSchema";

export { doctorInputSchema, type DoctorInput };
import { groupWeek, planSessionWrites, weekFromSessions, type Week } from "@/lib/clinicSchedule";

export interface DoctorView {
  id: string; name: string; specialty: string; photoUrl: string; fee: number; serviceId: string | null;
  minutesPerToken: number; maxTokens: number | null; bookingClosesMin: number | null; week: Week; hasLogin: boolean;
}

const svcName = (name: string) => `Consultation - ${name}`;

export async function loadDoctors(businessId: string): Promise<DoctorView[]> {
  const staff = await prisma.staff.findMany({
    where: { businessId, isActive: true }, orderBy: { createdAt: "asc" },
    include: { tokenSessions: { where: { isActive: true }, orderBy: { startMin: "asc" } }, services: { include: { service: true } } },
  });
  const logins = await prisma.teamMember.findMany({ where: { businessId, kind: "DOCTOR", staffId: { not: null } }, select: { staffId: true } });
  const withLogin = new Set(logins.map((l) => l.staffId));
  return staff.map((s) => {
    const svc = s.services.map((x) => x.service).filter((x) => x.isActive).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null;
    const first = s.tokenSessions[0];
    return {
      id: s.id, name: s.name, specialty: s.specialisation || s.role, photoUrl: s.photoUrl ?? "", fee: svc?.price ?? 0, serviceId: svc?.id ?? null,
      minutesPerToken: first?.minutesPerToken ?? svc?.duration ?? 10, maxTokens: first?.maxTokens ?? null, bookingClosesMin: first?.bookingClosesMin ?? null,
      week: weekFromSessions(s.tokenSessions), hasLogin: withLogin.has(s.id),
    };
  });
}

/** Write the doctor's sessions from the week: rows are reused or switched off, never deleted (they may hold appointments). */
async function writeSessions(tx: Prisma.TransactionClient, businessId: string, staffId: string, input: DoctorInput) {
  const existing = await tx.tokenSession.findMany({ where: { businessId, staffId }, orderBy: [{ isActive: "desc" }, { startMin: "asc" }], select: { id: true } });
  const plan = planSessionWrites(existing.map((e) => e.id), groupWeek(input.week));
  const fields = (g: { weekdays: number[]; startMin: number; endMin: number }, i: number) => ({
    name: i === 0 ? "Clinic hours" : `Clinic hours ${i + 1}`, weekdays: g.weekdays, startMin: g.startMin, endMin: g.endMin,
    minutesPerToken: input.minutesPerToken, maxTokens: input.maxTokens, bookingClosesMin: input.bookingClosesMin, isActive: true,
  });
  for (const [i, u] of plan.update.entries()) await tx.tokenSession.update({ where: { id: u.id }, data: fields(u.group, i) });
  for (const [i, g] of plan.create.entries()) await tx.tokenSession.create({ data: { ...fields(g, plan.update.length + i), businessId, staffId } });
  if (plan.deactivate.length) await tx.tokenSession.updateMany({ where: { id: { in: plan.deactivate } }, data: { isActive: false } });
}

export async function createDoctor(businessId: string, input: DoctorInput): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const staff = await tx.staff.create({ data: { businessId, name: input.name, role: "Doctor", specialisation: input.specialty, email: "", photoUrl: input.photoUrl || null, color: "#0d9488", isActive: true } });
    const svc = await tx.service.create({ data: { businessId, name: svcName(input.name), description: "", duration: input.minutesPerToken, price: input.fee, category: "General", color: "#0d9488", isActive: true } });
    await tx.staffService.create({ data: { staffId: staff.id, serviceId: svc.id } });
    await writeSessions(tx, businessId, staff.id, input);
    return staff.id;
  });
}

/** Returns false when the doctor is not in this business. */
export async function updateDoctor(businessId: string, id: string, input: DoctorInput): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const cur = await tx.staff.findFirst({ where: { id, businessId }, include: { services: { include: { service: true } } } });
    if (!cur) return false;
    await tx.staff.update({ where: { id }, data: { name: input.name, specialisation: input.specialty, ...(input.photoUrl !== undefined ? { photoUrl: input.photoUrl || null } : {}) } });
    const svc = cur.services.map((x) => x.service).filter((x) => x.isActive).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    if (svc) {
      const renamed = svc.name === svcName(cur.name) ? { name: svcName(input.name) } : {};
      await tx.service.update({ where: { id: svc.id }, data: { price: input.fee, duration: input.minutesPerToken, ...renamed } });
    } else {
      const made = await tx.service.create({ data: { businessId, name: svcName(input.name), description: "", duration: input.minutesPerToken, price: input.fee, category: "General", color: "#0d9488", isActive: true } });
      await tx.staffService.create({ data: { staffId: id, serviceId: made.id } });
    }
    await writeSessions(tx, businessId, id, input);
    return true;
  });
}

/** Switch a doctor off. Refused while they still have upcoming bookings. */
export async function deactivateDoctor(businessId: string, id: string): Promise<"ok" | "missing" | "upcoming"> {
  const s = await prisma.staff.findFirst({ where: { id, businessId }, select: { id: true } });
  if (!s) return "missing";
  const upcoming = await prisma.appointment.count({ where: { businessId, staffId: id, status: { in: ["pending", "confirmed", "pending_payment"] }, endAt: { gt: new Date() } } });
  if (upcoming > 0) return "upcoming";
  await prisma.$transaction([
    prisma.staff.update({ where: { id }, data: { isActive: false } }),
    prisma.tokenSession.updateMany({ where: { businessId, staffId: id }, data: { isActive: false } }),
  ]);
  return "ok";
}
