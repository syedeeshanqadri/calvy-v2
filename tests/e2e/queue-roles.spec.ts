import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import http from "node:http";

// Doctor, reception and owner logins against the REAL routes of one India clinic on Free (fixture e2e-queue-clinic): who sees which queue, who may press
// which button under each "who runs the queue" setting, running late on the tracking API, closing a session, max tokens and the per-role login caps.
// Needs AUTH_TEST_RETURN_TOKEN=1 (the invite response carries the token), PLAN_ENFORCEMENT=1 (the Free caps), FEATURE_ONLINE_PAYMENTS=1 with
// RAZORPAY_* test keys and RAZORPAY_API_URL=http://127.0.0.1:4011 (the Free plan's Rs 10 fee: an order is created on the stand-in below, then the spec marks it paid) and the e2e fixtures; it reads and writes the throwaway database directly for
// what has no screen yet (the queue control setting, a doctor login left without a doctor, a paid Rs 10 fee).
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };
const PASSWORD = "Queue-roles-pass-1";
const SLUG = "e2e-queue-clinic";
const db = new PrismaClient();
const tag = Date.now().toString(36);
const mail = (n: string) => `delivered+qr-${n}-${tag}@resend.dev`;
const DATE = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

type Role = "owner" | "doctorA" | "reception";
type Mode = "RECEPTION" | "DOCTORS" | "BOTH";
const s: {
  bizId: string; staffA: string; staffB: string; sessA: string; sessB: string; serviceId: string;
  ctx: Record<string, BrowserContext>; members: Record<string, { id: string }>;
  appts: { id: string; code: string; session: "A" | "B"; name: string }[];
} = { bizId: "", staffA: "", staffB: "", sessA: "", sessB: "", serviceId: "", ctx: {}, members: {}, appts: [] };

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
}
async function login(browser: Browser, email: string, password: string) {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  await signIn(await ctx.newPage(), email, password);
  return ctx;
}
const act = (r: APIRequestContext, sessionId: string, action: string, extra: Record<string, unknown> = {}) =>
  r.post("/api/queue/action", { data: { sessionId, date: DATE, action, ...extra } });

async function invite(owner: APIRequestContext, name: string, kind: "DOCTOR" | "RECEPTION", staffId: string | null) {
  const res = await owner.post("/api/team", {
    data: { name, email: mail(name.toLowerCase().replace(/\W+/g, "")), roleName: kind === "DOCTOR" ? "Doctor" : "Reception", permissions: kind === "DOCTOR" ? ["appointments.view_own", "appointments.write", "queue.control", "customers.view"] : ["appointments.view_all", "queue.control", "customers.view"], staffId, kind },
  });
  return res;
}

test.describe.configure({ mode: "serial", retries: 0 });

// Razorpay stand-in: the Rs 10 order is created here; nobody pays it, the spec marks the fee paid itself.
let fake: http.Server;
test.beforeAll(async () => {
  fake = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      res.writeHead(req.method === "POST" && req.url === "/orders" ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(req.method === "POST" && req.url === "/orders" ? { id: `order_qr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, status: "created", amount: body.amount, currency: body.currency } : { error: { description: "not found" } }));
    });
  });
  await new Promise<void>((r) => fake.listen(4011, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test.beforeAll(async ({ browser }) => {
  const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
  s.bizId = biz.id;
  // A clean slate, so a re-run starts from the same place.
  const old = await db.teamMember.findMany({ where: { businessId: biz.id }, select: { userId: true } });
  await db.teamMember.deleteMany({ where: { businessId: biz.id } });
  await db.user.deleteMany({ where: { id: { in: old.map((m) => m.userId).filter((x): x is string => !!x) } } });
  await db.confirmationWaiver.deleteMany({ where: { businessId: biz.id } });
  await db.appointment.deleteMany({ where: { businessId: biz.id } });
  await db.sessionDay.deleteMany({ where: { tokenSession: { businessId: biz.id } } });
  await db.business.update({ where: { id: biz.id }, data: { queueControl: "BOTH" } });

  const staff = await db.staff.findMany({ where: { businessId: biz.id }, orderBy: { name: "asc" } });
  s.staffA = staff.find((x) => x.name === "Dr A")!.id;
  s.staffB = staff.find((x) => x.name === "Dr B")!.id;
  const sessions = await db.tokenSession.findMany({ where: { businessId: biz.id } });
  s.sessA = sessions.find((x) => x.staffId === s.staffA)!.id;
  s.sessB = sessions.find((x) => x.staffId === s.staffB)!.id;
  s.serviceId = (await db.service.findFirstOrThrow({ where: { businessId: biz.id } })).id;
  s.ctx.owner = await login(browser, OWNER.email, OWNER.password);
});
test.afterAll(async () => {
  await db.business.update({ where: { id: s.bizId }, data: { queueControl: "BOTH" } }).catch(() => {});
  for (const c of Object.values(s.ctx)) await c.close().catch(() => {});
  await db.$disconnect();
});

test("login caps on Free: 6 doctors and 1 reception; the 7th doctor and 2nd reception are refused", async ({ browser, request }) => {
  const owner = s.ctx.owner.request;
  const tokens: Record<string, string> = {};
  for (const [key, name, staffId] of [["doctorA", "Doctor A", s.staffA], ["doctorB", "Doctor B", s.staffB], ["unlinked", "Doctor U", s.staffA]] as const) {
    const res = await invite(owner, name, "DOCTOR", staffId);
    expect(res.status(), await res.text()).toBe(201);
    const body = await res.json();
    s.members[key] = body.member;
    tokens[key] = body.devToken;
  }
  const fillers: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const res = await invite(owner, `Filler ${i}`, "DOCTOR", s.staffA);
    expect(res.status(), await res.text()).toBe(201);
    fillers.push((await res.json()).member.id);
  }
  const seventh = await invite(owner, "Doctor Seven", "DOCTOR", s.staffA);
  expect(seventh.status()).toBe(402);
  expect((await seventh.json()).code).toBe("LIMIT_REACHED");

  const rec = await invite(owner, "Reception One", "RECEPTION", null);
  expect(rec.status(), await rec.text()).toBe(201);
  const recBody = await rec.json();
  s.members.reception = recBody.member;
  tokens.reception = recBody.devToken;
  const second = await invite(owner, "Reception Two", "RECEPTION", null);
  expect(second.status()).toBe(402);

  // A doctor login needs a doctor record.
  const noDoctor = await invite(owner, "No Doctor", "DOCTOR", null);
  expect(noDoctor.status()).toBe(400);

  for (const id of fillers) expect((await owner.delete(`/api/team/${id}`)).ok()).toBe(true);

  // Accept every invite, then sign in. Doctor U is left without a doctor record (as if it was removed).
  for (const token of Object.values(tokens)) {
    const accept = await request.post("/api/team/accept", { data: { token, password: PASSWORD } });
    expect(accept.ok(), await accept.text()).toBe(true);
  }
  await db.teamMember.update({ where: { id: s.members.unlinked.id }, data: { staffId: null } });
  for (const [key, name] of [["doctorA", "doctora"], ["doctorB", "doctorb"], ["unlinked", "doctoru"], ["reception", "receptionone"]] as const) {
    s.ctx[key] = await login(browser, mail(name), PASSWORD);
  }
});

test("six bookings across the two doctors; the 4th token on Dr A's capped session is refused", async ({ request }) => {
  const book = async (session: "A" | "B", n: number) => {
    const res = await request.post("/api/bookings", {
      data: {
        businessSlug: SLUG, serviceId: s.serviceId, staffId: session === "A" ? s.staffA : s.staffB, date: DATE, tokenSessionId: session === "A" ? s.sessA : s.sessB,
        clientName: `Pat ${session}${n}`, clientEmail: mail(`pat${session}${n}`), clientPhone: `+9198765${session === "A" ? "1" : "2"}00${n}0`,
      },
    });
    return res;
  };
  for (const session of ["A", "B"] as const) {
    for (let n = 1; n <= 3; n++) {
      const res = await book(session, n);
      expect(res.status(), await res.text()).toBeLessThan(300);
      const body = await res.json();
      s.appts.push({ id: body.appointmentId, code: String(body.token.trackUrl).split("/").pop()!, session, name: `Pat ${session}${n}` });
    }
  }
  expect(s.appts).toHaveLength(6);
  // Each token was held for the Rs 10 fee; mark every fee paid and the booking confirmed (what the payment webhook does).
  const ids = s.appts.map((a) => a.id);
  expect(await db.payment.count({ where: { appointmentId: { in: ids }, platformFeeMinor: 1000, gatewayId: null } })).toBe(6);
  await db.payment.updateMany({ where: { appointmentId: { in: ids } }, data: { status: "PAID" } });
  await db.appointment.updateMany({ where: { id: { in: ids } }, data: { status: "confirmed", holdExpiresAt: null } });
  const extra = await book("A", 4);
  expect(extra.status()).toBe(409);
  expect((await extra.json()).code).toBe("SESSION_FULL");
});

test("doctor A sees and acts on ONLY Dr A's queue, patients and appointments", async () => {
  const a = s.ctx.doctorA.request;
  const screen = await (await a.get(`/api/queue?date=${DATE}`)).json();
  expect(screen.sessions.map((x: { id: string }) => x.id)).toEqual([s.sessA]);
  // Asking for B's session returns A's own queue, never B's.
  const asked = await (await a.get(`/api/queue?date=${DATE}&sessionId=${s.sessB}`)).json();
  expect(asked.queue.session.id).toBe(s.sessA);
  expect(JSON.stringify(asked)).not.toContain("Pat B");

  const b = s.appts.find((x) => x.session === "B")!;
  expect((await act(a, s.sessB, "skip", { appointmentId: b.id })).status()).toBe(404);
  expect((await a.post("/api/queue/walk-in", { data: { sessionId: s.sessB, date: DATE, name: "Walk In", phone: "+919876599999" } })).status()).toBe(404);

  const appts = JSON.stringify(await (await a.get("/api/appointments")).json());
  expect(appts).toContain("Pat A1");
  expect(appts).not.toContain("Pat B");
  const forced = JSON.stringify(await (await a.get(`/api/appointments?staffId=${s.staffB}`)).json());
  expect(forced).not.toContain("Pat B");

  const clients = JSON.stringify(await (await a.get("/api/clinic/patients")).json());
  expect(clients).toContain("Pat A1");
  expect(clients).not.toContain("Pat B1");
  expect((await a.get("/api/clients/export")).status()).toBe(403);

  // And the other way round.
  const bScreen = await (await s.ctx.doctorB.request.get(`/api/queue?date=${DATE}`)).json();
  expect(bScreen.sessions.map((x: { id: string }) => x.id)).toEqual([s.sessB]);
  expect(JSON.stringify(bScreen)).not.toContain("Pat A");
  expect((await act(s.ctx.doctorB.request, s.sessA, "skip", { appointmentId: s.appts[0].id })).status()).toBe(404);
});

test("a doctor login with no doctor record sees nothing and can do nothing", async () => {
  const u = s.ctx.unlinked.request;
  const screen = await (await u.get(`/api/queue?date=${DATE}`)).json();
  expect(screen.sessions).toEqual([]);
  expect((await act(u, s.sessA, "skip", { appointmentId: s.appts[0].id })).status()).toBe(404);
  expect((await act(u, s.sessB, "late", { minutes: 15 })).status()).toBe(404);
  const appts = await (await u.get("/api/appointments")).json();
  expect(JSON.stringify(appts)).not.toContain("Pat ");
  expect(await (await u.get("/dashboard/clients")).text()).not.toContain("Pat A1");
});

test("reception sees both doctors' queues", async () => {
  const screen = await (await s.ctx.reception.request.get(`/api/queue?date=${DATE}`)).json();
  expect(screen.sessions.map((x: { id: string }) => x.id).sort()).toEqual([s.sessA, s.sessB].sort());
});

test("running late shifts the estimate on the tracking API by the minutes announced", async () => {
  const waiting = s.appts.filter((x) => x.session === "B")[2];
  const before = await (await s.ctx.owner.request.get(`/api/track/${waiting.code}`)).json();
  expect(before.view.etaMinutes).toBeGreaterThan(30);
  const res = await act(s.ctx.owner.request, s.sessB, "late", { minutes: 15 });
  expect(res.status(), await res.text()).toBe(200);
  const after = await (await s.ctx.owner.request.get(`/api/track/${waiting.code}`)).json();
  const shift = after.view.etaMinutes - before.view.etaMinutes;
  expect(shift).toBeGreaterThanOrEqual(14);
  expect(shift).toBeLessThanOrEqual(16);
  expect((await act(s.ctx.owner.request, s.sessB, "late", { minutes: 20 })).status()).toBe(409);
});

const ACTIONS = ["attend", "skip", "not_present", "check_in", "late"] as const;
const roleOk = (mode: Mode, role: Role, action: string) => action === "check_in" || role === "owner" || mode === "BOTH" || (mode === "RECEPTION" ? role === "reception" : role === "doctorA");

for (const mode of ["RECEPTION", "DOCTORS", "BOTH"] as const) {
  test(`who runs the queue = ${mode}: owner, doctor and reception against attend, skip, not present, check-in, running late`, async () => {
    await db.business.update({ where: { id: s.bizId }, data: { queueControl: mode } });
    const a1 = s.appts.find((x) => x.name === "Pat A1")!;
    for (const role of ["owner", "doctorA", "reception"] as const) {
      for (const action of ACTIONS) {
        const res = await act(s.ctx[role].request, s.sessA, action, { appointmentId: a1.id, minutes: 15, checkIn: "ARRIVED" });
        const status = res.status();
        const label = `${mode} / ${role} / ${action} -> ${status}`;
        if (roleOk(mode, role, action)) expect([200, 409], label).toContain(status);
        else expect(status, label).toBe(403);
      }
    }
  });
}

test("close session: allowed or refused by the same matrix", async () => {
  for (const mode of ["RECEPTION", "DOCTORS", "BOTH"] as const) {
    await db.business.update({ where: { id: s.bizId }, data: { queueControl: mode } });
    for (const role of ["owner", "doctorA", "reception"] as const) {
      const res = await act(s.ctx[role].request, s.sessA, "close");
      expect(res.status(), `${mode} / ${role} / close`).toBe(roleOk(mode, role, "close") ? 200 : 403);
    }
  }
  await db.business.update({ where: { id: s.bizId }, data: { queueControl: "BOTH" } });
});

test("closing Dr B's session marks the waiting patients and grants each one free rebooking", async () => {
  const bAppts = s.appts.filter((x) => x.session === "B");
  const res = await act(s.ctx.owner.request, s.sessB, "close");
  expect(res.status(), await res.text()).toBe(200);
  expect((await res.json()).outcome).toBe("closed");
  const rows = await db.appointment.findMany({ where: { id: { in: bAppts.map((a) => a.id) } }, select: { queueState: true, status: true } });
  expect(rows.every((r) => r.queueState === "MOVED" && r.status === "cancelled")).toBe(true);
  expect(await db.confirmationWaiver.count({ where: { sourceAppointmentId: { in: bAppts.map((a) => a.id) }, usedAppointmentId: null } })).toBe(3);
  expect((await db.sessionDay.findFirstOrThrow({ where: { tokenSessionId: s.sessB } })).closedAt).not.toBeNull();
  // Pressing it again changes nothing (Dr A's three were closed by the matrix above, so six in all).
  const again = await act(s.ctx.owner.request, s.sessB, "close");
  expect(again.status()).toBe(200);
  expect(await db.confirmationWaiver.count({ where: { businessId: s.bizId } })).toBe(6);
  // The patient's tracking page says the queue was closed on them.
  const view = await (await s.ctx.owner.request.get(`/api/track/${bAppts[0].code}`)).json();
  expect(view.view.state).toBe("moved");
});

test("doctor notes: the doctor and the owner write them, another doctor cannot see them, reception only reads them when the owner turns that on", async () => {
  const a1 = s.appts.find((x) => x.session === "A")!;
  const put = (r: APIRequestContext, body: string) => r.put("/api/visit-notes", { data: { appointmentId: a1.id, body } });
  const get = (r: APIRequestContext) => r.get(`/api/visit-notes?appointmentId=${a1.id}`);

  expect((await put(s.ctx.doctorA.request, "BP 130/85. Review in a week.")).status()).toBe(200);
  expect((await (await get(s.ctx.doctorA.request)).json()).note.body).toBe("BP 130/85. Review in a week.");
  expect((await get(s.ctx.owner.request)).status()).toBe(200);
  // Another doctor's patient is not theirs; the unlinked doctor has no patients at all.
  expect((await get(s.ctx.doctorB.request)).status()).toBe(404);
  expect((await put(s.ctx.doctorB.request, "x")).status()).toBe(404);
  expect((await get(s.ctx.unlinked.request)).status()).toBe(404);
  // Reception: private by default.
  expect((await get(s.ctx.reception.request)).status()).toBe(403);
  expect((await put(s.ctx.reception.request, "x")).status()).toBe(403);
  // The owner opens it to reception: they can read, still never write.
  expect((await s.ctx.owner.request.patch("/api/clinic/settings", { data: { doctorNotesForReception: true } })).ok()).toBe(true);
  try {
    const seen = await get(s.ctx.reception.request);
    expect(seen.status()).toBe(200);
    expect((await seen.json()).note.body).toContain("BP 130/85");
    expect((await put(s.ctx.reception.request, "x")).status()).toBe(403);
  } finally {
    await s.ctx.owner.request.patch("/api/clinic/settings", { data: { doctorNotesForReception: false } });
  }
  expect((await get(s.ctx.reception.request)).status()).toBe(403);
  // An empty note removes it; over-long notes are refused.
  expect((await put(s.ctx.owner.request, "x".repeat(4001))).status()).toBe(400);
  expect((await put(s.ctx.doctorA.request, "")).status()).toBe(200);
  expect((await (await get(s.ctx.doctorA.request)).json()).note).toBeNull();
});
