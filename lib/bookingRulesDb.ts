// "Returning customers only": who has a past completed visit that unlocks which service.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { tryNormalizeEmail } from "@/lib/email-normalize";

type Db = Prisma.TransactionClient | typeof prisma;

export interface RuledService { id: string; name: string; returningOnly: boolean; qualifyingServiceIds: string[] }

/** Only this business's own services can be named as qualifying. */
export async function ownServiceIds(businessId: string, ids: string[] | undefined): Promise<string[]> {
  if (!ids?.length) return [];
  const own = await prisma.service.findMany({ where: { businessId, id: { in: ids } }, select: { id: true } });
  return own.map((s) => s.id);
}

/**
 * The returning-only services this email may book: it needs a COMPLETED visit at this business under that address (bookings made for family
 * count, and so do walk-ins recorded with it), of a qualifying service when the business named some. The caller must have proved the address.
 */
export async function unlockedServiceIds(db: Db, businessId: string, email: string, services: RuledService[]): Promise<string[]> {
  const gated = services.filter((s) => s.returningOnly);
  const address = tryNormalizeEmail(email);
  if (!gated.length || !address) return [];
  const visits = await db.appointment.findMany({
    where: { businessId, status: "completed", client: { email: { equals: address, mode: "insensitive" } } },
    select: { serviceId: true, notes: true },
  });
  if (!visits.length) return [];
  const done = new Set(visits.map((v) => v.serviceId));
  // Extra services of a multi-service visit are kept by name in the notes ("__services__:A|B").
  const extraNames = new Set(visits.flatMap((v) => v.notes?.match(/^__services__:(.*)$/m)?.[1].split("|") ?? []));
  for (const s of services) if (extraNames.has(s.name)) done.add(s.id);
  return gated.filter((s) => !s.qualifyingServiceIds.length || s.qualifyingServiceIds.some((id) => done.has(id))).map((s) => s.id);
}
