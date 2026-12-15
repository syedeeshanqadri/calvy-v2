"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { formatCurrencyAmount } from "@/lib/currency";
import { loadPaymentScript, notStarted } from "@/lib/loadPaymentScript";
import { OnboardingFrame } from "@/components/onboarding/OnboardingFrame";
import { useLaunchLocks } from "@/lib/useLaunchLocks";
import { PAYMENTS_BEING_SET_UP } from "@/lib/onboardingUpgrade";
import { planNameIn } from "@/lib/planCopy";
import { VerifyCodeBox } from "@/components/auth/VerifyCodeBox";

type Interval = "MONTHLY" | "YEARLY";
export interface BillingData {
  /** The owner's sign-in email and whether it is verified: an unverified owner verifies inline (6-digit code) before any checkout opens. */
  verify: { email: string; verified: boolean };
  isIndia: boolean;
  /** Who bills this business: Cashfree (India, rupees) or Razorpay (international, dollars). */
  gateway: "CASHFREE" | "RAZORPAY";
  currency: string;
  /** International billing is switched on (flag and keys). */
  intlOn: boolean;
  /** Razorpay: recurring card billing, or the payment-link fallback; and the open link to pay. */
  billingMode: "RECURRING" | "LINKS" | null;
  renewalLinkUrl: string | null;
  paymentsOn: boolean;
  /** A message from the mandate form when it could not start (no-JavaScript path). */
  mandateError: string | null;
  /** Back from approving auto-renew on Razorpay's own page (the waiting page sent the owner here). */
  mandateDone: boolean;
  /** Who bills the subscription the owner already has (it can still be Cashfree for one created before the move to Razorpay). */
  subscriptionGateway: "CASHFREE" | "RAZORPAY";
  /** India on Razorpay: "finish" = first period running but auto-renew not authorised; "change" = a lower plan needs its own new mandate. */
  mandateReason: "finish" | "change" | null;
  planId: string;
  planLabel: string;
  override: { planLabel: string; until: string | null } | null;
  returnState: string | null;
  /** From ?plan=pro|business (the onboarding link): open that plan's price panel on arrival. */
  preselectPlan: "professional" | "business" | null;
  subscription: { state: string; planId: string; planLabel: string; interval: string; amountMinor: number; periodEnd: string | null; method: string | null; pendingPlanId: string | null; pendingPlanLabel: string | null; pendingInterval: string | null; graceUntil: string | null; endedReason: string | null } | null;
  plans: { id: "professional" | "business"; name: string; blurb: string; features: string[]; prices: Record<Interval, number> }[];
  invoices: { id: string; number: string; kind: string; issuedAt: string; amountMinor: number; planLabel: string; interval: string }[];
  extraAuthPlans: string[];
  /** Set when Billing is the final step of onboarding: the plan the owner picked, and whether a paid plan is already active. */
  onboarding: { plan: "professional" | "business" | null; paid: boolean } | null;
}
interface Quote { kind: string; twoStep?: boolean; grossMinor: number; creditMinor: number; couponMinor?: number; coupon?: { code: string; name: string } | null; couponError?: string | null; dueMinor: number; mandate: { needsExtraAuth: boolean; note: string | null } }

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");
const card = "bg-white rounded-2xl border border-[#e8e6e0] p-5";
const btn = "h-10 px-4 rounded-xl text-sm font-semibold disabled:opacity-50";
const CASHFREE_SDK = "https://sdk.cashfree.com/js/v3/cashfree.js";
const RAZORPAY_SDK = "https://checkout.razorpay.com/v1/checkout.js";
interface RzpResponse { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }
type RazorpayCtor = new (o: { key: string; subscription_id: string; name: string; description: string; handler: (r: RzpResponse) => void; modal?: { ondismiss?: () => void }; config?: unknown }) => { open(): void };
/** UPI first for rupee plans (Razorpay shows UPI Autopay there when the account has it); every other method it offers stays available. */
const UPI_FIRST = { display: { blocks: { upi: { name: "Pay with UPI", instruments: [{ method: "upi" }] } }, sequence: ["block.upi"], preferences: { show_default_blocks: true } } };

type CashfreeFactory = (o: { mode: "sandbox" | "production" }) => { subscriptionsCheckout(o: { subsSessionId: string; redirectTarget: "_self" }): Promise<unknown> };
export default function BillingClient({ data }: { data: BillingData }) {
  const rs = (minor: number) => formatCurrencyAmount(minor / 100, data.currency);
  const rzp = data.gateway === "RAZORPAY";
  const inr = data.isIndia;
  const twoStepNote = (due: number, iv: Interval) => due > 0
    ? `Step 1: pay ${rs(due)} for your first ${iv === "YEARLY" ? "year" : "month"}. Step 2: set up auto-renew (₹5 verification, refunded).`
    : `Step 1: nothing to pay, your code covers your first ${iv === "YEARLY" ? "year" : "month"}. Step 2: set up auto-renew (₹5 verification, refunded).`;
  const router = useRouter();
  const [interval, setIntervalChoice] = useState<Interval>(data.subscription?.interval === "YEARLY" ? "YEARLY" : "MONTHLY");
  const [pick, setPick] = useState<{ planId: "professional" | "business"; interval: Interval } | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [method, setMethod] = useState<"upi_card" | "enach">("upi_card");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(data.verify.verified);
  const [askVerify, setAskVerify] = useState<{ planId: "professional" | "business"; code: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(data.mandateDone ? "Your plan is active and auto-renew is set up. Thank you!" : data.returnState === "activated" ? "Your plan is active. Thank you!" : data.returnState === "authorised" ? "Payment method set up. Your first payment is being collected." : data.returnState === "pending" ? "We are waiting for your bank to confirm. This page updates when it does." : data.returnState === "failed" ? "The payment was not completed. You have not been charged." : "");
  const sub = data.subscription && data.subscription.state !== "ENDED" ? data.subscription : null;
  const locks = useLaunchLocks();
  /** Launch lock: Premium is "Coming soon" for anyone without a running subscription (the server refuses the checkout too). */
  const closedFor = (_planId: string) => locks.premiumClosed && !sub;

  async function openQuote(planId: "professional" | "business", withCode = "", verifiedNow = false) {
    // Paying needs a verified email: ask for the 6-digit code right here first, then carry on with the same plan (the box calls back with verifiedNow).
    if (!verified && !verifiedNow) { setError(""); setAskVerify({ planId, code: withCode }); return; }
    setError(""); setBusy(true);
    try {
      const res = await fetch(`/api/subscriptions/quote?planId=${planId}&interval=${interval}${withCode ? `&coupon=${encodeURIComponent(withCode)}` : ""}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Could not load the price."); return; }
      setPick({ planId, interval }); setQuote(json); if (!withCode) setCode("");
    } finally { setBusy(false); }
  }

  // Arriving from onboarding with ?plan=: open the same price panel the plan button opens. Nothing is charged until the owner confirms in it.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || !data.paymentsOn || !data.preselectPlan || data.planId === data.preselectPlan || (data.subscription && data.subscription.state !== "ENDED")) return;
    preselected.current = true;
    void openQuote(data.preselectPlan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function post(path: string, body: object) {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, json: await res.json().catch(() => ({})) as Record<string, any> };
  }

  async function pay() {
    if (!pick) return;
    if (!verified) { setAskVerify({ planId: pick.planId, code: "" }); return; }
    setBusy(true); setError("");
    try {
      const r = await post("/api/subscriptions/checkout", { ...pick, method, ...(quote?.coupon ? { couponCode: code } : {}) });
      if (!r.ok) { setError(r.json.error ?? "Could not start the payment."); return; }
      if (r.json.gateway === "RAZORPAY") {
        // The fallback: Razorpay would not do recurring for this card or currency, so the plan is paid by link each period.
        if (r.json.mode === "LINKS") { window.location.href = r.json.url; return; }
        // India, discounted first period: step 1 is the plain hosted payment page (works with blockers on); the mandate comes after it.
        if (r.json.mode === "ORDER") { window.location.href = r.json.payUrl; return; }
        await openRazorpay(r.json.keyId, r.json.razorpaySubscriptionId, "Calvy plan", r.json.shortUrl);
        return;
      }
      await loadPaymentScript(CASHFREE_SDK, "Cashfree");
      const factory = (window as unknown as { Cashfree?: CashfreeFactory }).Cashfree;
      if (!factory) throw notStarted("Cashfree", CASHFREE_SDK);
      await factory({ mode: r.json.env }).subscriptionsCheckout({ subsSessionId: r.json.sessionId, redirectTarget: "_self" });
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  /** Razorpay Checkout for a subscription (or a replacement card). On success the server verifies the signature and activates the plan at once. */
  async function openRazorpay(keyId: string, subscriptionId: string, description: string, shortUrl?: string | null) {
    // A blocked checkout script (Brave Shields, an ad blocker) must never strand the owner: Razorpay's own hosted page for the same subscription is a plain link.
    try { await loadPaymentScript(RAZORPAY_SDK, "Razorpay"); } catch (e) { if (shortUrl) { window.location.href = `/dashboard/billing/approve?id=${encodeURIComponent(subscriptionId)}`; return; } throw e; }
    const Ctor = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
    if (!Ctor) { if (shortUrl) { window.location.href = `/dashboard/billing/approve?id=${encodeURIComponent(subscriptionId)}`; return; } throw notStarted("Razorpay", RAZORPAY_SDK); }
    new Ctor({
      key: keyId, subscription_id: subscriptionId, name: "Calvy", description, ...(inr ? { config: UPI_FIRST } : {}),
      handler: async (resp) => {
        await post("/api/subscriptions/razorpay/confirm", { paymentId: resp.razorpay_payment_id, razorpaySubscriptionId: resp.razorpay_subscription_id, signature: resp.razorpay_signature });
        setNotice("Thank you. Your payment went through; your plan updates in a moment.");
        setPick(null); setQuote(null); router.refresh();
      },
    }).open();
  }

  async function updateCard() {
    setBusy(true); setError("");
    try {
      const r = await post("/api/subscriptions/card", {});
      if (!r.ok) { setError(r.json.error ?? "Could not start the card update."); return; }
      await openRazorpay(r.json.keyId, r.json.razorpaySubscriptionId, "Update your card", r.json.shortUrl);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  /** India, auto-renew: ask for the mandate and open Razorpay's window. Without JavaScript (or with it blocked) the same button is a plain form post that lands on Razorpay's own page. */
  async function setUpAutoRenew(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/subscriptions/mandate", { method: "POST", headers: { Accept: "application/json" } });
      const json = await res.json().catch(() => ({})) as Record<string, any>;
      if (!res.ok) { setError(json.error ?? "Could not start the set-up."); return; }
      await openRazorpay(json.keyId, json.razorpaySubscriptionId, "Set up auto-renew", json.shortUrl);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function change(action: "cancel" | "downgrade" | "undo", planId?: string, iv?: Interval) {
    setBusy(true); setError("");
    try {
      const r = await post("/api/subscriptions/change", { action, ...(planId ? { planId } : {}), ...(iv ? { interval: iv } : {}) });
      if (!r.ok) { setError(r.json.error ?? "Could not save the change."); return; }
      setPick(null); setQuote(null);
      setNotice(action === "undo" ? "The scheduled change was removed." : "Done. It takes effect at the end of your billing period.");
      router.refresh();
    } finally { setBusy(false); }
  }

  const checkoutSection = pick && quote ? (
      <section className={`${card} space-y-3`} aria-label="Checkout">
        <h2 className="font-syne font-bold text-lg">{quote.kind === "downgrade" ? "Change at the end of your period" : "Checkout"}</h2>
        <p className="text-sm">{data.plans.find((p) => p.id === pick.planId)?.name} · {pick.interval === "YEARLY" ? "yearly" : "monthly"}</p>
        {quote.kind === "downgrade" ? (
          <>
            <p className="text-sm text-[#3d3d4d]">Your plan changes at the end of the period you already paid for. Until then you keep everything. Nothing is charged now.</p>
            <button type="button" disabled={busy} onClick={() => change("downgrade", pick.planId, pick.interval)} className={`${btn} bg-[#0f0f1a] text-white`}>Schedule the change</button>
          </>
        ) : (
          <>
            <dl className="text-sm space-y-1">
              <div className="flex justify-between"><dt>Plan price{inr ? " (GST included)" : ""}</dt><dd>{rs(quote.grossMinor)}</dd></div>
              {quote.creditMinor > 0 && <div className="flex justify-between text-emerald-700"><dt>Credit for the unused part of your current plan</dt><dd>- {rs(quote.creditMinor)}</dd></div>}
              {!!quote.couponMinor && <div className="flex justify-between text-emerald-700"><dt>Coupon {quote.coupon?.code} (−{rs(quote.couponMinor)})</dt><dd>- {rs(quote.couponMinor)}</dd></div>}
              <div className="flex justify-between font-bold border-t border-[#e8e6e0] pt-1"><dt>{quote.twoStep ? "Step 1, due now" : "Due now"}</dt><dd>{rs(quote.dueMinor)}</dd></div>
            </dl>
            <form method="post" action="/api/form/needs-js" className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void openQuote(pick.planId, code.trim()); }}>
              <input value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} placeholder="Coupon code" aria-label="Coupon code" className="h-10 rounded-xl border border-[#e8e6e0] px-3 text-sm uppercase" />
              <button type="submit" disabled={busy || !code.trim()} className={`${btn} border border-[#e8e6e0]`}>Apply</button>
              {quote.couponError && <span role="alert" className="text-xs text-red-700">{quote.couponError}</span>}
            </form>
            {quote.twoStep
              ? <p data-testid="two-step-note" className="text-sm rounded-lg bg-sky-50 text-[#0f0f1a] px-3 py-2">{twoStepNote(quote.dueMinor, pick.interval)} After that, {rs(quote.grossMinor)} is charged every {pick.interval === "YEARLY" ? "year" : "month"} automatically. Cancel any time; you keep access to the end of the period.</p>
              : <p className="text-xs text-[#6b6b80]">Your plan starts now. A coupon takes money off the first payment only. After this, {rs(quote.grossMinor)} is charged every {pick.interval === "YEARLY" ? "year" : "month"} {inr ? "automatically" : "to your card"}. Cancel any time; you keep access to the end of the period.</p>}
            {!rzp && <fieldset className="flex flex-wrap gap-2" aria-label="Payment method">
              <button type="button" onClick={() => setMethod("upi_card")} aria-pressed={method === "upi_card"} className={`${btn} border ${method === "upi_card" ? "border-[#0f0f1a] bg-[#f6f5f1]" : "border-[#e8e6e0]"}`}>UPI Autopay or card</button>
              <button type="button" onClick={() => setMethod("enach")} aria-pressed={method === "enach"} className={`${btn} border ${method === "enach" ? "border-[#0f0f1a] bg-[#f6f5f1]" : "border-[#e8e6e0]"}`}>Bank e-mandate</button>
            </fieldset>}
            {!rzp && method === "enach" && <p className="text-xs text-[#6b6b80]">With a bank e-mandate nothing is taken while you set it up; the first payment is collected a day later.</p>}
            {quote.mandate.note && <p className="text-xs rounded-lg bg-amber-50 text-amber-900 px-3 py-2">{quote.mandate.note}</p>}
            <button type="button" disabled={busy} onClick={pay} className={`${btn} bg-[#0f0f1a] text-white`}>{busy ? "Opening…" : quote.twoStep && quote.dueMinor === 0 ? "Set up auto-renew and start" : quote.twoStep ? `Pay ${rs(quote.dueMinor)} (step 1 of 2)` : `Pay ${!rzp && method === "enach" ? "later" : rs(quote.dueMinor)} and start`}</button>
          </>
        )}
        <button type="button" onClick={() => { setPick(null); setQuote(null); setDeclined(true); }} className="text-sm underline text-[#6b6b80] ml-3">Cancel</button>
      </section>
  ) : null;
  const ob = data.onboarding;
  const [declined, setDeclined] = useState(false); // onboarding mode: the owner backed out of the checkout
  const liveHref = "/onboarding/live";

  const verifyBlock = askVerify && !verified ? (
    <div data-testid="verify-inline" className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3">
      <p className="text-sm font-semibold text-[#0f0f1a]">First, verify your email</p>
      <p className="text-sm text-[#3d3d4d] mt-0.5 mb-3">Paying for {planNameIn(askVerify.planId, data.currency)} needs a verified email. We will send a 6-digit code to {data.verify.email}. You stay on this page, and the checkout opens right after.</p>
      <VerifyCodeBox email={data.verify.email} tone="plain" onVerified={() => { const a = askVerify; setVerified(true); setAskVerify(null); void openQuote(a.planId, a.code, true); }} />
    </div>
  ) : null;

  if (ob) {
    const activated = ob.paid || data.returnState === "activated";
    const waiting = !activated && (data.returnState === "authorised" || data.returnState === "pending");
    const failed = !activated && !waiting && (data.returnState === "failed" || declined);
    const unavailable = !activated && !waiting && !failed && (!data.paymentsOn || (!data.isIndia && !data.intlOn));
    const chosen = ob.plan ? planNameIn(ob.plan, data.currency) : "your plan";
    const tryAgain = () => { setDeclined(false); setError(""); if (data.returnState) router.replace(`/dashboard/billing?plan=${ob.plan === "business" ? "business" : "pro"}&from=onboarding`); else if (ob.plan) void openQuote(ob.plan); };
    const freeBtn = "block w-full min-h-11 text-sm text-[#6b6b80] hover:text-[#0f0f1a]";
    return (
      <OnboardingFrame title={activated ? `Welcome to ${data.planLabel} 🎉` : failed ? "Payment didn't go through" : unavailable ? "Plan payments" : `Final step: Activate ${chosen}`} back={activated || waiting ? undefined : { href: "/onboarding?step=plan", label: "Back to plans" }}>
        <div className="space-y-4">
          {activated && (
            <>
              <p role="status" data-testid="ob-success" className="text-sm rounded-xl bg-emerald-50 text-emerald-800 px-4 py-3">Your {data.planLabel} plan is active. Thank you! Your site is live.</p>
              <a href={liveHref} className="block w-full min-h-11 rounded-xl bg-[#0f0f1a] text-white text-sm font-semibold text-center leading-[2.75rem]">Continue</a>
            </>
          )}
          {waiting && (
            <>
              <p role="status" data-testid="ob-waiting" className="text-sm rounded-xl bg-sky-50 text-[#3d3d4d] px-4 py-3">{data.returnState === "authorised" ? "Payment method set up. Your first payment is being collected, and your plan switches on as soon as it clears." : "We are waiting for your bank to confirm. Your plan switches on as soon as it does."} You can carry on now.</p>
              <a href={liveHref} className="block w-full min-h-11 rounded-xl bg-[#0f0f1a] text-white text-sm font-semibold text-center leading-[2.75rem]">Continue</a>
            </>
          )}
          {failed && (
            <>
              <p role="alert" data-testid="ob-failed" className="text-sm rounded-xl bg-red-50 text-red-700 px-4 py-3">You have not been charged. You can try again, or carry on with Free and upgrade any time. Your site goes live either way.</p>
              <button type="button" onClick={tryAgain} className="w-full min-h-11 rounded-xl bg-[#0f0f1a] text-white text-sm font-semibold">Try again</button>
              <a href={liveHref} data-testid="ob-continue-free" className={`${freeBtn} text-center leading-[2.75rem]`}>Continue on Free for now</a>
            </>
          )}
          {unavailable && (
            <>
              <p role="status" data-testid="ob-unavailable" className="text-sm rounded-xl bg-amber-50 text-amber-900 px-4 py-3">{PAYMENTS_BEING_SET_UP}</p>
              <a href={liveHref} data-testid="ob-continue-free" className="block w-full min-h-11 rounded-xl bg-[#0f0f1a] text-white text-sm font-semibold text-center leading-[2.75rem]">Continue on Free for now</a>
            </>
          )}
          {!activated && !waiting && !failed && !unavailable && (
            <>
              {error && <p role="alert" className="text-sm rounded-xl bg-red-50 text-red-700 px-3 py-2">{error}</p>}
              <div role="group" aria-label="Billing period" className="flex gap-1 bg-[#f6f5f1] rounded-xl p-1 w-fit">
                {(["MONTHLY", "YEARLY"] as const).map((i) => <button key={i} type="button" onClick={() => { setIntervalChoice(i); if (ob.plan) void openQuote(ob.plan); }} aria-pressed={interval === i} className={`h-9 px-3 rounded-lg text-sm font-semibold ${interval === i ? "bg-white shadow-sm" : "text-[#6b6b80]"}`}>{i === "MONTHLY" ? "Monthly" : "Yearly"}</button>)}
              </div>
              {verifyBlock}
              {checkoutSection ?? (verifyBlock ? null : <p role="status" className="text-sm text-[#6b6b80]">{busy ? "Loading your price…" : "Loading checkout…"}</p>)}
              <a href={liveHref} data-testid="ob-continue-free" className={`${freeBtn} text-center leading-[2.75rem]`}>Continue on Free for now</a>
            </>
          )}
        </div>
      </OnboardingFrame>
    );
  }

  if (!data.isIndia && !data.intlOn) {
    return (
      <DashboardLayout title="Your plan" subtitle="Plan and billing">
        <div className={`${card} max-w-xl space-y-2`}>
          <p className="font-syne font-bold text-xl">{data.planLabel}</p>
          <p className="text-sm text-[#6b6b80]">Paid plans for businesses outside India are coming soon. You can keep using Calvy on your current plan, and we will tell you when upgrades open.</p>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title="Your plan" subtitle="Plan, next bill and invoices">
      <div className="max-w-3xl space-y-5">
        {notice && <p role="status" className="text-sm rounded-xl bg-emerald-50 text-emerald-800 px-3 py-2">{notice}</p>}
        {error && <p role="alert" className="text-sm rounded-xl bg-red-50 text-red-700 px-3 py-2">{error}</p>}
        {data.override && <p className="text-sm rounded-xl bg-amber-50 text-amber-900 px-3 py-2">Your plan is set to {data.override.planLabel} by Calvy support{data.override.until ? ` until ${day(data.override.until)}` : ""}. Subscription changes apply after that.</p>}

        {data.mandateError && <p role="alert" className="text-sm rounded-xl bg-red-50 text-red-700 px-3 py-2">{data.mandateError}</p>}
        {sub && data.mandateReason && (
          <section data-testid="auto-renew-banner" className="rounded-2xl border border-sky-200 bg-sky-50/60 p-5 space-y-2" aria-label="Auto-renew">
            <h2 className="font-syne font-bold text-lg">{data.mandateReason === "finish" ? "Finish setting up auto-renew" : sub.pendingPlanLabel && sub.pendingPlanId !== "free" ? "Approve your new lower payment" : "Approve your new payment method"}</h2>
            <p className="text-sm text-[#3d3d4d]">
              {data.mandateReason === "finish"
                ? `${sub.state === "PENDING" ? "Your first period starts once auto-renew is set up." : `Your first period is paid and running${sub.periodEnd ? ` until ${day(sub.periodEnd)}` : ""}.`} Set up auto-renew (₹5 verification, refunded) so your plan carries on after that. Without it your plan ends${sub.periodEnd ? ` on ${day(sub.periodEnd)}` : ""} and nothing more is charged.`
                : sub.pendingPlanLabel && sub.pendingPlanId !== "free" ? `Your plan changes to ${sub.pendingPlanLabel} at the end of this period. Your bank needs to approve the new, lower amount first (₹5 verification, refunded). If you skip it, your plan stops at the period end instead of renewing.` : "Approve the new payment method (₹5 verification, refunded). Your current one keeps working until you do."}
            </p>
            <form method="post" action="/api/subscriptions/mandate" onSubmit={setUpAutoRenew}>
              <button type="submit" disabled={busy} data-testid="auto-renew-button" className={`${btn} bg-[#0f0f1a] text-white`}>{busy ? "Opening…" : data.mandateReason === "finish" ? "Set up auto-renew" : "Approve new amount"}</button>
            </form>
          </section>
        )}

        <section className={`${card} space-y-2`} aria-label="Current plan">
          <p className="text-sm text-[#6b6b80]">Current plan</p>
          <p className="font-syne font-bold text-2xl">{data.planLabel}</p>
          {sub && (
            <div className="text-sm text-[#3d3d4d] space-y-1">
              <p>{sub.planLabel} · {sub.interval === "YEARLY" ? "yearly" : "monthly"} · {rs(sub.amountMinor)} per {sub.interval === "YEARLY" ? "year" : "month"} {inr ? " (GST included)" : ""}</p>
              {sub.state === "PAST_DUE"
                ? <p className="text-red-700 font-semibold">Your last payment failed. Please {rzp && data.billingMode === "LINKS" ? "pay your renewal link" : inr ? "update your payment method" : "update your card"}. Paid features stay on until {day(sub.graceUntil)}.</p>
                : sub.pendingPlanId === "free"
                  ? <p>Cancelled. You keep your plan until {day(sub.periodEnd)}, then move to Free. You will not be charged again.</p>
                  : <p>Next bill: <strong>{day(sub.periodEnd)}</strong>{sub.pendingPlanLabel ? ` · changes to ${sub.pendingPlanLabel} ${sub.pendingInterval === "YEARLY" ? "yearly" : "monthly"} then` : ""}</p>}
              {sub.method && <p>Payment method: {sub.method}</p>}
              {rzp && !inr && data.billingMode === "LINKS" && <p className="text-xs text-[#6b6b80]">Your plan is paid with a secure payment link each period; we email it to you ahead of time. Your card is not charged automatically.</p>}
            </div>
          )}
          {!sub && data.planId === "free" && <p className="text-sm text-[#6b6b80]">{!inr ? "You're on the Free plan. Paid plans unlock more staff, branding, WhatsApp and payments into your own account." : "You're on the Free plan. You pay Calvy a Rs 10 confirmation fee on online bookings. Paid plans remove that fee and let you take payments straight into your own account."}</p>}
          {sub && (
            <div className="flex flex-wrap gap-2 pt-2">
              {data.subscriptionGateway === "RAZORPAY" && data.billingMode === "RECURRING" && !data.mandateReason && <button type="button" disabled={busy} onClick={updateCard} className={`${btn} border border-[#e8e6e0]`}>{inr ? "Update payment method" : "Update card"}</button>}
              {rzp && !inr && data.billingMode === "LINKS" && data.renewalLinkUrl && <a href={data.renewalLinkUrl} className={`${btn} bg-[#0f0f1a] text-white inline-flex items-center`}>Pay your renewal</a>}
              {(sub.pendingPlanId) && <button type="button" disabled={busy} onClick={() => change("undo")} className={`${btn} border border-[#e8e6e0]`}>Undo scheduled change</button>}
              {!sub.pendingPlanId && <button type="button" disabled={busy} onClick={() => { if (confirm("Cancel your subscription? You keep your plan until the end of the period you paid for.")) change("cancel"); }} className={`${btn} border border-red-200 text-red-700`}>Cancel subscription</button>}
            </div>
          )}
        </section>

        {data.paymentsOn ? (
          <section aria-label="Plans" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-syne font-bold text-lg">{sub ? "Change plan" : "Choose a plan"}</h2>
              <div role="group" aria-label="Billing period" className="flex gap-1 bg-[#f6f5f1] rounded-xl p-1">
                {(["MONTHLY", "YEARLY"] as const).map((i) => <button key={i} type="button" onClick={() => setIntervalChoice(i)} aria-pressed={interval === i} className={`h-9 px-3 rounded-lg text-sm font-semibold ${interval === i ? "bg-white shadow-sm" : "text-[#6b6b80]"}`}>{i === "MONTHLY" ? "Monthly" : "Yearly"}</button>)}
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              {data.plans.map((p) => {
                const current = sub && sub.planId === p.id && sub.interval === interval;
                return (
                  <div key={p.id} className={`${card} space-y-3 ${current ? "ring-2 ring-[#0f0f1a]" : ""}`}>
                    <p className="font-syne font-bold text-lg">{p.name}</p>
                    <p><span className="text-2xl font-bold">{rs(p.prices[interval])}</span> <span className="text-sm text-[#6b6b80]">per {interval === "YEARLY" ? "year" : "month"}{inr ? ", GST included" : ""}</span></p>
                    <p className="text-sm text-[#6b6b80]">{p.blurb}</p>
                    <ul className="text-sm text-[#3d3d4d] list-disc pl-5 space-y-0.5">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
                    {closedFor(p.id) ? (
                      <span data-testid={`plan-soon-${p.id}`} aria-disabled="true" className={`${btn} border border-[#e8e6e0] bg-[#f6f5f1] text-[#6b6b80] w-full text-center cursor-not-allowed`}>Coming soon</span>
                    ) : (
                      <button type="button" disabled={busy || !!current} onClick={() => openQuote(p.id)} className={`${btn} bg-[#0f0f1a] text-white w-full`}>{current ? "Your current plan" : sub ? "Switch to this plan" : "Choose this plan"}</button>
                    )}
                  </div>
                );
              })}
            </div>
            {!rzp && data.extraAuthPlans.length > 0 && <p className="text-xs text-[#6b6b80]">Above Rs 15,000 per payment ({data.extraAuthPlans.join(", ")}) your bank asks for an extra authentication on each payment.</p>}
          </section>
        ) : <p role="status" data-testid="billing-unavailable" className="text-sm rounded-xl bg-amber-50 text-amber-900 px-3 py-2">{PAYMENTS_BEING_SET_UP}</p>}

        {verifyBlock}
        {checkoutSection}

        <section className={card} aria-label="Invoices">
          <h2 className="font-syne font-bold text-lg mb-3">Invoices</h2>
          {data.invoices.length === 0 ? <p className="text-sm text-[#6b6b80]">No invoices yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-[#6b6b80]"><th className="py-1 pr-3">Number</th><th className="pr-3">Date</th><th className="pr-3">Plan</th><th className="pr-3 text-right">Amount</th><th /></tr></thead>
                <tbody>{data.invoices.map((i) => (
                  <tr key={i.id} className="border-t border-[#f0ede8]">
                    <td className="py-2 pr-3 font-mono text-xs">{i.number}</td><td className="pr-3">{day(i.issuedAt)}</td><td className="pr-3">{i.planLabel} · {i.interval === "YEARLY" ? "yearly" : "monthly"}</td><td className="pr-3 text-right">{rs(i.amountMinor)}</td>
                    <td className="text-right"><a className="underline" href={`/api/subscriptions/invoices/${i.id}/pdf`}>{i.kind === "TAX_INVOICE" ? "Invoice PDF" : "Receipt PDF"}</a></td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
