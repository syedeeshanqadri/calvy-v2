import { prisma } from "@/lib/prisma";
import type { QueueScope } from "@/lib/queueScope";

const scopeWhere = (scope: QueueScope) => (scope.kind === "all" ? {} : scope.kind === "staff" ? { staffId: scope.staffId } : { staffId: "__none__" });

/** The note on one visit, only when the appointment is in this business and inside the viewer's scope. `undefined` = no such visit. */
export async function loadNote(businessId: string, appointmentId: string, scope: QueueScope): Promise<{ body: string; updatedAt: string } | null | undefined> {
  const a = await prisma.appointment.findFirst({ where: { id: appointmentId, businessId, ...scopeWhere(scope) }, select: { id: true, visitNote: { select: { body: true, updatedAt: true } } } });
  if (!a) return undefined;
  return a.visitNote ? { body: a.visitNote.body, updatedAt: a.visitNote.updatedAt.toISOString() } : null;
}

/** Save (or, with an empty body, delete) the note. False when the visit is not this person's. */
export async function saveNote(businessId: string, appointmentId: string, scope: QueueScope, userId: string, body: string): Promise<boolean> {
  const a = await prisma.appointment.findFirst({ where: { id: appointmentId, businessId, ...scopeWhere(scope) }, select: { id: true, staffId: true } });
  if (!a) return false;
  if (!body) { await prisma.visitNote.deleteMany({ where: { appointmentId: a.id, businessId } }); return true; }
  await prisma.visitNote.upsert({
    where: { appointmentId: a.id },
    create: { businessId, appointmentId: a.id, staffId: a.staffId, body, authorUserId: userId },
    update: { body, authorUserId: userId },
  });
  return true;
}

/** Notes for a set of visits (the patient history): only visits in scope. */
export async function notesForVisits(businessId: string, appointmentIds: string[]): Promise<Record<string, string>> {
  if (!appointmentIds.length) return {};
  const rows = await prisma.visitNote.findMany({ where: { businessId, appointmentId: { in: appointmentIds } }, select: { appointmentId: true, body: true } });
  return Object.fromEntries(rows.map((r) => [r.appointmentId, r.body]));
}
