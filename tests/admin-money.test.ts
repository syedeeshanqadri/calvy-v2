import { describe, it, expect, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({ payments: [] as any[], invoices: [] as any[], firsts: [] as any[], lastWhere: {} as any }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: { findMany: vi.fn(async (a: any) => { h.lastWhere = a.where; return h.payments; }) },
    subscriptionInvoice: { findMany: vi.fn(async (a: any) => (a.distinct ? h.firsts : h.invoices)) },
  },
}));

import { csvCell, formatMoney, gatewayLink, groupByCurrency, istDayStart, istMonth, istStamp, lastFour, maskName, monthlyNet, adminPayStatus, summarise, tileValue, toCsv, type MoneyRow } from "@/lib/admin/money";
import { invoiceMode, paymentMode } from "@/lib/payments/mode";
import { loadPayments } from "@/lib/admin/paymentsList";

const at = (iso: string) => new Date(iso);
const row = (kind: MoneyRow["kind"], currency: string, mode: MoneyRow["mode"], amountMinor: number, when = "2026-12-05T06:00:00Z"): MoneyRow => ({ kind, currency, mode, amountMinor, at: at(when) });

describe("currency symbols come from the record's currency", () => {
  it("INR -> ₹, USD -> $, never swapped", () => {
    expect(formatMoney(1000, "INR")).toBe("₹10");
    expect(formatMoney(34900, "INR")).toBe("₹349");
    expect(formatMoney(600, "USD")).toBe("$6");
    expect(formatMoney(1050, "usd")).toBe("$10.50");
    expect(formatMoney(1000, "GBP")).toBe("£10");
  });
  it("no admin page hardcodes a dollar sign in front of an amount", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(tsx|ts)$/.test(n)) files.push(p); } };
    walk("app/admin"); walk("components/admin");
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/`\$\$\{|>\s*\$\{|["'`]\$["'`]|\$\{[^}]+\}\.toFixed|>\$[0-9{]/);
    }
  });
});

describe("Calvy revenue: live / sandbox split, per currency, never mixed", () => {
  const rows = [
    row("FEE", "INR", "LIVE", 1000), row("FEE", "INR", "LIVE", 1000), row("FEE", "INR", "SANDBOX", 1000),
    row("PLAN", "INR", "LIVE", 34900), row("PLAN", "USD", "LIVE", 600), row("PLAN", "USD", "SANDBOX", 1200),
    row("REFUND", "INR", "LIVE", -1000), row("REFUND", "USD", "SANDBOX", -600),
  ];
  const s = summarise(rows);
  const inr = s.find((x) => x.currency === "INR")!, usd = s.find((x) => x.currency === "USD")!;
  it("INR and USD are separate buckets (INR first)", () => {
    expect(s.map((x) => x.currency)).toEqual(["INR", "USD"]);
    expect(inr.fees).toEqual({ live: 2000, sandbox: 1000 });
    expect(inr.plans).toEqual({ live: 34900, sandbox: 0 });
    expect(usd.plans).toEqual({ live: 600, sandbox: 1200 });
  });
  it("refunds are negative and net = fees + plans + refunds, per mode", () => {
    expect(inr.refunds).toEqual({ live: -1000, sandbox: 0 });
    expect(inr.net).toEqual({ live: 2000 + 34900 - 1000, sandbox: 1000 });
    expect(usd.net).toEqual({ live: 600, sandbox: 1200 - 600 });
  });
  it("the default view is LIVE only; the toggle adds the sandbox figure beside it, never into it", () => {
    expect(tileValue(inr.net, "INR", false)).toEqual({ main: "₹359", sandbox: null });
    expect(tileValue(inr.net, "INR", true)).toEqual({ main: "₹359", sandbox: "₹10" });
  });
  it("monthly net per currency, live by default, in India months", () => {
    const m = monthlyNet(rows, false, at("2026-12-20T00:00:00Z"));
    expect(m.INR.at(-1)).toEqual({ month: "2026-12", netMinor: 35900 });
    expect(m.USD.at(-1)).toEqual({ month: "2026-12", netMinor: 600 });
    expect(m.INR).toHaveLength(6);
    expect(monthlyNet(rows, true, at("2026-12-20T00:00:00Z")).USD.at(-1)?.netMinor).toBe(600 + 1200 - 600);
  });
  it("a payment just after midnight IST belongs to the IST month, not the UTC one", () => {
    expect(istMonth(at("2026-11-30T19:00:00Z"))).toBe("2026-12");
    expect(istStamp(at("2026-12-11T08:35:00Z"))).toBe("11 Dec 2026, 14:05 IST");
    expect(istDayStart("2026-12-11")?.toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(istDayStart("nope")).toBeNull();
  });
});

describe("bookings value (GMV) is grouped by currency", () => {
  it("never sums ₹ and $ together", () => {
    const g = groupByCurrency([{ currency: "USD", amount: 85 }, { currency: "INR", amount: 500 }, { currency: "usd", amount: 15 }, { currency: "INR", amount: 250 }]);
    expect(g).toEqual([{ currency: "INR", total: 750, count: 2 }, { currency: "USD", total: 100, count: 2 }]);
  });
});

describe("the Payments list helpers", () => {
  it("masks the name and shows only the last four digits of the phone", () => {
    expect(maskName("Asha Kapoor")).toBe("A**a K****r");
    expect(maskName("Al")).toBe("A*");
    expect(maskName("")).toBe("—");
    expect(lastFour("+91 98765 43210")).toBe("•••• 3210");
    expect(lastFour("12")).toBe("—");
    expect(`${maskName("Asha Kapoor")} ${lastFour("+91 98765 43210")}`).not.toMatch(/Asha|Kapoor|9876/);
  });
  it("status words", () => {
    expect(["PAID", "FAILED", "EXPIRED", "CREATED", "REFUNDED", "PARTIALLY_REFUNDED"].map(adminPayStatus)).toEqual(["paid", "failed", "failed", "pending", "refunded", "refunded"]);
  });
  it("links Razorpay payments to the dashboard; Cashfree ids are copy-only", () => {
    expect(gatewayLink("Razorpay", "pay_ABC123", "LIVE")).toBe("https://dashboard.razorpay.com/app/payments/pay_ABC123");
    expect(gatewayLink("Razorpay", "order_ABC123", "LIVE")).toBe("https://dashboard.razorpay.com/app/orders/order_ABC123");
    expect(gatewayLink("Cashfree", "calvy_x", "LIVE")).toBeNull();
  });
  it("CSV cells are quoted and a formula start is defused", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell("+91")).toBe(`"'+91"`);
    expect(toCsv(["a", "b"], [[1, "x,y"]])).toBe('"a","b"\r\n"1","x,y"\r\n');
  });
});

describe("mode stamping", () => {
  it("Cashfree is LIVE only when CASHFREE_ENV is exactly production; the mock and a sandbox are SANDBOX", () => {
    expect(paymentMode("CASHFREE", null, { CASHFREE_ENV: "production" })).toBe("LIVE");
    expect(paymentMode("CASHFREE", null, { CASHFREE_ENV: "sandbox" })).toBe("SANDBOX");
    expect(paymentMode("CASHFREE", null, {})).toBe("SANDBOX");
    expect(paymentMode("MOCK", null, { CASHFREE_ENV: "production" })).toBe("SANDBOX");
    expect(paymentMode("RAZORPAY", { mode: "LIVE" }, {})).toBe("LIVE");
    expect(paymentMode("RAZORPAY", { mode: "TEST" }, {})).toBe("SANDBOX");
  });
  it("plan invoices: Cashfree by CASHFREE_ENV, Razorpay by the key prefix", () => {
    expect(invoiceMode("CASHFREE", { CASHFREE_ENV: "production" })).toBe("LIVE");
    expect(invoiceMode("CASHFREE", { CASHFREE_ENV: "sandbox" })).toBe("SANDBOX");
    expect(invoiceMode("RAZORPAY", { RAZORPAY_KEY_ID: "rzp_live_abc" })).toBe("LIVE");
    expect(invoiceMode("RAZORPAY", { RAZORPAY_KEY_ID: "rzp_test_abc" })).toBe("SANDBOX");
  });
});

describe("loadPayments", () => {
  const pay = (over: any = {}) => ({ id: "p1", createdAt: at("2026-12-10T10:00:00Z"), amountMinor: 1000, refundedMinor: 0, currency: "INR", status: "PAID", mode: "LIVE", provider: "CASHFREE", paymentRef: null, gatewayRef: null, providerOrderId: "calvy_a_b", businessId: "b1", business: { name: "Glow" }, appointment: { client: { name: "Asha Kapoor", phone: "+919876543210" } }, ...over });
  const inv = (id: string, subscriptionId: string, over: any = {}) => ({ id, subscriptionId, issuedAt: at("2026-12-09T10:00:00Z"), amountMinor: 34900, refundedMinor: 0, currency: "INR", mode: "LIVE", paymentKey: `pk_${id}`, number: `INV-${id}`, businessId: "b1", business: { name: "Glow", phone: "+919876543210", owner: { name: "Asha Kapoor" } }, subscription: { gateway: "CASHFREE" }, ...over });

  it("lists Calvy's own booking fees (never a business gateway's) with masked customers, and tells a first plan payment from a renewal", async () => {
    h.payments = [pay()];
    h.invoices = [inv("i2", "s1", { issuedAt: at("2026-12-09T10:00:00Z") }), inv("i1", "s1", { issuedAt: at("2026-11-09T10:00:00Z") }), inv("i3", "s2", { currency: "USD", amountMinor: 600, subscription: { gateway: "RAZORPAY" }, paymentKey: "pay_XYZ" })];
    h.firsts = [{ id: "i1" }, { id: "i3" }];
    const rows = await loadPayments({});
    expect(h.lastWhere.gatewayId).toBeNull(); // only Calvy's own payments
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by["fee:p1"]).toMatchObject({ type: "fee", gateway: "Cashfree", customer: "A**a K****r", phoneLast4: "•••• 3210", status: "paid", mode: "LIVE", currency: "INR" });
    expect(by["inv:i1"].type).toBe("plan");
    expect(by["inv:i2"].type).toBe("renewal");
    expect(by["inv:i3"]).toMatchObject({ gateway: "Razorpay", currency: "USD", ref: "pay_XYZ" });
    expect(rows.map((r) => r.at.getTime())).toEqual([...rows.map((r) => r.at.getTime())].sort((a, b) => b - a));
  });
  it("names the gateway that took each fee, with Razorpay's own ids", async () => {
    h.payments = [
      pay({ id: "paid", provider: "RAZORPAY", paymentRef: "pay_Q1", gatewayRef: "order_Q1" }),
      pay({ id: "open", provider: "RAZORPAY", status: "CREATED", gatewayRef: "order_Q2" }),
      pay({ id: "old" }),
    ];
    h.invoices = []; h.firsts = [];
    const by = Object.fromEntries((await loadPayments({ type: "fee" })).map((r) => [r.key, r]));
    expect(by["fee:paid"]).toMatchObject({ gateway: "Razorpay", ref: "pay_Q1" });
    expect(by["fee:open"]).toMatchObject({ gateway: "Razorpay", ref: "order_Q2", status: "pending" });
    expect(by["fee:old"]).toMatchObject({ gateway: "Cashfree", ref: "calvy_a_b" });
  });
  it("filters by type, status and mode; a refunded invoice shows as refunded", async () => {
    h.payments = [pay({ id: "p2", status: "REFUNDED", refundedMinor: 1000 })];
    h.invoices = [inv("i1", "s1", { refundedMinor: 34900 })];
    h.firsts = [{ id: "i1" }];
    expect((await loadPayments({ type: "plan" })).map((r) => r.key)).toEqual(["inv:i1"]);
    expect((await loadPayments({ type: "fee" })).map((r) => r.key)).toEqual(["fee:p2"]);
    expect((await loadPayments({ status: "refunded" })).every((r) => r.status === "refunded")).toBe(true);
    expect((await loadPayments({ status: "failed" })).filter((r) => r.type !== "fee")).toEqual([]); // plan payments exist only once paid
    await loadPayments({ mode: "live" });
    expect(h.lastWhere.mode).toBe("LIVE");
    await loadPayments({ from: "2026-12-01", to: "2026-12-10" });
    expect(h.lastWhere.createdAt.gte.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(h.lastWhere.createdAt.lt.toISOString()).toBe("2026-12-10T18:30:00.000Z"); // the "to" day is included
  });
});
