import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { allowsMultiService, multiServiceDefault, selectionProblem, toggleSelection } from "@/lib/bookingRules";
import { unlockedServiceIds } from "@/lib/bookingRulesDb";
import { consumeCustomerCode, hashCode } from "@/lib/emailCode";
import { publicOffers } from "@/lib/offers/service";

describe("services per booking", () => {
  it("defaults by business type; the business's own choice wins", () => {
    for (const p of ["CLINIC", "LAWYER", "CONSULTANT"]) expect(multiServiceDefault(p), p).toBe(false);
    for (const p of ["SALON_SPA", "FITNESS", "OTHER"]) expect(multiServiceDefault(p), p).toBe(true);
    expect(allowsMultiService({ packId: "CLINIC", allowMultiService: null })).toBe(false);
    expect(allowsMultiService({ packId: "CLINIC", allowMultiService: true })).toBe(true);
    expect(allowsMultiService({ packId: "SALON_SPA", allowMultiService: false })).toBe(false);
  });
  it("refuses two services where one is the rule, and company for a service booked on its own", () => {
    const a = { name: "A" }, b = { name: "B" }, c = { name: "C", exclusive: true };
    expect(selectionProblem([a], false)).toBeNull();
    expect(selectionProblem([c], true)).toBeNull();
    expect(selectionProblem([a, b], true)).toBeNull();
    expect(selectionProblem([a, b], false)?.code).toBe("ONE_SERVICE");
    expect(selectionProblem([a, c], true)?.code).toBe("NOT_COMBINABLE");
  });
  it("tapping follows the same rules", () => {
    const s = [{ id: "a" }, { id: "b" }, { id: "c", exclusive: true }];
    expect(toggleSelection(["a"], "b", s, false)).toEqual(["b"]);
    expect(toggleSelection(["a"], "a", s, false)).toEqual(["a"]);
    expect(toggleSelection(["a"], "b", s, true)).toEqual(["a", "b"]);
    expect(toggleSelection(["a", "b"], "c", s, true)).toEqual(["c"]);
    expect(toggleSelection(["c"], "a", s, true)).toEqual(["a"]);
    expect(toggleSelection(["a", "b"], "a", s, true)).toEqual(["b"]);
  });
});

describe("returning customers only", () => {
  const services = [
    { id: "visit", name: "Visit", returningOnly: false, qualifyingServiceIds: [] },
    { id: "scan", name: "Scan", returningOnly: false, qualifyingServiceIds: [] },
    { id: "follow", name: "Follow-up", returningOnly: true, qualifyingServiceIds: [] },
    { id: "review", name: "Scan review", returningOnly: true, qualifyingServiceIds: ["scan"] },
  ];
  const db = (visits: { serviceId: string; notes: string | null }[]) => {
    const findMany = vi.fn(async () => visits);
    return { appointment: { findMany } };
  };
  it("asks only for COMPLETED visits at this business under the verified email", async () => {
    const d = db([]);
    expect(await unlockedServiceIds(d as never, "b1", " Rita@Example.org ", services)).toEqual([]);
    expect(d.appointment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { businessId: "b1", status: "completed", client: { email: { equals: "rita@example.org", mode: "insensitive" } } } }));
  });
  it("any past visit unlocks by default; named qualifying services are respected, including a visit's extra services", async () => {
    expect(await unlockedServiceIds(db([{ serviceId: "visit", notes: null }]) as never, "b1", "a@b.co", services)).toEqual(["follow"]);
    expect(await unlockedServiceIds(db([{ serviceId: "scan", notes: null }]) as never, "b1", "a@b.co", services)).toEqual(["follow", "review"]);
    expect(await unlockedServiceIds(db([{ serviceId: "visit", notes: "__services__:Scan\nhello" }]) as never, "b1", "a@b.co", services)).toEqual(["follow", "review"]);
  });
});

describe("the customer's email code", () => {
  const setup = () => {
    const tx: unknown[] = [];
    const db = {
      emailVerifyCode: { findUnique: vi.fn(async () => ({ codeHash: hashCode("c1", "123456"), expiresAt: new Date(Date.now() + 60_000), attempts: 0 })), update: vi.fn(async () => ({})), deleteMany: vi.fn(() => "delete") },
      customer: { updateMany: vi.fn((a: unknown) => a) },
      $transaction: vi.fn(async (ops: unknown[]) => { tx.push(...ops); }),
    };
    return { db, tx };
  };
  it("a wrong code counts a try and verifies nothing", async () => {
    const { db } = setup();
    expect(await consumeCustomerCode(db as never, "c1", "000000")).toBe("wrong");
    expect(db.emailVerifyCode.update).toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("the right code verifies the email and drops any password set before the address was proved", async () => {
    const { db } = setup();
    expect(await consumeCustomerCode(db as never, "c1", "123456")).toBe("ok");
    expect(db.customer.updateMany).toHaveBeenCalledWith({ where: { id: "c1", emailVerified: null }, data: expect.objectContaining({ password: null }) });
  });
});

describe("offers when only one service can be booked", () => {
  it("hides bundles", async () => {
    const offer = (id: string, kind: string) => ({ id, kind, name: id, percent: 10, nth: 5, days: [], startMinute: null, endMinute: null, serviceIds: [], startsAt: null, endsAt: null, active: true, showOnSite: true });
    const db = { businessOffer: { findMany: async () => [offer("pair", "BUNDLE"), offer("loyal", "NTH_VISIT")] } } as never;
    expect((await publicOffers(db, "b1", true)).map((o) => o.id)).toEqual(["pair", "loyal"]);
    expect((await publicOffers(db, "b1", true, { hideBundles: true })).map((o) => o.id)).toEqual(["loyal"]);
  });
});
