// Plan billing through Razorpay: the database side. International = dollars on cards; India = rupees (UPI Autopay, cards, e-mandate), the CURRENCY following the
// business, never the gateway. Cashfree (./service.ts) stays only for subscriptions that already exist there.
// Every money/state change is one transaction under a per-subscription lock and is idempotent on Razorpay's payment id, so a webhook, the
// checkout confirmation and the cron can all report the same payment.
//
//  - First payment: with no discount the subscription starts at once and the card is charged the plan price at authentication. With a coupon or an
//    upgrade credit the FIRST period is the discounted amount, charged at authentication as an add-on, and recurring starts one period later at
//    the full price: one checkout, one card entry (Razorpay: with a future start_at and an upfront add-on, only the add-on is charged at
//    authentication; see docs/razorpay-international.md).
//  - If Razorpay refuses recurring for the currency or card, billing falls back to LINKS mode (a payment link per period plus reminder emails),
//    loudly: logged, shown in Admin -> Billing and emailed to the team. Never silently.
//  - Failed renewals: Razorpay's own retries, then "halted" = past due with a 7-day grace and reminder emails on days 1, 3 and 6; after the grace
//    the business drops to the Free plan's features (data kept; plan enforcement is respected once it is on).
import type { Prisma, Subscription } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { formatCurrencyAmount } from "@/lib/currency";
import { isFeatureEnabled } from "@/lib/flags";
import { formatDateLabel } from "@/lib/time";
import { notify } from "@/lib/notifications/enqueue";
import { regionOf } from "@/lib/payments/region";
import { CouponUnavailableError, redeemForSubscription } from "@/lib/coupons/service";
import { addInterval, dunningDue, indiaPlanBlock, graceEnd, isPaidPlan, planName, planPriceInCurrency, RZP_DUNNING_DAYS, type BillingCurrency, type Interval, type PaidPlanId } from "@/lib/subscriptions/rules";
import { applyInvoiceRefundTotal } from "@/lib/payments/refunds";
import { TX, applySubscriptionState, currentSubscription, firstInvoiceDiscounts, issueInvoice, lock, quoteFor, sendNotice } from "@/lib/subscriptions/service";
import { capturedPaymentOfOrder, createPlanOrder, type PlanOrderPayment } from "@/lib/subscriptions/razorpayOrder";
import {
  RAZORPAY_BILLING_CURRENCY, isRecurringUnsupported, makeRazorpayClient, razorpayConfig, verifyCheckoutSignature,
  type RazorpayClient, type RzpEvent, type RzpPayment,
} from "@/lib/subscriptions/razorpay";

type Db = typeof prisma | Prisma.TransactionClient;

export const TEAM_EMAIL = () => (process.env.CALVY_TEAM_EMAIL ?? "team@calvy.io").trim();
/** A money label in the subscription's own currency (rupees or dollars), never assumed from the gateway. */
const money = (minor: number, currency: string) => formatCurrencyAmount(minor / 100, currency);
const usd = (minor: number) => money(minor, RAZORPAY_BILLING_CURRENCY);
const dateLabel = (d: Date, currency: string = RAZORPAY_BILLING_CURRENCY) => formatDateLabel(d, currency === "INR" ? "Asia/Kolkata" : "UTC");
const unix = (d: Date) => Math.floor(d.getTime() / 1000);
/** What the owner sees as the payment method, from Razorpay's own method name. */
const methodLabel = (m: string | null | undefined): string | null => (m === "upi" ? "UPI Autopay" : m === "emandate" || m === "enach" ? "Bank e-mandate" : m === "card" ? "Card" : m ? m.charAt(0).toUpperCase() + m.slice(1) : null);
const randomId = () => `rzp:${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

// ── Region routing ──
export type BillingGateway = "CASHFREE" | "RAZORPAY";

/** The currency Calvy bills this business in: rupees for India, dollars everywhere else. It follows the business's region, never the gateway. */
export const billingCurrencyOf = (b: { country?: string | null; currency?: string | null }): BillingCurrency => (regionOf(b) === "IN" ? "INR" : "USD");

/**
 * Who collects a NEW plan payment for this business: Razorpay, always (CALVY_INDIA_PLAN_GATEWAY is ignored since step 34). Subscriptions
 * already on Cashfree keep running there (they carry their own gateway).
 */
export const billingGateway = (_b: { country?: string | null; currency?: string | null }, _env: NodeJS.ProcessEnv = process.env): BillingGateway =>
  "RAZORPAY"; // Cashfree is disabled for new plan payments (step 34); subscriptions already on Cashfree carry their own gateway and keep running there.

/** The guard: Razorpay never bills a business in the wrong currency (a non-Indian business in rupees, or an Indian one pinned to Cashfree). */
export function razorpayAllowedFor(b: { country?: string | null; currency?: string | null }, env: NodeJS.ProcessEnv = process.env): { ok: true } | { ok: false; error: string } {
  if (regionOf(b) === "IN") return billingGateway(b, env) === "RAZORPAY" ? { ok: true } : { ok: false, error: "Plan payments for businesses in India go through Cashfree." };
  if ((b.currency ?? "").trim().toUpperCase() === "INR") return { ok: false, error: "Razorpay billing in rupees is for businesses in India." };
  return { ok: true };
}

/** Plan billing on Razorpay is switched on for this business: India always (once the keys are there, checked by the caller); abroad only with the CF_INTL_SUBSCRIPTIONS flag. */
export function planBillingOn(b: { country?: string | null; currency?: string | null }): boolean {
  return regionOf(b) === "IN" ? true : isFeatureEnabled("intlSubscriptions");
}

/** India plan billing is ready: the keys of whichever gateway collects it (Razorpay by default, Cashfree when pinned). */
export function indiaPlansReady(getCashfree: () => unknown): boolean {
  return billingGateway({ currency: "INR" }) === "CASHFREE" ? !!getCashfree() : razorpayConfig().ok;
}

/** International billing is on when the owner switched it on (flag CF_INTL_SUBSCRIPTIONS) and the Razorpay keys are usable here. */
export function intlBillingEnabled(): boolean {
  return isFeatureEnabled("intlSubscriptions") && razorpayConfig().ok;
}

function clientOrNull(): { client: RazorpayClient; keyId: string } | null {
  const c = razorpayConfig();
  return c.ok ? { client: makeRazorpayClient(c.config), keyId: c.config.keyId } : null;
}

// ── Razorpay plans (made once per price, then reused) ──
async function ensurePlan(db: Db, client: RazorpayClient, planId: PaidPlanId, interval: Interval, currency: BillingCurrency = "USD"): Promise<string> {
  const amount = planPriceInCurrency(currency, planId, interval);
  // The USD key keeps its old shape so existing plans are reused; rupee plans carry the currency.
  const key = currency === "USD" ? `rzp.plan.${planId}.${interval}.${amount}` : `rzp.plan.${currency}.${planId}.${interval}.${amount}`;
  const row = await db.appSetting.findUnique({ where: { key } });
  if (row?.value) return row.value;
  const made = await client.createPlan({ period: interval === "YEARLY" ? "yearly" : "monthly", name: `Calvy ${planName(planId, currency)} ${interval === "YEARLY" ? "yearly" : "monthly"}`, amountMinor: amount, currency });
  await db.appSetting.upsert({ where: { key }, create: { key, value: made.id }, update: { value: made.id } });
  return made.id;
}

// ── Checkout ──
type Quote = { grossMinor: number; creditMinor: number; couponMinor: number; dueMinor: number };
export type IntlCheckout =
  | { ok: true; mode: "RECURRING"; subscriptionId: string; razorpaySubscriptionId: string; shortUrl: string | null; keyId: string; quote: Quote }
  | { ok: true; mode: "LINKS"; subscriptionId: string; url: string; quote: Quote }
  /** India, discounted first period: step 1 is a one-off order paid on the hosted page (payUrl); step 2 (the mandate) comes after it. */
  | { ok: true; mode: "ORDER"; subscriptionId: string; payUrl: string; quote: Quote }
  /** India, first period free (a full coupon): only the mandate, which starts at the end of the free period. */
  | { ok: true; mode: "MANDATE"; subscriptionId: string; razorpaySubscriptionId: string; shortUrl: string | null; keyId: string; quote: Quote }
  | { ok: false; status: number; error: string };

const totalCount = (i: Interval) => (i === "YEARLY" ? 10 : 120);
/** The path of the plain-HTML page that takes the first-period order (Brave-safe, see lib/payments/razorpayPayPage.ts). */
export const planPayPath = (subscriptionId: string) => `/pay/plan/${encodeURIComponent(subscriptionId)}`;

/** Start a new plan or an upgrade. India (rupees): a full-price start is one subscription; a coupon or credit makes it two steps. International: dollars, one checkout. */
export async function startIntlCheckout(i: { businessId: string; planId: PaidPlanId; interval: Interval; couponCode?: string | null; now?: Date; deps?: { client: RazorpayClient; keyId: string } | null }): Promise<IntlCheckout> {
  const now = i.now ?? new Date();
  const deps = i.deps === undefined ? clientOrNull() : i.deps;
  const business = await prisma.business.findUnique({ where: { id: i.businessId }, select: { name: true, currency: true, plan: true, email: true, owner: { select: { name: true, email: true } } } });
  if (!business) return { ok: false, status: 404, error: "Business not found." };
  if (!deps || !planBillingOn(business)) return { ok: false, status: 503, error: "Plan payments are not available right now. Please try again later." };
  const guard = razorpayAllowedFor(business);
  if (!guard.ok) return { ok: false, status: 403, error: guard.error };
  const currency = billingCurrencyOf(business);
  const blocked = indiaPlanBlock(currency, i.planId, business.plan);
  if (blocked) return { ok: false, status: 403, error: blocked };
  const email = business.email?.trim() || business.owner?.email;
  if (!email) return { ok: false, status: 400, error: "Add a contact email in Settings first." };

  const q = await quoteFor(i.businessId, i.planId, i.interval, now, i.couponCode, "RAZORPAY", currency);
  if (i.couponCode?.trim() && !q.coupon) return { ok: false, status: 400, error: q.couponError ?? "This code is not valid." };
  if (q.kind === "same") return { ok: false, status: 409, error: "You are already on this plan." };
  if (q.kind === "downgrade" && q.active && q.newAmount <= q.active.amountMinor) return { ok: false, status: 409, error: "A downgrade starts at the end of your billing period. Use Change plan, not checkout." };

  const due = q.quote.dueMinor;
  const discounted = due < q.newAmount;
  const quote: Quote = { grossMinor: q.quote.grossMinor, creditMinor: q.quote.creditMinor, couponMinor: q.quote.couponMinor, dueMinor: due };
  const base = {
    businessId: i.businessId, planId: i.planId, interval: i.interval, state: "PENDING" as const, gateway: "RAZORPAY", currency, method: currency === "INR" ? "upi" : "card",
    amountMinor: q.newAmount, creditMinor: q.quote.creditMinor + q.quote.couponMinor, firstChargeMinor: due, upgradeOfId: q.active?.id ?? null,
    couponId: q.coupon?.couponId ?? null, couponMinor: q.quote.couponMinor,
  };
  const calvyId = randomId();
  const redeem = async (tx: Prisma.TransactionClient, subId: string) => {
    if (!q.coupon) return;
    const used = await redeemForSubscription(tx, { couponId: q.coupon.couponId, subscriptionId: subId, businessId: i.businessId, planId: i.planId, amountMinor: due + q.quote.couponMinor });
    if (used < q.coupon.rawMinor) throw new CouponUnavailableError();
  };

  // India with a discounted first period: pay that period as a one-off order, then authorise the mandate that starts when it ends (no add-ons: UPI Autopay has none).
  if (currency === "INR" && discounted) {
    let planRzpId: string;
    try { planRzpId = await ensurePlan(prisma, deps.client, i.planId, i.interval, currency); } catch (e) {
      logger.error("[Razorpay] could not prepare the plan", { err: e, businessId: i.businessId });
      return { ok: false, status: 502, error: "We could not start the payment. Please try again." };
    }
    if (due === 0) {
      // A full coupon: nothing to pay now. Only the mandate (Razorpay's ₹5 verification, refunded by Razorpay itself); it starts at the end of the free period.
      let created;
      try {
        created = await deps.client.createSubscription({ planId: planRzpId, totalCount: totalCount(i.interval), startAt: unix(addInterval(now, i.interval)), notes: { calvySubscription: calvyId, businessId: i.businessId } });
      } catch (e) {
        logger.error("[Razorpay] could not create the mandate", { err: e, businessId: i.businessId });
        return { ok: false, status: 502, error: "We could not start the payment. Please try again." };
      }
      try {
        const subId = await prisma.$transaction(async (tx) => {
          const sub = await tx.subscription.create({ data: { ...base, cashfreeSubscriptionId: calvyId, rzpPlanId: planRzpId, pendingMandateId: created.id, autoRenewPending: true, billingMode: "RECURRING" } });
          await redeem(tx, sub.id);
          return sub.id;
        });
        return { ok: true, mode: "MANDATE", subscriptionId: subId, razorpaySubscriptionId: created.id, shortUrl: created.shortUrl, keyId: deps.keyId, quote };
      } catch (e) {
        try { await deps.client.cancelSubscription(created.id, false); } catch { /* never authorised: harmless */ }
        if (e instanceof CouponUnavailableError) return { ok: false, status: 409, error: e.message };
        throw e;
      }
    }
    let order;
    try {
      order = await createPlanOrder({ amountMinor: due, currency, receipt: calvyId.replace(/\W/g, ""), notes: { calvySubscription: calvyId, businessId: i.businessId, plan: i.planId } });
    } catch (e) {
      logger.error("[Razorpay] could not create the first-period order", { err: e, businessId: i.businessId });
      return { ok: false, status: 502, error: "We could not start the payment. Please try again." };
    }
    try {
      const subId = await prisma.$transaction(async (tx) => {
        const sub = await tx.subscription.create({ data: { ...base, cashfreeSubscriptionId: calvyId, rzpPlanId: planRzpId, firstOrderId: order.id, autoRenewPending: true, billingMode: "RECURRING" } });
        await redeem(tx, sub.id);
        return sub.id;
      });
      return { ok: true, mode: "ORDER", subscriptionId: subId, payUrl: planPayPath(subId), quote };
    } catch (e) {
      if (e instanceof CouponUnavailableError) return { ok: false, status: 409, error: e.message };
      throw e;
    }
  }

  // Full price (or international): one subscription that starts now. International with a coupon or credit: the first period is an add-on, recurring starts one period later.
  let created;
  let planRzpId: string;
  try {
    planRzpId = await ensurePlan(prisma, deps.client, i.planId, i.interval, currency);
    created = await deps.client.createSubscription({
      planId: planRzpId, totalCount: totalCount(i.interval), notes: { calvySubscription: calvyId, businessId: i.businessId },
      ...(discounted ? { startAt: unix(addInterval(now, i.interval)), addons: [{ item: { name: `Calvy ${planName(i.planId, currency)}, first ${i.interval === "YEARLY" ? "year" : "month"}`, amount: due, currency } }] } : {}),
    });
  } catch (e) {
    if (isRecurringUnsupported(e)) return startLinksFallback(deps, { ...base, calvyId, quote, now, email, name: business.owner?.name ?? business.name, businessName: business.name, reason: e instanceof Error ? e.message.slice(0, 200) : "unsupported" });
    logger.error("[Razorpay] could not create the subscription", { err: e, businessId: i.businessId });
    return { ok: false, status: 502, error: "We could not start the payment. Please try again." };
  }

  try {
    const subId = await prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.create({ data: { ...base, cashfreeSubscriptionId: calvyId, rzpSubscriptionId: created.id, rzpPlanId: planRzpId, billingMode: "RECURRING" } });
      await redeem(tx, sub.id);
      return sub.id;
    });
    return { ok: true, mode: "RECURRING", subscriptionId: subId, razorpaySubscriptionId: created.id, shortUrl: created.shortUrl, keyId: deps.keyId, quote };
  } catch (e) {
    try { await deps.client.cancelSubscription(created.id, false); } catch { /* the pending Razorpay subscription is never authorised: harmless */ }
    if (e instanceof CouponUnavailableError) return { ok: false, status: 409, error: e.message };
    throw e;
  }
}

/** The fallback: Razorpay refused recurring. One payment link for the first period now, a link per period after that, with reminders. Always loud. */
async function startLinksFallback(deps: { client: RazorpayClient; keyId: string }, i: {
  businessId: string; planId: PaidPlanId; interval: Interval; amountMinor: number; creditMinor: number; firstChargeMinor: number; upgradeOfId: string | null; couponId: string | null; couponMinor: number;
  calvyId: string; quote: { grossMinor: number; creditMinor: number; couponMinor: number; dueMinor: number }; now: Date; email: string; name: string; businessName: string; reason: string;
  state: "PENDING"; gateway: string; currency: string; method: string;
}): Promise<IntlCheckout> {
  const { calvyId, quote, now, email, name, businessName, reason, ...data } = i;
  let link;
  try {
    link = await deps.client.createPaymentLink({
      currency: i.currency, amountMinor: i.firstChargeMinor, description: `Calvy ${planName(i.planId, i.currency)} (${i.interval === "YEARLY" ? "yearly" : "monthly"}) for ${businessName}`, referenceId: calvyId.replace(/\W/g, "").slice(0, 40),
      customer: { name, email }, notes: { calvySubscription: calvyId, businessId: i.businessId }, expireBy: unix(new Date(now.getTime() + 7 * 86_400_000)),
    });
  } catch (e) {
    logger.error("[Razorpay] fallback payment link failed", { err: e, businessId: i.businessId });
    return { ok: false, status: 502, error: "We could not start the payment. Please try again." };
  }
  let subId: string;
  try {
    subId = await prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.create({ data: { ...data, cashfreeSubscriptionId: calvyId, billingMode: "LINKS", linksReason: reason, renewalLinkId: link.id, renewalLinkUrl: link.shortUrl, renewalForPeriodStart: now } });
      if (i.couponId) {
        const used = await redeemForSubscription(tx, { couponId: i.couponId, subscriptionId: sub.id, businessId: i.businessId, planId: i.planId, amountMinor: i.firstChargeMinor + i.couponMinor });
        if (used < i.couponMinor) throw new CouponUnavailableError();
      }
      return sub.id;
    });
  } catch (e) {
    if (e instanceof CouponUnavailableError) return { ok: false, status: 409, error: e.message };
    throw e;
  }
  await announceLinksMode(subId, i.businessId, businessName, reason);
  return { ok: true, mode: "LINKS", subscriptionId: subId, url: link.shortUrl, quote };
}

/** A business fell back to links mode: log it, and email the team. Never silent. */
async function announceLinksMode(subscriptionId: string, businessId: string, businessName: string, reason: string) {
  logger.warn("[Billing] links mode: Razorpay refused recurring, falling back to payment links", { subscriptionId, businessId, reason });
  try {
    await notify({
      event: "billing.links_mode", audience: "PLATFORM", subjectId: subscriptionId, version: "links", recipient: TEAM_EMAIL(), template: "billing_links_mode",
      payload: { businessName, businessId, reason, adminUrl: `${(process.env.NEXT_PUBLIC_APP_URL ?? "https://calvy.io").replace(/\/+$/, "")}/admin/billing` },
    });
  } catch (e) {
    logger.error("[Billing] could not email the team about links mode", { err: e });
  }
}

// ── "Update card": a replacement subscription that takes over the paid period ──
export type CardUpdate = { ok: true; razorpaySubscriptionId: string; keyId: string; shortUrl?: string | null } | { ok: false; status: number; error: string };

/**
 * Cancel-and-replace: a NEW subscription is created for the same plan, starting at the current period end (so the card is never charged twice
 * for one period). When it is authenticated the old one is cancelled and the new one inherits the paid period. If the period already ended
 * (a halted plan), the new one starts now and its first charge is the overdue renewal.
 */
export async function startCardUpdate(i: { businessId: string; now?: Date; deps?: { client: RazorpayClient; keyId: string } | null }): Promise<CardUpdate> {
  const now = i.now ?? new Date();
  const deps = i.deps === undefined ? clientOrNull() : i.deps;
  const business = await prisma.business.findUnique({ where: { id: i.businessId }, select: { currency: true } });
  if (!deps || !business || !planBillingOn(business)) return { ok: false, status: 503, error: "Plan payments are not available right now. Please try again later." };
  const guard = business ? razorpayAllowedFor(business) : ({ ok: false, error: "Business not found." } as const);
  if (!guard.ok) return { ok: false, status: 403, error: guard.error };
  // India: a new mandate replaces the current one (UPI Autopay and e-mandates cannot swap the instrument inside one subscription).
  if (business && billingCurrencyOf(business) === "INR") return startMandate({ businessId: i.businessId, now, deps });
  const old = await prisma.subscription.findFirst({ where: { businessId: i.businessId, gateway: "RAZORPAY", state: { in: ["ACTIVE", "PAST_DUE"] } }, orderBy: { createdAt: "desc" } });
  if (!old || !isPaidPlan(old.planId)) return { ok: false, status: 404, error: "You have no active subscription." };
  if (old.billingMode !== "RECURRING") return { ok: false, status: 409, error: "Your plan is paid by payment link, so there is no card to update." };
  const future = old.state === "ACTIVE" && old.currentPeriodEnd && old.currentPeriodEnd.getTime() > now.getTime() + 10 * 60_000;
  let created, planId: string;
  const calvyId = randomId();
  try {
    planId = await ensurePlan(prisma, deps.client, old.planId, old.interval as Interval);
    created = await deps.client.createSubscription({ planId, totalCount: totalCount(old.interval as Interval), notes: { calvySubscription: calvyId, businessId: i.businessId, cardUpdateOf: old.id }, ...(future ? { startAt: unix(old.currentPeriodEnd!) } : {}) });
  } catch (e) {
    logger.error("[Razorpay] card update failed", { err: e, businessId: i.businessId });
    return { ok: false, status: 502, error: "We could not start the card update. Please try again." };
  }
  await prisma.subscription.create({
    data: {
      businessId: i.businessId, planId: old.planId, interval: old.interval, state: "PENDING", gateway: "RAZORPAY", currency: RAZORPAY_BILLING_CURRENCY, method: "card", cashfreeSubscriptionId: calvyId,
      rzpSubscriptionId: created.id, rzpPlanId: planId, billingMode: "RECURRING", amountMinor: old.amountMinor, firstChargeMinor: old.amountMinor, creditMinor: 0, upgradeOfId: old.id, cardUpdate: true,
    },
  });
  return { ok: true, razorpaySubscriptionId: created.id, keyId: deps.keyId };
}


// ── India: the mandate (auto-renew) ──
export type MandateStart = { ok: true; razorpaySubscriptionId: string; shortUrl: string | null; keyId: string } | { ok: false; status: number; error: string };

/**
 * Create (or reuse) the Razorpay mandate subscription the owner must authorise, for the India plan they are on: the second step after a discounted or free
 * first period ("Finish setting up auto-renew"), a replacement when they change the payment method, and the new lower-priced mandate for a downgrade.
 * It starts at the end of the paid period (so nothing is charged twice) and is stored as pendingMandateId; the authorisation event adopts it.
 */
export async function startMandate(i: { businessId: string; now?: Date; deps?: { client: RazorpayClient; keyId: string } | null }): Promise<MandateStart> {
  const now = i.now ?? new Date();
  const deps = i.deps === undefined ? clientOrNull() : i.deps;
  const business = await prisma.business.findUnique({ where: { id: i.businessId }, select: { currency: true } });
  if (!business || !deps || !planBillingOn(business)) return { ok: false, status: 503, error: "Plan payments are not available right now. Please try again later." };
  const guard = razorpayAllowedFor(business);
  if (!guard.ok) return { ok: false, status: 403, error: guard.error };
  if (billingCurrencyOf(business) !== "INR") return { ok: false, status: 409, error: "Auto-renew set-up is for plans in rupees." };
  const sub = await prisma.subscription.findFirst({ where: { businessId: i.businessId, gateway: "RAZORPAY", currency: "INR", billingMode: "RECURRING", state: { in: ["PENDING", "ACTIVE", "PAST_DUE"] } }, orderBy: { createdAt: "desc" } });
  if (!sub || !isPaidPlan(sub.planId) || (sub.state === "PENDING" && !sub.pendingMandateId)) return { ok: false, status: 404, error: "You have no plan to set up auto-renew for." };
  const next = sub.pendingPlanId && isPaidPlan(sub.pendingPlanId) && sub.pendingInterval ? { planId: sub.pendingPlanId as PaidPlanId, interval: sub.pendingInterval as Interval } : { planId: sub.planId as PaidPlanId, interval: sub.interval as Interval };
  const planRzpId = await ensurePlan(prisma, deps.client, next.planId, next.interval, "INR").catch((e) => { logger.error("[Razorpay] could not prepare the plan", { err: e }); return null; });
  if (!planRzpId) return { ok: false, status: 502, error: "We could not start the set-up. Please try again." };
  // An open, unused mandate for the same plan is reused (a second click or a refresh must not stack up subscriptions).
  if (sub.pendingMandateId) {
    const open = await deps.client.fetchSubscription(sub.pendingMandateId).catch(() => null);
    if (open && open.status === "created" && open.planId === planRzpId && open.shortUrl) return { ok: true, razorpaySubscriptionId: open.id, shortUrl: open.shortUrl, keyId: deps.keyId };
  }
  const end = sub.state === "PENDING" ? addInterval(now, sub.interval as Interval) : sub.currentPeriodEnd;
  const future = !!end && end.getTime() > now.getTime() + 30 * 60_000;
  let created;
  try {
    created = await deps.client.createSubscription({ planId: planRzpId, totalCount: totalCount(next.interval), notes: { calvySubscription: sub.cashfreeSubscriptionId, businessId: i.businessId, mandate: "1" }, ...(future ? { startAt: unix(end!) } : {}) });
  } catch (e) {
    logger.error("[Razorpay] could not create the mandate", { err: e, businessId: i.businessId });
    return { ok: false, status: 502, error: "We could not start the set-up. Please try again." };
  }
  const old = sub.pendingMandateId;
  await prisma.subscription.update({ where: { id: sub.id }, data: { pendingMandateId: created.id, autoRenewPending: true } });
  if (old && old !== created.id) { try { await deps.client.cancelSubscription(old, false); } catch { /* an unused mandate: harmless */ } }
  return { ok: true, razorpaySubscriptionId: created.id, shortUrl: created.shortUrl, keyId: deps.keyId };
}

// ── India: the first period, paid as a one-off order ──
/** Razorpay captured the first-period order (webhook, hosted-checkout return, or the Billing page asking): activate the plan for that period. Idempotent on the payment id. */
export async function applyPlanOrderPayment(orderId: string, payment: PlanOrderPayment, now = new Date(), deps: { client: RazorpayClient } | null = clientOrNull()): Promise<"activated" | "noop" | "amount_mismatch" | "currency_mismatch"> {
  if (payment.status !== "captured" || (payment.orderId && payment.orderId !== orderId)) return "noop";
  let notice: Notice | null = null;
  let toCancel: string | null = null;
  const out = await prisma.$transaction(async (tx) => {
    const found = await tx.subscription.findUnique({ where: { firstOrderId: orderId } });
    if (!found || found.gateway !== "RAZORPAY") return "noop" as const;
    await lock(tx, found.id);
    const sub = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });
    if (sub.state !== "PENDING") return "noop" as const;
    if (payment.currency !== sub.currency) return "currency_mismatch" as const;
    if (payment.amountMinor !== sub.firstChargeMinor) { logger.warn("[Razorpay] first-period order amount mismatch", { subscriptionId: sub.id, paid: payment.amountMinor, expected: sub.firstChargeMinor }); return "amount_mismatch" as const; }
    const label = methodLabel(payment.method);
    const end = addInterval(now, sub.interval as Interval);
    const { invoice } = await issueInvoice(tx, sub, { paymentKey: payment.id, grossMinor: sub.amountMinor, ...(await firstInvoiceDiscounts(tx, sub)), periodStart: now, periodEnd: end, now, method: label });
    // The paid period is running; the mandate that renews it does not exist yet (autoRenewPending stays true until the owner authorises it).
    await tx.subscription.update({ where: { id: sub.id }, data: { state: "ACTIVE", currentPeriodStart: now, currentPeriodEnd: end, nextChargeAt: end, paymentMethodLabel: label, failedCount: 0, firstFailedAt: null, graceUntil: null, dunningSent: 0, autoRenewPending: true } });
    if (sub.upgradeOfId) {
      const old = await tx.subscription.findUnique({ where: { id: sub.upgradeOfId } });
      if (old && old.state !== "ENDED") { await tx.subscription.update({ where: { id: old.id }, data: { state: "ENDED", endedReason: "upgraded", pendingPlanId: null, pendingInterval: null } }); toCancel = old.rzpSubscriptionId; }
    }
    await applySubscriptionState(tx, sub.businessId, now);
    notice = { sub, kind: sub.upgradeOfId ? "upgraded" : "started", invoiceNumber: invoice.number, amountMinor: invoice.amountMinor, creditMinor: invoice.creditMinor, end };
    return "activated" as const;
  }, TX);
  await finish(notice, toCancel, deps);
  return out;
}

/** Ask Razorpay whether a pending first-period order was paid, and apply it (the Billing page does this when the owner comes back, so it works before the webhook). */
export async function reconcilePlanOrder(subscriptionId: string, now = new Date()): Promise<"activated" | "pending" | "none"> {
  const sub = await prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { firstOrderId: true, state: true, gateway: true } });
  if (!sub?.firstOrderId || sub.gateway !== "RAZORPAY") return "none";
  if (sub.state !== "PENDING") return sub.state === "ACTIVE" ? "activated" : "none";
  const paid = await capturedPaymentOfOrder(sub.firstOrderId).catch(() => null);
  if (!paid) return "pending";
  const r = await applyPlanOrderPayment(sub.firstOrderId, paid, now);
  return r === "activated" ? "activated" : "pending";
}

/** A verified Razorpay order event for a plan's first period. null = not a plan order (the caller moves on). The payment is read back from Razorpay, never taken from the event. */
export async function handlePlanOrderEvent(ev: { event: string; orderId: string | null }, now = new Date()): Promise<string | null> {
  if (!ev.orderId) return null;
  const sub = await prisma.subscription.findUnique({ where: { firstOrderId: ev.orderId }, select: { id: true } });
  if (!sub) return null;
  if (ev.event !== "payment.captured" && ev.event !== "order.paid") return "ignored";
  const paid = await capturedPaymentOfOrder(ev.orderId);
  return paid ? applyPlanOrderPayment(ev.orderId, paid, now) : "not_captured";
}

// ── Payments and state changes arriving (webhook, checkout confirmation, cron) ──
type Result = "activated" | "renewed" | "noop" | "amount_mismatch" | "currency_mismatch";

interface Notice { sub: Subscription; kind: "started" | "upgraded"; invoiceNumber: string; amountMinor: number; creditMinor: number; end: Date }

async function finish(notice: Notice | null, toCancel: string | null, deps: { client: RazorpayClient } | null) {
  if (toCancel && deps) { try { await deps.client.cancelSubscription(toCancel, false); } catch (e) { logger.error("[Razorpay] cancelling the replaced subscription failed", { err: e }); } }
  if (notice) {
    await sendNotice(notice.sub, notice.kind, {
      amountLabel: money(notice.amountMinor, notice.sub.currency), dateLabel: dateLabel(notice.end, notice.sub.currency), invoiceNumber: notice.invoiceNumber, ...(notice.creditMinor > 0 ? { creditLabel: money(notice.creditMinor, notice.sub.currency) } : {}),
      version: `${notice.kind}:${notice.invoiceNumber}`,
    });
  }
}

/** Razorpay's verification charge on a rupee mandate: ₹5, refunded by Razorpay itself (Calvy never refunds it and never counts it). */
const AUTH_VERIFICATION_MINOR = 500;
const isCurrency = (c: string): c is BillingCurrency => c === "INR" || c === "USD";

/** The mandate waiting on a running plan was authorised: it becomes THE mandate of the subscription (the previous one, if any, is returned so the caller cancels it after commit). */
async function adoptMandate(tx: Prisma.TransactionClient, sub: Subscription, rzpId: string): Promise<string | null> {
  const previous = sub.rzpSubscriptionId && sub.rzpSubscriptionId !== rzpId ? sub.rzpSubscriptionId : null;
  await tx.subscription.update({ where: { id: sub.id }, data: { rzpSubscriptionId: rzpId, pendingMandateId: null, autoRenewPending: false, chargeRaisedAt: null } });
  return previous;
}

/**
 * A captured payment on a Razorpay-billed subscription (the first one, or a renewal). Idempotent on the payment id. Refused unless it is
 * dollars, on a Razorpay subscription, for the amount Calvy expected.
 */
export async function applyIntlPayment(find: { rzpSubscriptionId?: string; calvyId?: string }, payment: RzpPayment, now = new Date(), deps: { client: RazorpayClient } | null = clientOrNull()): Promise<Result> {
  if (payment.status !== "captured") return "noop";
  let notice: Notice | null = null;
  let toCancel: string | null = null;
  const out = await prisma.$transaction(async (tx) => {
    const found = await tx.subscription.findFirst({ where: find.rzpSubscriptionId ? { OR: [{ rzpSubscriptionId: find.rzpSubscriptionId }, { pendingMandateId: find.rzpSubscriptionId }] } : { cashfreeSubscriptionId: find.calvyId ?? "-" } });
    if (!found || found.gateway !== "RAZORPAY") return "noop" as const; // the region guard: only Razorpay-billed rows are ever touched here
    await lock(tx, found.id);
    let sub = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });
    // A charge on a mandate that is still "pending" on a running plan means that mandate was authorised: adopt it first, then apply the payment.
    if (find.rzpSubscriptionId && sub.pendingMandateId === find.rzpSubscriptionId && (sub.state === "ACTIVE" || sub.state === "PAST_DUE")) {
      toCancel = await adoptMandate(tx, sub, find.rzpSubscriptionId);
      sub = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });
    }
    if (!isCurrency(sub.currency) || payment.currency !== sub.currency) return "currency_mismatch" as const;
    if (sub.state === "ENDED" || sub.state === "AUTHORISED") return "noop" as const;
    if (await tx.subscriptionInvoice.findUnique({ where: { paymentKey: payment.id } })) return "noop" as const;
    const method = methodLabel(payment.method) ?? sub.paymentMethodLabel;

    if (sub.state === "PENDING") {
      const expected = sub.cardUpdate ? sub.amountMinor : sub.firstChargeMinor;
      if (payment.amountMinor !== expected) { logger.warn("[Razorpay] first payment amount mismatch", { subscriptionId: sub.id, paid: payment.amountMinor, expected }); return "amount_mismatch" as const; }
      const end = addInterval(now, sub.interval as Interval);
      const disc = sub.cardUpdate ? { creditMinor: 0, couponMinor: 0, couponCode: null } : await firstInvoiceDiscounts(tx, sub);
      if (sub.autoRenewPending || sub.pendingMandateId) return "noop" as const; // a two-step India plan is paid through its order, never through a mandate charge
      const { invoice } = await issueInvoice(tx, sub, { paymentKey: payment.id, grossMinor: sub.amountMinor, ...disc, periodStart: now, periodEnd: end, now, method });
      await tx.subscription.update({ where: { id: sub.id }, data: { state: "ACTIVE", currentPeriodStart: now, currentPeriodEnd: end, nextChargeAt: end, paymentMethodLabel: method, failedCount: 0, firstFailedAt: null, graceUntil: null, dunningSent: 0 } });
      if (sub.upgradeOfId) {
        const old = await tx.subscription.findUnique({ where: { id: sub.upgradeOfId } });
        if (old && old.state !== "ENDED") { await tx.subscription.update({ where: { id: old.id }, data: { state: "ENDED", endedReason: sub.cardUpdate ? "card_updated" : "upgraded", pendingPlanId: null, pendingInterval: null } }); toCancel = old.rzpSubscriptionId; }
      }
      await applySubscriptionState(tx, sub.businessId, now);
      if (!sub.cardUpdate) notice = { sub, kind: sub.upgradeOfId ? "upgraded" : "started", invoiceNumber: invoice.number, amountMinor: invoice.amountMinor, creditMinor: invoice.creditMinor, end };
      return "activated" as const;
    }

    // A renewal. A scheduled downgrade takes effect when the first payment at its price arrives.
    let planId = sub.planId, interval = sub.interval, amount = sub.amountMinor;
    let applyPending = false;
    if (sub.pendingPlanId && isPaidPlan(sub.pendingPlanId) && sub.pendingInterval) {
      const pendingAmount = planPriceInCurrency(sub.currency as BillingCurrency, sub.pendingPlanId as PaidPlanId, sub.pendingInterval as Interval);
      if (payment.amountMinor === pendingAmount && payment.amountMinor !== sub.amountMinor) { planId = sub.pendingPlanId; interval = sub.pendingInterval; amount = pendingAmount; applyPending = true; }
    }
    // The ₹5 verification Razorpay takes (and refunds itself) when a rupee mandate is authorised can ride along on an event: it is never a plan payment.
    if (sub.currency === "INR" && payment.amountMinor === AUTH_VERIFICATION_MINOR && payment.amountMinor !== amount) return "noop" as const;
    if (payment.amountMinor !== amount) { logger.warn("[Razorpay] renewal amount mismatch", { subscriptionId: sub.id, paid: payment.amountMinor, expected: amount }); return "amount_mismatch" as const; }
    const start = sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() > now.getTime() - 3 * 86_400_000 ? sub.currentPeriodEnd : now;
    const end = addInterval(start, interval as Interval);
    await issueInvoice(tx, { ...sub, planId, interval, amountMinor: amount }, { paymentKey: payment.id, grossMinor: amount, creditMinor: 0, periodStart: start, periodEnd: end, now, method });
    await tx.subscription.update({
      where: { id: sub.id },
      data: { state: "ACTIVE", currentPeriodStart: start, currentPeriodEnd: end, nextChargeAt: end, failedCount: 0, firstFailedAt: null, graceUntil: null, dunningSent: 0, paymentMethodLabel: method, chargeRaisedAt: null,
        ...(applyPending ? { planId, interval, amountMinor: amount, pendingPlanId: null, pendingInterval: null } : {}) },
    });
    await applySubscriptionState(tx, sub.businessId, now);
    return "renewed" as const;
  }, TX);
  await finish(notice, toCancel, deps);
  return out;
}

/**
 * A mandate was authenticated with no payment yet. Three cases:
 *  - India, first period free (a full coupon): the plan starts now, for a free period; the mandate renews it.
 *  - India, a mandate waiting on a running plan (finish auto-renew, new payment method, lower plan): it replaces the current mandate.
 *  - International replacement card: it inherits the paid period and the old subscription is cancelled.
 */
export async function onIntlAuthenticated(rzpSubscriptionId: string, now = new Date(), deps: { client: RazorpayClient } | null = clientOrNull()): Promise<"activated" | "noop"> {
  let toCancel: string | null = null;
  let notice: Notice | null = null;
  const out = await prisma.$transaction(async (tx) => {
    const found = await tx.subscription.findFirst({ where: { gateway: "RAZORPAY", OR: [{ rzpSubscriptionId }, { pendingMandateId: rzpSubscriptionId }] } });
    if (!found) return "noop" as const;
    await lock(tx, found.id);
    const sub = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });

    if (sub.pendingMandateId === rzpSubscriptionId && !sub.cardUpdate) {
      if (sub.state === "ACTIVE" || sub.state === "PAST_DUE") { toCancel = await adoptMandate(tx, sub, rzpSubscriptionId); return "activated" as const; }
      if (sub.state !== "PENDING" || sub.firstChargeMinor !== 0) return "noop" as const;
      const end = addInterval(now, sub.interval as Interval);
      const { invoice } = await issueInvoice(tx, sub, { paymentKey: `first:${sub.id}`, grossMinor: sub.amountMinor, ...(await firstInvoiceDiscounts(tx, sub)), periodStart: now, periodEnd: end, now, method: null });
      await tx.subscription.update({ where: { id: sub.id }, data: { state: "ACTIVE", currentPeriodStart: now, currentPeriodEnd: end, nextChargeAt: end, rzpSubscriptionId, pendingMandateId: null, autoRenewPending: false, failedCount: 0, firstFailedAt: null, graceUntil: null, dunningSent: 0 } });
      if (sub.upgradeOfId) {
        const old = await tx.subscription.findUnique({ where: { id: sub.upgradeOfId } });
        if (old && old.state !== "ENDED") { await tx.subscription.update({ where: { id: old.id }, data: { state: "ENDED", endedReason: "upgraded", pendingPlanId: null, pendingInterval: null } }); toCancel = old.rzpSubscriptionId; }
      }
      await applySubscriptionState(tx, sub.businessId, now);
      notice = { sub, kind: sub.upgradeOfId ? "upgraded" : "started", invoiceNumber: invoice.number, amountMinor: invoice.amountMinor, creditMinor: invoice.creditMinor, end };
      return "activated" as const;
    }

    if (!found.cardUpdate || !found.upgradeOfId) return "noop" as const;
    if (sub.state !== "PENDING") return "noop" as const;
    const old = await tx.subscription.findUnique({ where: { id: sub.upgradeOfId! } });
    if (!old || old.state !== "ACTIVE" || !old.currentPeriodEnd || old.currentPeriodEnd.getTime() <= now.getTime()) return "noop" as const; // the immediate-start path pays through applyIntlPayment
    await tx.subscription.update({ where: { id: sub.id }, data: { state: "ACTIVE", currentPeriodStart: old.currentPeriodStart, currentPeriodEnd: old.currentPeriodEnd, nextChargeAt: old.currentPeriodEnd, paymentMethodLabel: old.paymentMethodLabel, pendingPlanId: old.pendingPlanId, pendingInterval: old.pendingInterval } });
    await tx.subscription.update({ where: { id: old.id }, data: { state: "ENDED", endedReason: "card_updated", pendingPlanId: null, pendingInterval: null } });
    toCancel = old.rzpSubscriptionId;
    return "activated" as const;
  }, TX);
  await finish(notice, toCancel, deps);
  return out;
}

/** Razorpay gave up retrying ("halted"): past due, 7 days of grace, reminder emails on days 1, 3 and 6. Idempotent. */
export async function onIntlHalted(rzpSubscriptionId: string, now = new Date()): Promise<"past_due" | "noop"> {
  const sub = await prisma.$transaction(async (tx) => {
    const found = await tx.subscription.findUnique({ where: { rzpSubscriptionId } });
    if (!found || found.gateway !== "RAZORPAY") return null;
    await lock(tx, found.id);
    const s = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });
    if (s.state !== "ACTIVE") return null;
    const firstFailedAt = now;
    const updated = await tx.subscription.update({ where: { id: s.id }, data: { state: "PAST_DUE", failedCount: { increment: 1 }, firstFailedAt, graceUntil: graceEnd(firstFailedAt), dunningSent: 0 } });
    await applySubscriptionState(tx, s.businessId, now);
    return updated;
  }, TX);
  if (!sub) return "noop";
  return "past_due";
}

/** Cancelled or completed at Razorpay. Paid access runs to the end of the period already paid for; nothing more is charged. */
export async function onIntlEnded(rzpSubscriptionId: string, now = new Date()): Promise<"ended" | "noop"> {
  // A mandate that was never authorised (expired or cancelled while waiting): the running plan is untouched; a plan that was waiting only on it never started.
  const waiting = await prisma.subscription.findUnique({ where: { pendingMandateId: rzpSubscriptionId } });
  if (waiting && waiting.rzpSubscriptionId !== rzpSubscriptionId) {
    if (waiting.state === "PENDING") await prisma.subscription.updateMany({ where: { id: waiting.id, state: "PENDING" }, data: { state: "ENDED", endedReason: "mandate_not_authorised", pendingMandateId: null } });
    else await prisma.subscription.update({ where: { id: waiting.id }, data: { pendingMandateId: null } });
    return "ended";
  }
  const found = await prisma.subscription.findUnique({ where: { rzpSubscriptionId } });
  if (!found || found.gateway !== "RAZORPAY" || found.state === "ENDED") return "noop";
  if (found.state === "PENDING") { await prisma.subscription.updateMany({ where: { id: found.id, state: "PENDING" }, data: { state: "ENDED", endedReason: "cancelled_before_payment" } }); return "ended"; }
  await prisma.$transaction(async (tx) => {
    await lock(tx, found.id);
    await tx.subscription.update({ where: { id: found.id }, data: { state: "ENDED", endedReason: "cancelled", pendingPlanId: null, pendingInterval: null } });
    await applySubscriptionState(tx, found.businessId, now);
  }, TX);
  await sendNotice(found, "cancelled", { dateLabel: found.currentPeriodEnd ? dateLabel(found.currentPeriodEnd, found.currency) : undefined });
  return "ended";
}

/** A fallback payment link was paid (the first period, or a renewal): the link's notes name the subscription, and the link must be the one on record. */
export async function onIntlLinkPaid(link: { id: string; notes: Record<string, string> }, payment: RzpPayment | null, now = new Date()): Promise<Result> {
  const calvyId = link.notes.calvySubscription;
  if (!calvyId || !payment) return "noop";
  const sub = await prisma.subscription.findFirst({ where: { cashfreeSubscriptionId: calvyId, gateway: "RAZORPAY", billingMode: "LINKS" } });
  if (!sub || sub.renewalLinkId !== link.id) return "noop";
  const r = await applyIntlPayment({ calvyId }, payment, now, null);
  if (r === "activated" || r === "renewed") await prisma.subscription.updateMany({ where: { id: sub.id }, data: { renewalLinkId: null, renewalLinkUrl: null, renewalForPeriodStart: null, linkRemindersSent: 0 } });
  return r;
}

/** The checkout page reported success: verify its signature, then ask Razorpay what the subscription is and apply it (so the plan is active before the webhook arrives). */
export async function confirmIntlCheckout(i: { paymentId: string; razorpaySubscriptionId: string; signature: string }, now = new Date()): Promise<"confirmed" | "invalid" | "pending"> {
  const c = razorpayConfig();
  if (!c.ok || !verifyCheckoutSignature(i.paymentId, i.razorpaySubscriptionId, i.signature, c.config.keySecret)) return "invalid";
  const sub = await prisma.subscription.findFirst({ where: { gateway: "RAZORPAY", OR: [{ rzpSubscriptionId: i.razorpaySubscriptionId }, { pendingMandateId: i.razorpaySubscriptionId }] } });
  if (!sub) return "invalid";
  // The payment's amount and status come from Razorpay, never from the browser.
  const client = makeRazorpayClient(c.config);
  const remote = await client.fetchSubscription(i.razorpaySubscriptionId).catch(() => null);
  if (!remote) return "pending";
  const paid = await fetchPayment(c.config.keyId, c.config.keySecret, i.paymentId);
  if (paid) { const r = await applyIntlPayment({ rzpSubscriptionId: i.razorpaySubscriptionId }, paid, now); if (r === "activated" || r === "renewed") return "confirmed"; }
  // The mandate (a card update, a free first period, or auto-renew on a running plan) is authorised even though no plan payment came with it.
  const r = await onIntlAuthenticated(i.razorpaySubscriptionId, now); if (r === "activated") return "confirmed";
  return "pending";
}

async function fetchPayment(keyId: string, keySecret: string, paymentId: string): Promise<RzpPayment | null> {
  try {
    const base = (() => { const c = razorpayConfig(); return c.ok && c.config.apiBaseUrl ? c.config.apiBaseUrl : "https://api.razorpay.com/v1"; })();
    const res = await fetch(`${base}/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` } });
    if (!res.ok) return null;
    const p = await res.json();
    return typeof p.id === "string" && typeof p.amount === "number" ? { id: p.id, amountMinor: p.amount, currency: String(p.currency ?? "").toUpperCase(), status: String(p.status ?? ""), method: p.method ?? null, amountRefundedMinor: typeof p.amount_refunded === "number" ? p.amount_refunded : null } : null;
  } catch { return null; }
}

/**
 * The reconciliation for a pending (or silent) Razorpay subscription: ask Razorpay where it stands and apply the same transitions the webhooks
 * would, each idempotent. Returns what changed ("none" when nothing is due). Throws when Razorpay cannot be reached.
 */
export async function reconcileIntlSubscription(rzpSubscriptionId: string, now = new Date(), deps: { client: RazorpayClient } | null = clientOrNull()): Promise<"corrected" | "none"> {
  if (!deps) throw new Error("Razorpay is not configured");
  const c = razorpayConfig();
  if (!c.ok) throw new Error("Razorpay is not configured");
  const remote = await deps.client.fetchSubscription(rzpSubscriptionId);
  let changed = false;
  const applied = (r: string) => r !== "noop" && r !== "none" && r !== "duplicate" && r !== "pending";
  if (deps.client.listPaidPaymentIds && (remote.paidCount ?? 0) > 0) {
    for (const paymentId of await deps.client.listPaidPaymentIds(rzpSubscriptionId)) {
      const paid = await fetchPayment(c.config.keyId, c.config.keySecret, paymentId);
      if (paid && applied(await applyIntlPayment({ rzpSubscriptionId }, paid, now))) changed = true;
    }
  }
  if (remote.status === "authenticated" || remote.status === "active") { if (applied(await onIntlAuthenticated(rzpSubscriptionId, now, deps))) changed = true; }
  else if (remote.status === "halted") { if (applied(await onIntlHalted(rzpSubscriptionId, now))) changed = true; }
  else if (remote.status === "cancelled" || remote.status === "completed" || remote.status === "expired") { if (applied(await onIntlEnded(rzpSubscriptionId, now))) changed = true; }
  return changed ? "corrected" : "none";
}

/** Dispatch one verified webhook event. Always safe to repeat. */
export async function handleRazorpayEvent(ev: RzpEvent, now = new Date()): Promise<string> {
  switch (ev.kind) {
    case "AUTHENTICATED": case "ACTIVATED": case "CHARGED": {
      if (!ev.subscriptionId) return "no_subscription";
      // An authentication always counts (a mandate may be waiting on it), even when the event also carries the small verification payment.
      if (ev.kind !== "CHARGED") { const r = await onIntlAuthenticated(ev.subscriptionId, now); if (r === "activated" || !ev.payment) return r; }
      if (ev.payment) return applyIntlPayment({ rzpSubscriptionId: ev.subscriptionId }, ev.payment, now);
      return "noop";
    }
    case "HALTED": return ev.subscriptionId ? onIntlHalted(ev.subscriptionId, now) : "no_subscription";
    case "CANCELLED": case "COMPLETED": return ev.subscriptionId ? onIntlEnded(ev.subscriptionId, now) : "no_subscription";
    case "REFUND": {
      if (!ev.payment) return "no_payment";
      // The payment's absolute refunded total: from the event, else read back from Razorpay. A failed read throws, so the webhook answers 500 and Razorpay retries.
      let total = ev.payment.amountRefundedMinor ?? null;
      if (total == null) {
        const c = razorpayConfig();
        if (!c.ok) throw new Error("Razorpay is not configured");
        const fresh = await fetchPayment(c.config.keyId, c.config.keySecret, ev.payment.id);
        if (!fresh || fresh.amountRefundedMinor == null) throw new Error("could not read the refunded amount from Razorpay");
        total = fresh.amountRefundedMinor;
      }
      return (await applyInvoiceRefundTotal(prisma, ev.payment.id, total, "webhook:refund.processed")).result;
    }
    case "LINK_PAID": return ev.link ? onIntlLinkPaid(ev.link, ev.payment, now) : "no_link";
    default: return "ignored";
  }
}

// ── The cron: dunning, the end of grace, links mode, scheduled cancels and downgrades ──
export interface RazorpayDueSummary { dunning: number; ended: number; links: number; reminders: number; cancelsSent: number }

async function sendDunning(sub: Subscription, now: Date): Promise<number> {
  if (sub.state !== "PAST_DUE" || !sub.firstFailedAt) return 0;
  const due = dunningDue({ firstFailedAt: sub.firstFailedAt, dunningSent: sub.dunningSent, lastChargeRetryAt: null, now }, RZP_DUNNING_DAYS);
  if (!due) return 0;
  const claimed = await prisma.subscription.updateMany({ where: { id: sub.id, dunningSent: sub.dunningSent }, data: { dunningSent: due } });
  if (claimed.count !== 1) return 0;
  await sendNotice(sub, `payment_failed_${due}` as "payment_failed_1", {
    amountLabel: money(sub.amountMinor, sub.currency), dateLabel: sub.graceUntil ? dateLabel(sub.graceUntil, sub.currency) : undefined, version: `dunning:${due}:${sub.firstFailedAt.toISOString().slice(0, 10)}`,
    ...(sub.billingMode === "LINKS" && sub.renewalLinkUrl ? { linkUrl: sub.renewalLinkUrl } : {}),
  });
  return 1;
}

export async function processRazorpayDue(now = new Date(), deps: { client: RazorpayClient } | null = clientOrNull()): Promise<RazorpayDueSummary> {
  const s: RazorpayDueSummary = { dunning: 0, ended: 0, links: 0, reminders: 0, cancelsSent: 0 };
  const day = 86_400_000;

  // 1. Past due: reminder emails (days 1, 3, 6) and the end of the 7-day grace: the business drops to the Free plan's features (data kept).
  const pastDue = await prisma.subscription.findMany({ where: { gateway: "RAZORPAY", state: "PAST_DUE" }, take: 200 });
  for (const sub of pastDue) {
    if (sub.graceUntil && now >= sub.graceUntil) {
      await prisma.$transaction(async (tx) => { await lock(tx, sub.id); await tx.subscription.update({ where: { id: sub.id }, data: { state: "ENDED", endedReason: "payment_failed" } }); await applySubscriptionState(tx, sub.businessId, now); }, TX);
      if (sub.rzpSubscriptionId) { try { await deps?.client.cancelSubscription(sub.rzpSubscriptionId, false); } catch (e) { logger.error("[Razorpay] cancel after grace failed", { err: e }); } }
      await sendNotice(sub, "downgraded", { version: `downgraded:${sub.firstFailedAt?.toISOString().slice(0, 10) ?? ""}` });
      s.ended++;
      continue;
    }
    s.dunning += await sendDunning(sub, now);
  }

  const active = await prisma.subscription.findMany({ where: { gateway: "RAZORPAY", state: "ACTIVE", currentPeriodEnd: { not: null } }, take: 500 });
  for (const sub of active) {
    const end = sub.currentPeriodEnd!;
    const left = end.getTime() - now.getTime();

    // India: the paid period ran out and the owner never authorised auto-renew. Nothing is charged; the plan ends (an admin override still wins).
    if (sub.currency === "INR" && sub.autoRenewPending && !sub.rzpSubscriptionId && left < 0) {
      await prisma.$transaction(async (tx) => { await lock(tx, sub.id); await tx.subscription.update({ where: { id: sub.id }, data: { state: "ENDED", endedReason: "auto_renew_not_set_up", pendingPlanId: null, pendingInterval: null } }); await applySubscriptionState(tx, sub.businessId, now); }, TX);
      if (sub.pendingMandateId) { try { await deps?.client.cancelSubscription(sub.pendingMandateId, false); } catch { /* never authorised: harmless */ } }
      await sendNotice(sub, "downgraded", { version: `downgraded:no-mandate:${end.toISOString().slice(0, 10)}` });
      s.ended++;
      continue;
    }

    // 2. LINKS mode: a payment link 7 days ahead, reminders at 3 and 1 day, past due when the period ends unpaid.
    if (sub.billingMode === "LINKS") {
      if (left <= 0) {
        await prisma.$transaction(async (tx) => {
          await lock(tx, sub.id);
          const cur = await tx.subscription.findUniqueOrThrow({ where: { id: sub.id } });
          if (cur.state !== "ACTIVE") return;
          await tx.subscription.update({ where: { id: sub.id }, data: { state: "PAST_DUE", firstFailedAt: now, graceUntil: graceEnd(now), dunningSent: 0, failedCount: { increment: 1 } } });
          await applySubscriptionState(tx, sub.businessId, now);
        }, TX);
        continue;
      }
      if (sub.pendingPlanId === "free") continue; // cancelled at period end: no more links
      if (left <= 7 * day && sub.renewalForPeriodStart?.getTime() !== end.getTime() && deps) {
        const next = sub.pendingPlanId && isPaidPlan(sub.pendingPlanId) && sub.pendingInterval ? { planId: sub.pendingPlanId, interval: sub.pendingInterval as Interval } : { planId: sub.planId as PaidPlanId, interval: sub.interval as Interval };
        const amount = planPriceInCurrency(sub.currency as BillingCurrency, next.planId, next.interval);
        const biz = await prisma.business.findUnique({ where: { id: sub.businessId }, select: { name: true, email: true, owner: { select: { name: true, email: true } } } });
        const email = biz?.email?.trim() || biz?.owner?.email;
        if (biz && email) {
          try {
            const link = await deps.client.createPaymentLink({ currency: sub.currency, amountMinor: amount, description: `Calvy ${planName(next.planId, sub.currency)} renewal for ${biz.name}`, referenceId: `${sub.id}${end.getTime()}`.replace(/\W/g, "").slice(-40), customer: { name: biz.owner?.name ?? biz.name, email }, notes: { calvySubscription: sub.cashfreeSubscriptionId, businessId: sub.businessId }, expireBy: unix(new Date(end.getTime() + 8 * day)) });
            const planChange = next.planId !== sub.planId || next.interval !== sub.interval;
            await prisma.subscription.update({ where: { id: sub.id }, data: { renewalLinkId: link.id, renewalLinkUrl: link.shortUrl, renewalForPeriodStart: end, linkRemindersSent: 1, ...(planChange ? { planId: next.planId, interval: next.interval, amountMinor: amount, pendingPlanId: null, pendingInterval: null } : {}) } });
            await sendNotice(sub, "renewal_link", { amountLabel: money(amount, sub.currency), dateLabel: dateLabel(end, sub.currency), linkUrl: link.shortUrl, version: `link:${end.toISOString().slice(0, 10)}:1` });
            s.links++;
          } catch (e) { logger.error("[Razorpay] renewal link failed", { err: e, subscriptionId: sub.id }); }
        }
      } else if (sub.renewalLinkUrl && sub.renewalForPeriodStart?.getTime() === end.getTime()) {
        const step = sub.linkRemindersSent === 1 && left <= 3 * day ? 2 : sub.linkRemindersSent === 2 && left <= day ? 3 : 0;
        if (step) {
          const claimed = await prisma.subscription.updateMany({ where: { id: sub.id, linkRemindersSent: sub.linkRemindersSent }, data: { linkRemindersSent: step } });
          if (claimed.count === 1) { await sendNotice(sub, "renewal_link", { amountLabel: money(sub.amountMinor, sub.currency), dateLabel: dateLabel(end, sub.currency), linkUrl: sub.renewalLinkUrl, version: `link:${end.toISOString().slice(0, 10)}:${step}` }); s.reminders++; }
        }
      }
      continue;
    }

    // 3. RECURRING: a scheduled cancel or downgrade is sent to Razorpay in the last 2 days (until then "undo" is possible), at the cycle end.
    if (left <= 2 * day && !sub.chargeRaisedAt && sub.rzpSubscriptionId && deps) {
      try {
        if (sub.pendingPlanId === "free") {
          await deps.client.cancelSubscription(sub.rzpSubscriptionId, true);
          await prisma.subscription.update({ where: { id: sub.id }, data: { chargeRaisedAt: now } });
          s.cancelsSent++;
        } else if (sub.pendingPlanId && isPaidPlan(sub.pendingPlanId) && sub.pendingInterval) {
          if (sub.currency === "INR") {
            // A rupee mandate has a fixed maximum, so a lower plan needs a NEW mandate (started from Billing). If the owner never set it up, the old one is stopped at
            // the cycle end rather than charging the old price for a plan they dropped; the plan then ends at the period end and the owner was told on Billing.
            if (!sub.pendingMandateId) {
              await deps.client.cancelSubscription(sub.rzpSubscriptionId, true);
              await prisma.subscription.update({ where: { id: sub.id }, data: { chargeRaisedAt: now, autoRenewPending: true } });
              logger.warn("[Razorpay] a lower India plan had no new mandate; the old one was stopped at the cycle end", { subscriptionId: sub.id });
              s.cancelsSent++;
            }
          } else {
            await deps.client.updateSubscriptionPlan(sub.rzpSubscriptionId, await ensurePlan(prisma, deps.client, sub.pendingPlanId, sub.pendingInterval as Interval));
            await prisma.subscription.update({ where: { id: sub.id }, data: { chargeRaisedAt: now } });
          }
        }
      } catch (e) { logger.error("[Razorpay] could not schedule the change", { err: e, subscriptionId: sub.id }); }
    }
    // A cancel that Razorpay's own event never confirmed is closed a day after the period ends.
    if (left < -day && sub.pendingPlanId === "free") {
      await prisma.$transaction(async (tx) => { await lock(tx, sub.id); await tx.subscription.update({ where: { id: sub.id }, data: { state: "ENDED", endedReason: "cancelled", pendingPlanId: null, pendingInterval: null } }); await applySubscriptionState(tx, sub.businessId, now); }, TX);
      s.ended++;
    }
  }

  // 4. A card update nobody finished within a day is abandoned (the old subscription never stopped).
  await prisma.subscription.updateMany({ where: { gateway: "RAZORPAY", state: "PENDING", createdAt: { lte: new Date(now.getTime() - day) } }, data: { state: "ENDED", endedReason: "abandoned" } });
  return s;
}

/** The next billing step for the Billing page. */
export async function intlStatus(db: Db, businessId: string) {
  const sub = await currentSubscription(db, businessId);
  return sub && sub.gateway === "RAZORPAY" ? { mode: sub.billingMode, linkUrl: sub.renewalLinkUrl, reason: sub.linksReason, autoRenewPending: sub.autoRenewPending } : null;
}
