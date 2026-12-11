// The first period of an India plan on Razorpay, taken as a ONE-OFF ORDER (hosted checkout, UPI first), before the owner authorises the mandate that
// starts at the end of that period. Small on purpose: create the order, and ask Razorpay which payment (if any) captured it. Nothing here is believed
// from the browser. Test keys only may be pointed at a stand-in server (RAZORPAY_API_URL, the e2e suite).
import { razorpayConfig, RazorpayApiError, type RazorpayConfig } from "@/lib/subscriptions/razorpay";

const BASE = "https://api.razorpay.com/v1";

export interface PlanOrderPayment { id: string; orderId: string | null; amountMinor: number; currency: string; status: string; method: string | null }

async function call(cfg: RazorpayConfig, method: "GET" | "POST", path: string, body?: unknown, fetchImpl: typeof fetch = fetch): Promise<any> {
  const res = await fetchImpl(`${cfg.apiBaseUrl ?? BASE}${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64")}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new RazorpayApiError(res.status, json?.error?.code ?? null, String(json?.error?.description ?? res.statusText ?? "request failed"));
  return json;
}

const cfgOrThrow = () => { const c = razorpayConfig(); if (!c.ok) throw new Error("Razorpay is not configured"); return c.config; };

/** Create the order for the first period. `receipt` is at most 40 characters at Razorpay; the subscription id travels in the notes. */
export async function createPlanOrder(i: { amountMinor: number; currency: string; receipt: string; notes: Record<string, string> }, cfg: RazorpayConfig = cfgOrThrow(), fetchImpl?: typeof fetch): Promise<{ id: string }> {
  const r = await call(cfg, "POST", "/orders", { amount: Math.round(i.amountMinor), currency: i.currency.toUpperCase(), receipt: i.receipt.slice(-40), notes: i.notes, payment: { capture: "automatic" } }, fetchImpl);
  return { id: String(r.id) };
}

const asPayment = (p: any): PlanOrderPayment => ({ id: String(p.id), orderId: p.order_id ?? null, amountMinor: Number(p.amount), currency: String(p.currency ?? "").toUpperCase(), status: String(p.status ?? ""), method: p.method ?? null });

/** The captured payment of an order, read from Razorpay, or null when it is not paid (yet). */
export async function capturedPaymentOfOrder(orderId: string, cfg: RazorpayConfig = cfgOrThrow(), fetchImpl?: typeof fetch): Promise<PlanOrderPayment | null> {
  const j = await call(cfg, "GET", `/orders/${encodeURIComponent(orderId)}/payments`, undefined, fetchImpl);
  const items: any[] = Array.isArray(j?.items) ? j.items : [];
  const hit = items.map(asPayment).find((p) => p.status === "captured");
  return hit ?? null;
}

/** One payment by id (the checkout callback names it; its status, amount and order come from Razorpay, not the browser). */
export async function fetchPlanPayment(paymentId: string, cfg: RazorpayConfig = cfgOrThrow(), fetchImpl?: typeof fetch): Promise<PlanOrderPayment | null> {
  try { return asPayment(await call(cfg, "GET", `/payments/${encodeURIComponent(paymentId)}`, undefined, fetchImpl)); } catch { return null; }
}
