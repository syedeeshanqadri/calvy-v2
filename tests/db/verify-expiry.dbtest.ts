// Real-database test of the verification expiry (CI throwaway Postgres, all migrations applied): the queries, the day 7 soft delete and the
// day 37 hard delete with the manual-deletion table list. Audit logs stay, the lead is anonymised, the slug is freed, other businesses untouched.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { createBusinessForUser } from "@/lib/createBusiness";
import { runVerifyExpiry } from "@/lib/verifyExpiry";
import { verifyByFrom } from "@/lib/verifyDeadline";

const D = 86_400_000;
const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const T0 = new Date();
const at = (ms: number) => new Date(T0.getTime() + ms);

async function makeOwner(label: string, verified: boolean) {
  const email = `delivered+expiry-${label}-${tag}@resend.dev`;
  const user = await prisma.user.create({ data: { name: `Owner ${label}`, email, emailVerified: verified ? T0 : null, verifyBy: verified ? null : verifyByFrom(T0) } });
  const business = await createBusinessForUser({ ownerId: user.id, ownerName: user.name, ownerEmail: email, businessName: `Expiry ${label} ${tag}`, currency: "INR", welcome: false });
  await prisma.business.update({ where: { id: business.id }, data: { onboardingCompletedAt: T0 } });
  const service = await prisma.service.create({ data: { businessId: business.id, name: "Cut", duration: 30, price: 500 } });
  const client = await prisma.client.create({ data: { businessId: business.id, name: "Riya" } });
  await prisma.appointment.create({ data: { businessId: business.id, clientId: client.id, serviceId: service.id, duration: 30, price: 500, date: at(D), endAt: at(D + 30 * 60_000) } });
  await prisma.lead.create({ data: { userId: user.id, name: user.name, email, phone: "+919800000000", source: "signup", status: "converted", planOutcome: "converted_free", notes: `Called ${email}` } });
  await prisma.auditLog.create({ data: { businessId: business.id, actorId: user.id, action: "test.row" } });
  await prisma.adminAuditLog.create({ data: { adminId: "a1", adminEmail: "admin@calvy.test", action: "test.row", businessId: business.id } });
  await prisma.emailLog.create({ data: { businessId: business.id, to: email, subject: "x", type: "test", status: "sent" } });
  return { user, business };
}

let gone: Awaited<ReturnType<typeof makeOwner>>, kept: Awaited<ReturnType<typeof makeOwner>>;
// Two staff logins of the business that expires: one works only there, one also owns a business of their own.
let staffOnly: { id: string; email: string }, staffOwner: Awaited<ReturnType<typeof makeOwner>>;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://calvy.io");
  vi.stubEnv("VERCEL", "");
  gone = await makeOwner("gone", false);
  kept = await makeOwner("kept", true);
  staffOwner = await makeOwner("staffowner", true);
  staffOnly = await prisma.user.create({ data: { name: "Staff only", email: `delivered+expiry-staff-${tag}@resend.dev`, emailVerified: T0 } });
  await prisma.teamMember.create({ data: { businessId: gone.business.id, email: staffOnly.email, name: "Staff only", roleName: "Receptionist", userId: staffOnly.id } });
  await prisma.teamMember.create({ data: { businessId: gone.business.id, email: `delivered+expiry-staff2-${tag}@resend.dev`, name: "Staff owner", roleName: "Doctor", userId: staffOwner.user.id } });
});
afterAll(async () => { vi.unstubAllEnvs(); await prisma.$disconnect(); });

describe("verification expiry against Postgres", () => {
  it("day 7: soft delete. The user is disabled, the business hidden with its slug kept; the verified owner is untouched", async () => {
    const r = await runVerifyExpiry(prisma, at(7 * D + 60_000));
    expect(r).toMatchObject({ refused: [] });
    const u = await prisma.user.findUnique({ where: { id: gone.user.id }, select: { disabledAt: true } });
    const b = await prisma.business.findUnique({ where: { id: gone.business.id }, select: { deletedAt: true, deletedReason: true, slug: true } });
    expect(u?.disabledAt).not.toBeNull();
    expect(b).toMatchObject({ deletedReason: "not_verified", slug: gone.business.slug });
    expect(b?.deletedAt).not.toBeNull();
    const outbox = await prisma.notificationOutbox.findMany({ where: { recipient: gone.user.email }, select: { template: true } });
    expect(outbox.map((o) => o.template)).toContain("account_deleted");
    expect((await prisma.business.findUnique({ where: { id: kept.business.id }, select: { deletedAt: true } }))?.deletedAt).toBeNull();

    // Staff memberships of the deleted business are suspended; their logins themselves are untouched.
    const members = await prisma.teamMember.findMany({ where: { businessId: gone.business.id }, select: { suspendedAt: true } });
    expect(members).toHaveLength(2);
    expect(members.every((m) => m.suspendedAt !== null)).toBe(true);
    expect((await prisma.user.findUnique({ where: { id: staffOnly.id }, select: { disabledAt: true } }))?.disabledAt).toBeNull();
  });

  it("day 37: hard delete. Everything of the account is gone, audit logs stay, the lead is anonymised, the slug is free", async () => {
    const r = await runVerifyExpiry(prisma, at(37 * D + 2 * 60_000));
    expect(r).toMatchObject({ refused: [] });
    expect(await prisma.user.findUnique({ where: { id: gone.user.id } })).toBeNull();
    expect(await prisma.business.findUnique({ where: { id: gone.business.id } })).toBeNull();
    expect(await prisma.appointment.count({ where: { businessId: gone.business.id } })).toBe(0);
    expect(await prisma.client.count({ where: { businessId: gone.business.id } })).toBe(0);
    expect(await prisma.service.count({ where: { businessId: gone.business.id } })).toBe(0);
    expect(await prisma.notificationOutbox.count({ where: { recipient: { equals: gone.user.email, mode: "insensitive" } } })).toBe(0);
    expect(await prisma.emailLog.count({ where: { to: { equals: gone.user.email, mode: "insensitive" } } })).toBe(0);

    expect(await prisma.auditLog.count({ where: { businessId: gone.business.id } })).toBeGreaterThanOrEqual(2); // test row + account.deleted_unverified
    expect(await prisma.adminAuditLog.count({ where: { businessId: gone.business.id } })).toBe(1);

    const lead = await prisma.lead.findFirst({ where: { email: { startsWith: "deleted+" }, notes: { contains: "email not verified" }, createdAt: { gte: T0 } }, orderBy: { createdAt: "desc" } });
    expect(lead).toMatchObject({ userId: null, name: "Deleted account", phone: null, source: "signup", status: "converted", planOutcome: "converted_free" });
    expect(JSON.stringify(lead)).not.toContain(gone.user.email);

    const newcomer = await prisma.user.create({ data: { name: "New", email: `delivered+expiry-new-${tag}@resend.dev`, emailVerified: T0 } });
    const again = await prisma.business.create({ data: { name: "Reuse", slug: gone.business.slug, ownerId: newcomer.id } });
    expect(again.slug).toBe(gone.business.slug);

    // Memberships removed; the staff login with no business of its own is deleted, the one who owns a business keeps it.
    expect(await prisma.teamMember.count({ where: { businessId: gone.business.id } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: staffOnly.id } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: staffOwner.user.id } })).not.toBeNull();
    expect(await prisma.business.findUnique({ where: { id: staffOwner.business.id } })).not.toBeNull();

    expect(await prisma.business.findUnique({ where: { id: kept.business.id } })).not.toBeNull();
    expect(await prisma.appointment.count({ where: { businessId: kept.business.id } })).toBe(1);
  });
});
