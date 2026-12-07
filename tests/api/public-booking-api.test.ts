import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The public booking API follows the public site (lib/publicSite.ts): for an unpublished (onboarding not finished), unverified (owner's email
// not verified, any sign-up path), suspended or deleted business, every booking, availability and price-preview route answers exactly like an unknown business,
// the same 404 the page gives. No exception for the owner. A live business passes the gate.

const db = vi.hoisted(() => ({
  business: { findUnique: vi.fn() },
  staff: { findFirst: vi.fn() },
  appointment: { create: vi.fn() },
  client: { create: vi.fn() },
}));
const loaders = vi.hoisted(() => ({
  loadAvailability: vi.fn(async () => ({ ok: true, available: new Map(), all: [], capacity: 1, staffBySlot: new Map(), tz: "Asia/Kolkata" })),
  loadMonthAvailability: vi.fn(async () => ({ ok: true, tz: "Asia/Kolkata", days: [], nextAvailable: null })),
  loadTokenDay: vi.fn(async () => ({ ok: true, sessions: [], nextAvailable: null })),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => null) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/email", () => ({ sendBookingConfirmation: vi.fn(), sendBookingCancellation: vi.fn(), sendBookingReschedule: vi.fn(), sendInvoice: vi.fn() }));
vi.mock("@/lib/push", () => ({ sendPushToBusiness: vi.fn(async () => {}) }));
vi.mock("@/lib/ratelimit", () => ({
  rateLimit: Object.assign(vi.fn(async () => ({ ok: true, retryAfter: 0 })), { peek: vi.fn(async () => ({ ok: true, retryAfter: 0 })) }),
  clientIp: () => "1.1.1.1",
}));
vi.mock("@/lib/availability", async (orig) => ({ ...(await orig<object>()), loadAvailability: loaders.loadAvailability, loadMonthAvailability: loaders.loadMonthAvailability }));
vi.mock("@/lib/tokenBooking", async (orig) => ({ ...(await orig<object>()), loadTokenDay: loaders.loadTokenDay }));

import { POST as bookingsPost } from "@/app/api/bookings/route";
import { GET as availabilityGet } from "@/app/api/availability/route";
import { GET as monthGet } from "@/app/api/availability/month/route";
import { GET as tokenGet } from "@/app/api/token-availability/route";
import { POST as couponPreview } from "@/app/api/coupons/preview/route";

const at = new Date("2026-11-01T00:00:00Z");
const row = (o: { done?: boolean; suspended?: boolean; botCheck?: string | null; verified?: boolean }) => ({
  id: "biz-A", name: "Glow", slug: "glow", currency: "INR", timezone: "Asia/Kolkata", maxAdvanceDays: 90, bookingMode: "TOKEN", services: [],
  onboardingCompletedAt: o.done === false ? null : at,
  suspendedAt: o.suspended ? at : null,
  owner: { botCheck: o.botCheck ?? null, emailVerified: o.verified ? at : null },
});
const STATES = {
  live: row({ botCheck: "turnstile", verified: true }),
  unpublished: row({ done: false, verified: true }),
  unverified: row({ botCheck: "turnstile" }), // any sign-up path: a normal Turnstile sign-up too
  "unverified (fallback)": row({ botCheck: "fallback" }),
  suspended: row({ suspended: true, verified: true }),
  deleted: { ...row({ verified: true }), deletedAt: at },
} as const;

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (body: unknown) => new NextRequest("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const FUTURE = "2099-01-05";

const ROUTES: { name: string; call: () => Promise<Response> }[] = [
  { name: "POST /api/bookings", call: () => bookingsPost(post({ businessSlug: "glow", serviceId: "s1", date: FUTURE, time: "10:00", clientName: "Jo", clientEmail: "delivered@resend.dev", clientPhone: "+91 98765 43210" })) },
  { name: "GET /api/availability", call: () => availabilityGet(get(`/api/availability?slug=glow&date=${FUTURE}`)) },
  { name: "GET /api/availability/month", call: () => monthGet(get("/api/availability/month?slug=glow&month=2099-01")) },
  { name: "GET /api/token-availability", call: () => tokenGet(get(`/api/token-availability?slug=glow&date=${FUTURE}`)) },
  { name: "POST /api/coupons/preview", call: () => couponPreview(post({ businessSlug: "glow", serviceIds: ["s1"], email: "delivered@resend.dev" })) },
];

const answer = async (res: Response) => ({ status: res.status, body: await res.json().catch(() => null) });

beforeEach(() => { vi.clearAllMocks(); });

describe("public booking API: not public = the same 404 as an unknown business", () => {
  for (const r of ROUTES) {
    describe(r.name, () => {
      it("unknown business: 404", async () => {
        db.business.findUnique.mockResolvedValue(null);
        expect((await answer(await r.call())).status).toBe(404);
      });
      for (const state of ["unpublished", "unverified", "unverified (fallback)", "suspended", "deleted"] as const) {
        it(`${state}: identical to the unknown-business answer, and nothing is read or written past the gate`, async () => {
          db.business.findUnique.mockResolvedValue(null);
          const unknown = await answer(await r.call());
          vi.clearAllMocks();
          db.business.findUnique.mockResolvedValue(STATES[state]);
          expect(await answer(await r.call())).toEqual(unknown);
          expect(db.business.findUnique).toHaveBeenCalledTimes(1);
          expect(db.staff.findFirst).not.toHaveBeenCalled();
          expect(db.appointment.create).not.toHaveBeenCalled();
          expect(db.client.create).not.toHaveBeenCalled();
          for (const l of Object.values(loaders)) expect(l).not.toHaveBeenCalled();
        });
      }
      it("live: passes the gate (not the not-found answer)", async () => {
        db.business.findUnique.mockResolvedValue(null);
        const unknown = await answer(await r.call());
        db.business.findUnique.mockResolvedValue(STATES.live);
        expect(await answer(await r.call())).not.toEqual(unknown);
      });
      it("the query selects everything the rule needs (onboarding, suspension, owner's bot check and verification)", async () => {
        db.business.findUnique.mockResolvedValue(null);
        await r.call();
        const arg = db.business.findUnique.mock.calls[0][0] as { select?: Record<string, unknown>; include?: Record<string, unknown> };
        if (arg.select) {
          expect(arg.select).toMatchObject({ onboardingCompletedAt: true, suspendedAt: true, deletedAt: true, owner: { select: { emailVerified: true } } });
        } else {
          // include: every scalar (onboardingCompletedAt, suspendedAt, deletedAt) comes back; the owner relation must be asked for.
          expect(arg.include).toMatchObject({ owner: { select: { emailVerified: true } } });
        }
      });
    });
  }
});

describe("live availability still answers normally", () => {
  it("slots and token sessions are loaded for a live business", async () => {
    db.business.findUnique.mockResolvedValue(STATES.live);
    expect((await availabilityGet(get(`/api/availability?slug=glow&date=${FUTURE}`))).status).toBe(200);
    expect(loaders.loadAvailability).toHaveBeenCalledTimes(1);
    expect((await tokenGet(get(`/api/token-availability?slug=glow&date=${FUTURE}`))).status).toBe(200);
    expect(loaders.loadTokenDay).toHaveBeenCalledTimes(1);
    expect((await monthGet(get("/api/availability/month?slug=glow&month=2099-01"))).status).toBe(200);
  });
});
