// Admin → Businesses shows the REAL public state (publicSiteState), and its status filter selects exactly those rows.
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { adminSiteStatus, siteStateWhere, SITE_STATE_FILTERS, type AdminSiteInput } from "@/lib/admin/siteStatus";
import { publicSiteState, type PublicSiteState } from "@/lib/publicSite";
import { businessFilterSchema, buildBusinessWhere } from "@/lib/admin/businesses";
import { restorableUntil, RESTORE_DAYS } from "@/lib/verifyDeadline";

const T = new Date("2026-12-07T10:00:00Z");
const STATES: PublicSiteState[] = ["live", "unverified", "unpublished", "suspended", "deleted"];

// A tiny evaluator for the shapes siteStateWhere produces: field null, field { not: null }, owner: { ... }.
type Row = { deletedAt: Date | null; suspendedAt: Date | null; onboardingCompletedAt: Date | null; owner: { emailVerified: Date | null } };
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (cond === null) return v === null;
    if (typeof cond === "object" && cond && "not" in cond) return (cond as { not: unknown }).not === null ? v !== null : v !== (cond as { not: unknown }).not;
    if (typeof cond === "object" && cond) return matches(v as Record<string, unknown>, cond as Record<string, unknown>);
    return v === cond;
  });
}

const combos: Row[] = [];
for (const del of [null, T]) for (const sus of [null, T]) for (const done of [null, T]) for (const ver of [null, T])
  combos.push({ deletedAt: del, suspendedAt: sus, onboardingCompletedAt: done, owner: { emailVerified: ver } });

describe("siteStateWhere matches publicSiteState exactly", () => {
  it.each(combos.map((r, i) => [i, r] as const))("combination %i: exactly one state matches, and it is publicSiteState()", (_i, row) => {
    const hits = STATES.filter((s) => matches(row, siteStateWhere(s) as Record<string, unknown>));
    expect(hits).toEqual([publicSiteState(row)]);
  });

  it("the list filter accepts every site state and uses the same WHERE", () => {
    for (const [s] of SITE_STATE_FILTERS) {
      const f = businessFilterSchema.parse({ status: s });
      expect(buildBusinessWhere(f, T)).toEqual({ AND: [siteStateWhere(s)] });
    }
    expect(SITE_STATE_FILTERS.map(([s]) => s).sort()).toEqual([...STATES].sort());
    expect(businessFilterSchema.safeParse({ status: "bogus" }).success).toBe(false);
  });
});

describe("adminSiteStatus labels", () => {
  const base: AdminSiteInput = { onboardingCompletedAt: T, suspendedAt: null, deletedAt: null, owner: { emailVerified: T, verifyBy: null } };

  it("live only when finished, verified, not suspended, not deleted", () => {
    expect(adminSiteStatus(base)).toEqual({ state: "live", label: "Live", tone: "green" });
  });

  it("a finished site whose owner is unverified is NOT live: Pending verification with the deadline", () => {
    const s = adminSiteStatus({ ...base, owner: { emailVerified: null, verifyBy: new Date("2026-12-14T10:00:00Z") } });
    expect(s.state).toBe("unverified");
    expect(s.label).toBe("Pending verification (expires 2026-12-14)");
    expect(adminSiteStatus({ ...base, owner: { emailVerified: null, verifyBy: null } }).label).toBe("Pending verification");
  });

  it("unfinished setup, suspended", () => {
    expect(adminSiteStatus({ ...base, onboardingCompletedAt: null }).label).toBe("Unfinished setup");
    expect(adminSiteStatus({ ...base, suspendedAt: T }).label).toBe("Suspended");
  });

  it("deleted shows the last restorable day (deletedAt + 30 days)", () => {
    expect(RESTORE_DAYS).toBe(30);
    expect(restorableUntil(T).toISOString()).toBe("2027-01-06T10:00:00.000Z");
    expect(adminSiteStatus({ ...base, deletedAt: T }).label).toBe("Deleted (restorable until 2027-01-06)");
  });
});
