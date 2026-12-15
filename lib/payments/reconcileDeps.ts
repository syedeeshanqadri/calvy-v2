// The real gateway calls and state transitions behind lib/payments/reconcile.ts. Kept apart so the reconciliation logic is testable without them.
import { prisma } from "@/lib/prisma";
import { applyPaymentEvent } from "@/lib/payments/events";
import { prismaPaymentEventStore } from "@/lib/payments/db";
import { providerForPayment, settlePaidPayment } from "@/lib/onlinePayment";
import { syncGatewayRefunds } from "@/lib/payments/refunds";
import { getSubsClient } from "@/lib/subscriptions/cashfree";
import { reconcileCharge, reconcileMandate, reconcileSubscription } from "@/lib/subscriptions/service";
import { reconcileIntlSubscription } from "@/lib/subscriptions/razorpayService";
import { makeRazorpayClient, razorpayConfig } from "@/lib/subscriptions/razorpay";
import { parseDisputeEntity, recordDispute } from "@/lib/payments/disputes";
import { notifyNewDispute } from "@/lib/payments/disputeAlert";
import type { ReconcileDeps } from "@/lib/payments/reconcile";

export const defaultReconcileDeps: ReconcileDeps = {
  providerFor: (p) => providerForPayment(p),
  async applyPaid(p) {
    // The same event id the customer's return page uses: whichever of the two gets there first applies it, the other is a no-op.
    const out = await applyPaymentEvent(prismaPaymentEventStore, p.provider as never, {
      eventId: `reconcile:${p.providerOrderId}`, kind: "PAID", providerOrderId: p.providerOrderId, amountMinor: null, method: null, paymentRef: null,
    }, { gatewayId: p.gatewayId });
    return out.result === "updated";
  },
  settle: (id) => settlePaidPayment(id),
  async syncRefunds(p, provider) {
    const out = await syncGatewayRefunds(prisma, p, provider, "reconcile");
    return out.result === "applied";
  },
  // Without Calvy's Cashfree keys there is nothing to ask: old Cashfree rows are left as they are, not counted as errors.
  async cashfreeSubscription(id) {
    const client = getSubsClient();
    if (!client) return "none";
    const before = await prisma.subscription.findUnique({ where: { cashfreeSubscriptionId: id }, select: { state: true } });
    await reconcileSubscription(id, client);
    const after = await prisma.subscription.findUnique({ where: { cashfreeSubscriptionId: id }, select: { state: true } });
    return before?.state !== after?.state ? "corrected" : "none";
  },
  razorpaySubscription: (id) => reconcileIntlSubscription(id),
  cashfreeCharge: async (id) => (getSubsClient() ? reconcileCharge(id) : "none"),
  cashfreeMandate: async (id) => (getSubsClient() ? reconcileMandate(id) : "none"),
  async disputes() {
    const cfg = razorpayConfig();
    if (!cfg.ok) return null;
    const list = await makeRazorpayClient(cfg.config).listDisputes?.();
    if (!list) return null;
    let checked = 0, corrected = 0;
    for (const raw of list) {
      const d = parseDisputeEntity(raw);
      if (!d) continue;
      checked++;
      const r = await recordDispute(prisma, d);
      if (r !== "unchanged") corrected++;
      if (r === "created") await notifyNewDispute(d).catch(() => {});
    }
    return { checked, corrected };
  },
};
