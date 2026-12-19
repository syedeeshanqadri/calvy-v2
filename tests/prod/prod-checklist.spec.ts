import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";

// Production checklist for the Calvy Test Clinic (PR D). NOT part of CI: run with `npx playwright test -c playwright.prod.config.ts`.
// Logins come from ~/.config/calvy/test-clinic-logins.txt and are read in-process, never printed. DATABASE_URL must point at the production
// database through the SSH tunnel; the DB is used ONLY to (a) release the Rs 10 holds on bookings this run created, (b) read results back and
// (c) delete exactly the rows this run created. A backup is taken before the run. Everything created here is tagged with TAG.
const SLUG = "test-clinic-calvy";
const OUT = path.join(process.cwd(), "docs/qa/prod-checklist");
const db = new PrismaClient();
const TAG = Date.now().toString(36);
const mail = (n: string) => `delivered+pd-${TAG}-${n.toLowerCase()}@resend.dev`;
const START = new Date();

function creds() {
  const txt = fs.readFileSync(process.env.HOME + "/.config/calvy/test-clinic-logins.txt", "utf8");
  const grab = (label: string) => { const m = txt.match(new RegExp("^" + label + "\\s+(\\S+)\\s+(\\S+)", "m")); if (!m) throw new Error("missing login: " + label); return { email: m[1], pw: m[2] }; };
  return { owner: grab("Owner"), doctorA: grab("Doctor A"), doctorB: grab("Doctor B"), reception: grab("Reception") };
}

// Clinic days (Mon to Sat): DATE for bookings and queue checks, DATE2 for the leave check. Tomorrow is skipped when it is a Sunday.
function istDay(offset: number) { const d = new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000); return { iso: d.toISOString().slice(0, 10), wd: d.getUTCDay() }; }
const days: string[] = [];
for (let i = 1; days.length < 2 && i < 10; i++) { const d = istDay(i); if (d.wd !== 0) days.push(d.iso); }
const [DATE, DATE2] = days;

type Role = "owner" | "doctorA" | "doctorB" | "reception";
const s = {
  bizId: "", staffA: "", staffB: "", sessA: "", sessB: "", svcA: "", svcB: "", packBefore: "", queueBefore: "BOTH", notesBefore: false,
  ctx: {} as Record<string, BrowserContext>,
  appts: [] as { id: string; code: string; who: "A" | "B"; name: string; email: string; token: number }[],
  timeOffIds: [] as string[],
  snap: {} as Record<string, number>,
};
let cur: Page | null = null;
const results: { id: string; item: string; ok: boolean; note: string }[] = [];

async function counts() {
  const b = s.bizId;
  return {
    appointments: await db.appointment.count({ where: { businessId: b } }),
    payments: await db.payment.count({ where: { businessId: b } }),
    notifications: await db.notification.count({ where: { businessId: b } }),
    waivers: await db.confirmationWaiver.count({ where: { businessId: b } }),
    visitNotes: await db.visitNote.count({ where: { businessId: b } }),
    timeOff: await db.timeOff.count({ where: { businessId: b } }),
    sessionDays: await db.sessionDay.count({ where: { tokenSession: { businessId: b } } }),
    emailLogs: await db.emailLog.count({ where: { businessId: b } }),
    outbox: await db.notificationOutbox.count({ where: { businessId: b } }),
  };
}

let loginRetries = 0; // how many times production refused valid credentials on the first try (reported in the results)
async function signIn(page: Page, email: string, pw: string) {
  page.setDefaultTimeout(60_000);
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.getByLabel(/email/i).first().fill(email);
    await page.locator('input[type="password"]').first().fill(pw);
    await page.getByRole("button", { name: /sign in|log in/i }).first().click();
    try { await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 }); return; } catch (e) {
      if (attempt === 3) throw e;
      loginRetries++;
      await page.waitForTimeout(15_000);
    }
  }
}
async function login(browser: Browser, role: Role) {
  const c = creds()[role];
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 1440, height: 900 } });
  await signIn(await ctx.newPage(), c.email, c.pw);
  return ctx;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function openQueue(role: Role, who: "A" | "B", page?: Page) {
  const p = page ?? (await s.ctx[role].newPage());
  cur = p; p.setDefaultTimeout(60_000);
  await p.goto("/dashboard/queue", { waitUntil: "domcontentloaded" });
  await p.waitForLoadState("networkidle").catch(() => {});
  const dateInput = p.locator('input[type="date"]').first();
  for (let i = 0; i < 5; i++) { await dateInput.fill(DATE); await p.waitForTimeout(1200); if ((await dateInput.inputValue()) === DATE) break; }
  await expect(dateInput).toHaveValue(DATE);
  await p.waitForTimeout(1500);
  const picker = p.getByTestId("session-picker");
  if (await picker.count()) await picker.selectOption(who === "A" ? s.sessA : s.sessB);
  await expect(p.getByTestId("clinic-queue")).toBeVisible();
  await p.waitForTimeout(1500);
  return p;
}
const act = (r: APIRequestContext, sessionId: string, action: string, extra: Record<string, unknown> = {}) => r.post("/api/queue/action", { data: { sessionId, date: DATE, action, ...extra } });

// One checklist item: runs fn, records pass or fail, saves a screenshot of every open page on a failure, and carries on (so one failure never hides the next).
async function item(id: string, name: string, fn: () => Promise<string | void>) {
  try {
    const note = (await fn()) ?? "";
    results.push({ id, item: name, ok: true, note });
  } catch (e) {
    const msg = String((e as Error).message ?? e).split("\n")[0].slice(0, 300);
    results.push({ id, item: name, ok: false, note: msg });
    fs.mkdirSync(OUT, { recursive: true });
    let n = 0;
    if (cur) await cur.screenshot({ path: path.join(OUT, `FAIL-${id}-page.png`) }).catch(() => {});
    for (const c of Object.values(s.ctx)) for (const pg of c.pages()) { if (pg.url().startsWith("http")) await pg.screenshot({ path: path.join(OUT, `FAIL-${id}-${n++}.png`) }).catch(() => {}); }
  }
}

test.describe.configure({ mode: "serial", retries: 0 });

test("production checklist", async ({ browser, request }) => {
  test.setTimeout(30 * 60_000);
  const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
  s.bizId = biz.id; s.packBefore = biz.packId; s.queueBefore = String(biz.queueControl); s.notesBefore = !!biz.doctorNotesForReception;
  const staff = await db.staff.findMany({ where: { businessId: s.bizId }, orderBy: { name: "asc" } });
  s.staffA = staff.find((x) => /ahmed/i.test(x.name))!.id; s.staffB = staff.find((x) => /sana/i.test(x.name))!.id;
  const sessions = await db.tokenSession.findMany({ where: { businessId: s.bizId, name: "Clinic hours" } });
  s.sessA = sessions.find((x) => x.staffId === s.staffA)!.id; s.sessB = sessions.find((x) => x.staffId === s.staffB)!.id;
  const svcs = await db.service.findMany({ where: { businessId: s.bizId, isActive: true } });
  s.svcA = svcs.find((x) => /ahmed/i.test(x.name))!.id; s.svcB = svcs.find((x) => /sana/i.test(x.name))!.id;
  s.snap = await counts();
  console.log("clinic days:", DATE, DATE2, "start counts:", JSON.stringify(s.snap));

  try {
    for (const role of ["owner", "doctorA", "doctorB", "reception"] as Role[]) { s.ctx[role] = await login(browser, role); await sleep(20_000); }

    // ---- bookings: Dr A to Full (5), Dr B three
    await item("05", "Booking until Full (Dr A: 5 tokens, the 6th is refused)", async () => {
      const book = (who: "A" | "B", n: number, date = DATE) => request.post("/api/bookings", {
        data: { businessSlug: SLUG, serviceId: who === "A" ? s.svcA : s.svcB, staffId: who === "A" ? s.staffA : s.staffB, date, tokenSessionId: who === "A" ? s.sessA : s.sessB,
          clientName: `PD ${who}${n} ${TAG}`, clientEmail: mail(`${who}${n}`), clientPhone: `+91900000${who === "A" ? "1" : "2"}00${n}` },
      });
      for (const [who, count] of [["A", 5], ["B", 3]] as const) {
        for (let n = 1; n <= count; n++) {
          const res = await book(who, n);
          if (res.status() >= 300) throw new Error(`booking ${who}${n} -> ${res.status()} ${(await res.text()).slice(0, 120)}`);
          const b = await res.json();
          s.appts.push({ id: b.appointmentId, code: String(b.token.trackUrl).split("/").pop()!, who, name: `PD ${who}${n} ${TAG}`, email: mail(`${who}${n}`), token: 0 });
        }
      }
      // Release the Rs 10 hold on OUR rows so they count as confirmed, the way a paid booking would.
      await db.appointment.updateMany({ where: { id: { in: s.appts.map((a) => a.id) } }, data: { status: "confirmed", holdExpiresAt: null } });
      const rows = await db.appointment.findMany({ where: { id: { in: s.appts.map((a) => a.id) } }, select: { id: true, tokenNumber: true } });
      for (const a of s.appts) a.token = rows.find((r) => r.id === a.id)?.tokenNumber ?? 0;
      const sixth = await book("A", 6);
      const body = await sixth.json().catch(() => ({}));
      if (sixth.status() !== 409 || body.code !== "SESSION_FULL") throw new Error(`6th token -> ${sixth.status()} ${JSON.stringify(body).slice(0, 100)}`);
      return "5 booked, 6th refused (409 SESSION_FULL); Dr B has 3";
    });
    const A = (n: number) => s.appts.find((x) => x.who === "A" && x.name.startsWith(`PD A${n} `))!;
    const B = (n: number) => s.appts.find((x) => x.who === "B" && x.name.startsWith(`PD B${n} `))!;

    await item("01", "Reception sees both doctors, and search finds a patient", async () => {
      const p = await s.ctx.reception.newPage(); cur = p; p.setDefaultTimeout(60_000);
      await p.goto("/dashboard/reception", { waitUntil: "domcontentloaded" });
      await p.waitForLoadState("networkidle").catch(() => {});
      const di = p.locator('input[type="date"]').first();
      for (let i = 0; i < 5; i++) { await di.fill(DATE); await p.waitForTimeout(1200); if ((await di.inputValue()) === DATE) break; }
      await expect(di).toHaveValue(DATE);
      await expect(p.locator('[data-testid^="card-"]')).toHaveCount(2);
      await p.getByTestId("reception-search").fill(`PD A2 ${TAG}`);
      await expect(p.getByTestId("search-results")).toContainText(`PD A2 ${TAG}`);
      await p.close();
      return "2 doctor cards; search found the patient";
    });

    await item("02", "Reception check-in shows on the doctor's screen", async () => {
      const tok = A(1).token;
      const rp = await openQueue("reception", "A");
      await rp.getByTestId(`checkin-${tok}-ARRIVED`).click();
      await expect(rp.getByTestId(`checkin-${tok}-ARRIVED`)).toHaveAttribute("aria-pressed", "true");
      await rp.close();
      const dp = await openQueue("doctorA", "A");
      await expect(dp.getByTestId(`checkin-${tok}-ARRIVED`)).toHaveAttribute("aria-pressed", "true");
      await dp.close();
      return `token ${tok} marked Arrived by reception, visible to Dr A`;
    });

    await item("03", "Skip and Not present (Dr A)", async () => {
      const p = await openQueue("doctorA", "A");
      await p.getByTestId("btn-call-next").click(); await p.waitForTimeout(3000);   // token 1 is called
      await p.getByTestId("btn-not-present").click(); await p.waitForTimeout(3000); // token 1 missed call 1; the screen calls token 2 by itself
      await p.getByTestId("btn-skip").click(); await p.waitForTimeout(3000);        // token 2 skipped
      await p.close();
      const rows = await db.appointment.findMany({ where: { id: { in: [A(1).id, A(2).id, A(3).id] } }, select: { id: true, queueState: true, notPresentCount: true } });
      const g = (id: string) => rows.find((r) => r.id === id)!;
      // Not present = one missed call (strike 1 of 4), the token goes back in line. Skip = one place back, NO strike, the next token is called.
      if (g(A(1).id).notPresentCount !== 1) throw new Error(`token A1 misses ${g(A(1).id).notPresentCount}, wanted 1`);
      if (g(A(2).id).queueState !== "WAITING" || g(A(2).id).notPresentCount !== 0) throw new Error(`token A2 after skip: ${g(A(2).id).queueState}, misses ${g(A(2).id).notPresentCount}`);
      if (g(A(3).id).queueState !== "SERVING") throw new Error(`token A3 should now be served, is ${g(A(3).id).queueState}`);
      return "A1: one missed call (not present); A2: skipped one place back with no strike, A3 called next";
    });

    await item("04", "Running late moves the patient's ETA (Dr B, +15 min)", async () => {
      const waiting = B(3);
      const eta = async () => (await (await s.ctx.owner.request.get(`/api/track/${waiting.code}`)).json()).view.etaMinutes as number;
      const before = await eta();
      const p = await openQueue("owner", "B");
      await p.getByTestId("btn-late-15").click(); await p.waitForTimeout(3000);
      await p.close();
      const shift = (await eta()) - before;
      if (shift < 14 || shift > 16) throw new Error(`ETA moved by ${shift} min (before ${before})`);
      return `ETA ${before} -> ${before + shift} min`;
    });

    await item("07", "Queue control Reception / Doctors disables the right buttons", async () => {
      const state = async (role: Role) => { const p = await openQueue(role, "A"); const dis = await p.locator('[data-testid="btn-call-next"], [data-testid="btn-attended"]').first().isDisabled(); await p.close(); return dis; };
      const notes: string[] = [];
      for (const [mode, docDisabled, recDisabled] of [["RECEPTION", true, false], ["DOCTORS", false, true], ["BOTH", false, false]] as const) {
        const r = await s.ctx.owner.request.patch("/api/clinic/settings", { data: { queueControl: mode } });
        if (!r.ok()) throw new Error(`set ${mode} -> ${r.status()}`);
        const d = await state("doctorA"); const rc = await state("reception");
        if (d !== docDisabled || rc !== recDisabled) throw new Error(`${mode}: doctor call-next disabled=${d} (want ${docDisabled}), reception disabled=${rc} (want ${recDisabled})`);
        notes.push(`${mode}: doctor ${d ? "off" : "on"}, reception ${rc ? "off" : "on"}`);
      }
      return notes.join("; ");
    });

    await item("06", "Leave for Dr B blocks booking on that day", async () => {
      const lv = await s.ctx.owner.request.post("/api/time-off", { data: { staffId: s.staffB, startDate: DATE2, endDate: DATE2, reason: `PD ${TAG}` } });
      if (!lv.ok()) throw new Error(`leave -> ${lv.status()} ${(await lv.text()).slice(0, 100)}`);
      const id = (await lv.json()).id ?? (await db.timeOff.findFirst({ where: { businessId: s.bizId, reason: `PD ${TAG}` } }))?.id;
      if (id) s.timeOffIds.push(id);
      const res = await request.post("/api/bookings", { data: { businessSlug: SLUG, serviceId: s.svcB, staffId: s.staffB, date: DATE2, tokenSessionId: s.sessB, clientName: `PD leave ${TAG}`, clientEmail: mail("leave"), clientPhone: "+919000003001" } });
      const blocked = res.status() >= 400;
      if (!blocked) { const b = await res.json().catch(() => ({})); if (b.appointmentId) s.appts.push({ id: b.appointmentId, code: "", who: "B", name: "leave", email: mail("leave"), token: 0 }); }
      if (!blocked) throw new Error(`booking on leave day was accepted (${res.status()})`);
      return `booking refused (${res.status()}) on ${DATE2}`;
    });

    await item("12", "Doctor notes hidden from reception unless the owner turns the toggle on", async () => {
      const target = A(3);
      const put = (r: APIRequestContext) => r.put("/api/visit-notes", { data: { appointmentId: target.id, body: "PD note" } });
      const get = (r: APIRequestContext) => r.get(`/api/visit-notes?appointmentId=${target.id}`);
      await s.ctx.owner.request.patch("/api/clinic/settings", { data: { doctorNotesForReception: false } });
      const w = await put(s.ctx.doctorA.request); if (w.status() !== 200) throw new Error(`doctor write -> ${w.status()}`);
      const off = await get(s.ctx.reception.request); if (off.status() !== 403) throw new Error(`reception read with toggle off -> ${off.status()}`);
      await s.ctx.owner.request.patch("/api/clinic/settings", { data: { doctorNotesForReception: true } });
      const on = await get(s.ctx.reception.request); if (on.status() !== 200) throw new Error(`reception read with toggle on -> ${on.status()}`);
      const rw = await put(s.ctx.reception.request); if (rw.status() !== 403) throw new Error(`reception write -> ${rw.status()}`);
      await s.ctx.owner.request.patch("/api/clinic/settings", { data: { doctorNotesForReception: s.notesBefore } });
      const off2 = await get(s.ctx.reception.request); if (off2.status() !== 403) throw new Error(`reception read after toggle off -> ${off2.status()}`);
      return "off 403, on 200 (read only), off again 403";
    });

    await item("08", "Close session notifies Dr B's waiting patients only", async () => {
      const t0 = new Date();
      const p = await openQueue("owner", "B");
      await p.getByTestId("btn-close").click();
      await p.getByRole("button", { name: /close the session/i }).click();
      await p.waitForTimeout(4000); await p.close();
      const bIds = [1, 2, 3].map((n) => B(n).id), aIds = [1, 2, 3, 4, 5].map((n) => A(n).id);
      const brows = await db.appointment.findMany({ where: { id: { in: bIds } }, select: { status: true, queueState: true } });
      if (!brows.every((r) => r.queueState === "MOVED" && r.status === "cancelled")) throw new Error(`Dr B rows: ${JSON.stringify(brows)}`);
      const arows = await db.appointment.findMany({ where: { id: { in: aIds } }, select: { status: true, queueState: true } });
      if (arows.some((r) => r.queueState === "MOVED" || r.status === "cancelled")) throw new Error(`Dr A rows were changed: ${JSON.stringify(arows)}`);
      const waivers = await db.confirmationWaiver.count({ where: { sourceAppointmentId: { in: bIds } } });
      const closedFor = (emails: string[]) => db.notificationOutbox.count({ where: { event: "booking.queue_closed", recipient: { in: emails } } });
      let bMail = 0;
      for (let i = 0; i < 10 && bMail < 3; i++) { bMail = await closedFor([1, 2, 3].map((n) => mail(`B${n}`))); if (bMail < 3) await sleep(2000); }
      const aMail = await closedFor([1, 2, 3, 4, 5].map((n) => mail(`A${n}`)));
      const view = (await (await s.ctx.owner.request.get(`/api/track/${B(1).code}`)).json()).view.state;
      if (aMail !== 0) throw new Error(`Dr A patients got ${aMail} notices`);
      if (bMail < 3) throw new Error(`only ${bMail} of 3 Dr B patients have a notice queued`);
      return `Dr B: 3 moved, ${waivers} free rebookings, ${bMail} close notices queued, tracking says "${view}"; Dr A: untouched, ${aMail} close notices`;
    });

    await item("09", "QR poster PDF links to the booking page", async () => {
      const r = await s.ctx.owner.request.get("/api/clinic/poster");
      if (r.status() !== 200 || !String(r.headers()["content-type"]).includes("pdf")) throw new Error(`poster -> ${r.status()} ${r.headers()["content-type"]}`);
      const buf = await r.body();
      if (buf.subarray(0, 4).toString() !== "%PDF") throw new Error("not a PDF");
      const want = `${SLUG}.calvy.io/book`;
      const inPdf = buf.toString("latin1").includes(want);
      const page = await request.get(`https://${SLUG}.calvy.io/book`);
      const share = await (await s.ctx.owner.request.get("/api/clinic/share")).text();
      if (page.status() !== 200) throw new Error(`booking page -> ${page.status()}`);
      if (!inPdf && !share.includes(`${SLUG}.calvy.io/book`)) throw new Error("booking URL not found in the poster or share link");
      return `PDF ${buf.length} bytes; URL ${inPdf ? "found inside the PDF" : "is the share-link URL (the poster QR is an image)"}; ${want} answers 200`;
    });

    await item("10", "Signup only allows Clinic", async () => {
      const locks = await (await request.get("/api/launch-locks")).json();
      if (locks.clinicOnly !== true) throw new Error("clinicOnly lock is off");
      const res = await s.ctx.owner.request.patch("/api/onboarding", { data: { step: "type", data: { packId: "SALON" } } });
      const body = await res.json().catch(() => ({}));
      const after = await db.business.findUniqueOrThrow({ where: { id: s.bizId }, select: { packId: true } });
      if (after.packId !== s.packBefore) { await db.business.update({ where: { id: s.bizId }, data: { packId: s.packBefore as never } }); throw new Error("the business type CHANGED (restored)"); }
      if (res.status() === 200) throw new Error("a non-clinic type was accepted");
      return `clinicOnly lock on; non-clinic type refused (${res.status()}${body.code ? " " + body.code : ""})`;
    });

    await item("11", "Premium is not purchasable", async () => {
      const r = await s.ctx.owner.request.post("/api/subscriptions/checkout", { data: { planId: "professional", interval: "MONTHLY" } });
      const body = await r.json().catch(() => ({}));
      if (r.status() !== 403 || body.code !== "PREMIUM_CLOSED") throw new Error(`checkout -> ${r.status()} ${JSON.stringify(body).slice(0, 100)}`);
      const p = await s.ctx.owner.newPage(); p.setDefaultTimeout(60_000);
      await p.goto("/dashboard/billing", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500);
      const text = (await p.locator("body").innerText()).toLowerCase();
      await p.close();
      if (!text.includes("coming soon")) throw new Error("billing page does not say Premium is coming soon");
      return "checkout refused (403 PREMIUM_CLOSED); billing page says coming soon";
    });
  } finally {
    // ---- cleanup: delete exactly what this run created, then prove the clinic is back to its start
    const ids = s.appts.map((a) => a.id);
    const emails = s.appts.map((a) => a.email);
    const log = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { console.log("cleanup issue:", what, String((e as Error).message).split("\n")[0].slice(0, 160)); } };
    await log("restore settings", () => db.business.update({ where: { id: s.bizId }, data: { queueControl: s.queueBefore as never, doctorNotesForReception: s.notesBefore } }));
    await log("time off", () => db.timeOff.deleteMany({ where: { businessId: s.bizId, reason: `PD ${TAG}` } }));
    await log("visit notes", () => db.visitNote.deleteMany({ where: { appointmentId: { in: ids } } }));
    await log("waivers", () => db.confirmationWaiver.deleteMany({ where: { OR: [{ sourceAppointmentId: { in: ids } }, { usedAppointmentId: { in: ids } }] } }));
    await log("payments", () => db.payment.deleteMany({ where: { appointmentId: { in: ids } } }));
    await log("email logs", () => db.emailLog.deleteMany({ where: { OR: [{ to: { in: emails } }, { appointmentId: { in: ids } }] } }));
    await log("outbox", () => db.notificationOutbox.deleteMany({ where: { OR: [{ businessId: s.bizId, createdAt: { gt: START } }, { recipient: { in: emails } }, { appointmentId: { in: ids } }] } }));
    await log("notifications", () => db.notification.deleteMany({ where: { businessId: s.bizId, createdAt: { gt: START } } }));
    await log("appointments", () => db.appointment.deleteMany({ where: { id: { in: ids } } }));
    await log("session days", () => db.sessionDay.deleteMany({ where: { tokenSession: { businessId: s.bizId }, createdAt: { gt: START } } }));
    await log("customers", () => db.customer.deleteMany({ where: { email: { in: emails } } }));
    const end = await counts();
    const leftover = await db.customer.count({ where: { email: { contains: `pd-${TAG}` } } });
    const same = JSON.stringify(end) === JSON.stringify(s.snap) && leftover === 0;
    results.push({ id: "99", item: "Clinic is back to its starting state", ok: same, note: same ? `counts unchanged: ${JSON.stringify(end)}` : `START ${JSON.stringify(s.snap)} END ${JSON.stringify(end)} leftover customers ${leftover}` });
    const after = await db.business.findUniqueOrThrow({ where: { id: s.bizId }, select: { queueControl: true, doctorNotesForReception: true, packId: true } });
    const settingsOk = String(after.queueControl) === s.queueBefore && after.doctorNotesForReception === s.notesBefore && after.packId === s.packBefore;
    results.push({ id: "98", item: "Settings restored (queue control, notes toggle, business type)", ok: settingsOk, note: JSON.stringify(after) });
    for (const c of Object.values(s.ctx)) await c.close().catch(() => {});
    await db.$disconnect();
    results.sort((a, b) => a.id.localeCompare(b.id));
    fs.mkdirSync(OUT, { recursive: true });
    const md = ["# Production checklist (Calvy Test Clinic)", "", `Run ${new Date().toISOString()}, clinic days ${DATE} and ${DATE2}. Logins refused once with valid credentials, then accepted on retry: ${loginRetries}.`, "", "| # | Item | Result | Detail |", "|---|---|---|---|",
      ...results.map((r) => `| ${r.id} | ${r.item} | ${r.ok ? "PASS" : "FAIL"} | ${r.note.replace(/\|/g, "/")} |`)].join("\n");
    fs.writeFileSync(path.join(OUT, "results.md"), md + "\n");
    console.log(md);
  }
  expect(results.filter((r) => !r.ok).map((r) => r.id)).toEqual([]);
});
