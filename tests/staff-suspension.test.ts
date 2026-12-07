// Staff of a business soft-deleted for not verifying in time (lib/verifyExpiry.ts): no access to that business, a clear
// "This business was deleted" screen (never the sign-up wizard), their own business still works, and Restore gives access back.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";

const db = vi.hoisted(() => ({ teamMember: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => session.current) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
class Redirect extends Error { constructor(public to: string) { super("redirect:" + to); } }
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Redirect(to); }, notFound: () => { throw new Error("notFound"); } }));

import { hasSuspendedMembership, pageAccess, resolveAccess } from "@/lib/access";

const member = (suspendedAt: Date | null) => ({ id: "m1", businessId: "b-deleted", userId: "s1", permissions: ["appointments.view"], staffId: null, roleName: "Receptionist", suspendedAt });
const staffSession = (businessId?: string) => ({ user: { id: "s1", businessId } });

beforeEach(() => { vi.clearAllMocks(); session.current = null; });

describe("a suspended membership", () => {
  it("gives no access to the deleted business", async () => {
    db.teamMember.findUnique.mockResolvedValue(member(new Date()));
    expect(await resolveAccess(staffSession() as never)).toBeNull();
    expect(await hasSuspendedMembership("s1")).toBe(true);
  });
  it("dashboard pages send the staff member to /business-deleted (not to sign-in, not to the wizard)", async () => {
    db.teamMember.findUnique.mockResolvedValue(member(new Date()));
    session.current = staffSession();
    await expect(pageAccess()).rejects.toMatchObject({ to: "/business-deleted" });
    expect(readFileSync("app/dashboard/layout.tsx", "utf8")).toMatch(/hasSuspendedMembership\(session\.user\.id\)\) redirect\("\/business-deleted"\)/);
  });
  it("a staff member who also owns a business keeps working in their own business", async () => {
    db.teamMember.findUnique.mockResolvedValue(member(new Date()));
    session.current = staffSession("b-own");
    const a = await pageAccess();
    expect(a.access).toMatchObject({ businessId: "b-own", isOwner: true });
  });
  it("after Restore (suspendedAt cleared) access is back, with the same role", async () => {
    db.teamMember.findUnique.mockResolvedValue(member(null));
    expect(await resolveAccess(staffSession() as never)).toMatchObject({ businessId: "b-deleted", isOwner: false, roleName: "Receptionist" });
    expect(await hasSuspendedMembership("s1")).toBe(false);
  });
  it('the "This business was deleted" page exists, and its address can never be a business slug', async () => {
    const page = readFileSync("app/business-deleted/page.tsx", "utf8");
    expect(page).toContain("This business was deleted");
    expect(page).toContain("hasSuspendedMembership");
    const { isReservedSlug } = await import("@/lib/slugs");
    expect(isReservedSlug("business-deleted")).toBe(true);
  });
});
