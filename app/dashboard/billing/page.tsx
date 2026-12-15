import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { normalizePlanId } from "@/lib/plans";
import { isFeatureEnabled } from "@/lib/flags";
import { REGION_PRICING, isFeatureHeading } from "@/lib/pricing";
import { INTERVALS, PAID_PLANS, overrideActive, plansAboveNoAfaLimit, planName, planPriceInCurrency } from "@/lib/subscriptions/rules";
import { billingCurrencyOf, billingGateway, indiaPlansReady, planBillingOn, reconcileIntlSubscription, reconcilePlanOrder } from "@/lib/subscriptions/razorpayService";
import { razorpayConfig } from "@/lib/subscriptions/razorpay";
import { currentSubscription, reconcileSubscription } from "@/lib/subscriptions/service";
import { getSubsClient } from "@/lib/subscriptions/cashfree";
import BillingClient, { type BillingData } from "./BillingClient";
import { parsePlanParam } from "@/lib/planCopy";
import { cookies } from "next/headers";
import { inOnboardingUpgrade, ONBOARDING_UPGRADE_COOKIE } from "@/lib/onboardingUpgrade";
import { markLeadPaid } from "@/lib/leads";

export const dynamic = "force-dynamic";

/** The owner's plan page: current plan, next bill, payment method, invoices, upgrade / downgrade / cancel. India: rupees via Cashfree. International: dollars via Razorpay (when switched on). */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ subscription_id?: string; plan?: string; from?: string; plan_order?: string; mandate_error?: string; mandate?: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.businessId) redirect("/login");
  const businessId = session.user.businessId;

  // Back from Cashfree's authorisation page: ask Cashfree where it stands, so the plan activates even before the webhook arrives.
  const { subscription_id: returned, plan: planParam, from, plan_order: planOrder, mandate_error: mandateError, mandate: mandateParam } = await searchParams;
  // The final step of onboarding (?from=onboarding, or the cookie the wizard set, because Cashfree returns without our query): the same checkout in an onboarding frame.
  const onboardingMode = inOnboardingUpgrade(from, (await cookies()).get(ONBOARDING_UPGRADE_COOKIE)?.value);
  let returnState: string | null = null;
  if (returned && /^calvy_sub_/.test(returned)) {
    const owned = await prisma.subscription.findFirst({ where: { cashfreeSubscriptionId: returned, businessId }, select: { id: true } });
    if (owned) returnState = await reconcileSubscription(returned).catch(() => "pending");
  }

  // India on Razorpay: back from the first-period payment page. Ask Razorpay itself whether the order was paid, so the plan is active before any webhook arrives.
  if (planOrder && /^[A-Za-z0-9_-]{1,64}$/.test(planOrder)) {
    const owned = await prisma.subscription.findFirst({ where: { id: planOrder, businessId, gateway: "RAZORPAY" }, select: { id: true } });
    if (owned) {
      const r = await reconcilePlanOrder(planOrder).catch(() => "pending" as const);
      returnState = r === "activated" ? "activated" : r === "pending" ? "pending" : null;
    }
  }
  // A mandate or subscription the owner authorised on Razorpay's own page (or whose window they closed) may be waiting on a webhook: ask Razorpay.
  const waiting = await prisma.subscription.findFirst({ where: { businessId, gateway: "RAZORPAY", OR: [{ state: "PENDING" }, { autoRenewPending: true }], createdAt: { gte: new Date(new Date().getTime() - 2 * 86_400_000) } }, select: { rzpSubscriptionId: true, pendingMandateId: true, state: true } });
  const waitingId = waiting?.pendingMandateId ?? (waiting?.state === "PENDING" ? waiting.rzpSubscriptionId : null);
  if (waitingId && razorpayConfig().ok) await reconcileIntlSubscription(waitingId).catch(() => undefined);

  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { plan: true, planStatus: true, currency: true, planOverridePlan: true, planOverrideUntil: true, intendedPlan: true, ownerId: true } });
  if (!business) redirect("/login");
  const owner = await prisma.user.findUnique({ where: { id: business.ownerId }, select: { email: true, emailVerified: true } });
  const sub = await currentSubscription(prisma, businessId);
  const invoices = await prisma.subscriptionInvoice.findMany({ where: { businessId }, orderBy: { issuedAt: "desc" }, take: 36 });
  const now = new Date();
  const above = plansAboveNoAfaLimit();
  const gateway = billingGateway(business);
  const currency = billingCurrencyOf(business);
  const priceList = REGION_PRICING[currency === "INR" ? "IN" : "INTL"];

  const activePlan = normalizePlanId(business.plan);
  const paidActive = activePlan === "professional" || activePlan === "business";
  // A paid plan that is active is the lead's converted_paid, whichever way it got activated (return handler, confirm, webhook).
  if (paidActive) await markLeadPaid(prisma, session.user.id, activePlan).catch(() => undefined);
  const intended = parsePlanParam(planParam) ?? parsePlanParam(business.intendedPlan);

  const data: BillingData = {
    verify: { email: owner?.email ?? session.user.email ?? "", verified: !!owner?.emailVerified },
    isIndia: currency === "INR",
    gateway,
    currency,
    intlOn: planBillingOn(business) && razorpayConfig().ok,
    mandateDone: mandateParam === "done",
    mandateError: mandateError ? mandateError.slice(0, 120) : null,
    subscriptionGateway: sub?.gateway === "CASHFREE" ? "CASHFREE" : "RAZORPAY",
    // India: "finish" = a paid (or free) first period is running with no authorised mandate; "change" = a lower plan or a new payment method needs a new mandate.
    mandateReason: !sub || sub.gateway !== "RAZORPAY" || sub.currency !== "INR" || !sub.autoRenewPending || sub.state === "ENDED" ? null : sub.rzpSubscriptionId ? "change" : "finish",
    billingMode: sub && sub.gateway === "RAZORPAY" ? (sub.billingMode === "LINKS" ? "LINKS" : "RECURRING") : null,
    renewalLinkUrl: sub && sub.gateway === "RAZORPAY" ? sub.renewalLinkUrl : null,
    // India plan billing also needs Calvy's Cashfree keys; without them the page says payments are being set up.
    paymentsOn: isFeatureEnabled("onlinePayments") && (currency === "INR" ? indiaPlansReady(getSubsClient) : razorpayConfig().ok),
    planId: normalizePlanId(business.plan),
    planLabel: planName(normalizePlanId(business.plan), currency),
    override: overrideActive(business, now) ? { planLabel: planName(business.planOverridePlan ?? ""), until: business.planOverrideUntil?.toISOString() ?? null } : null,
    returnState,
    preselectPlan: onboardingMode ? intended : parsePlanParam(planParam),
    onboarding: onboardingMode ? { plan: intended, paid: paidActive } : null,
    subscription: sub && (sub.state !== "PENDING" || sub.autoRenewPending) ? {
      state: sub.state, planId: sub.planId, planLabel: planName(sub.planId, currency), interval: sub.interval, amountMinor: sub.amountMinor,
      periodEnd: sub.currentPeriodEnd?.toISOString() ?? null, method: sub.paymentMethodLabel,
      pendingPlanId: sub.pendingPlanId, pendingPlanLabel: sub.pendingPlanId ? (sub.pendingPlanId === "free" ? "Free (cancelled)" : planName(sub.pendingPlanId)) : null, pendingInterval: sub.pendingInterval,
      graceUntil: sub.graceUntil?.toISOString() ?? null, endedReason: sub.endedReason,
    } : null,
    // India: Business is "Contact sales" for new buyers; only a business already on it still sees it.
    plans: PAID_PLANS.filter((id) => !(currency === "INR" && id === "business" && business.plan !== "business")).map((id) => ({
      id, name: planName(id, currency), blurb: priceList.plans.find((p) => p.id === id)?.description ?? "",
      features: (priceList.plans.find((p) => p.id === id)?.features ?? []).filter((f) => !isFeatureHeading(f)).slice(0, 6),
      prices: Object.fromEntries(INTERVALS.map((i) => [i, planPriceInCurrency(currency, id, i)])) as Record<"MONTHLY" | "YEARLY", number>,
    })),
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, kind: i.kind, issuedAt: i.issuedAt.toISOString(), amountMinor: i.amountMinor, planLabel: planName(i.planId, currency), interval: i.interval })),
    extraAuthPlans: above.map((a) => `${planName(a.planId)} ${a.interval === "YEARLY" ? "yearly" : "monthly"}`),
  };
  return <BillingClient data={data} />;
}
