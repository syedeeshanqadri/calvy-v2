import type { ReconcileCounts } from "@/lib/payments/reconcile";

export interface ReconcileMismatch { label: string; corrected: number; checked: number }

export function mismatchesOf(t: ReconcileCounts): ReconcileMismatch[] {
  const rows: ReconcileMismatch[] = [
    { label: "Orders (booking fee)", corrected: t.paymentsCorrected, checked: t.paymentsChecked },
    { label: "Plan subscriptions", corrected: t.subscriptionsCorrected, checked: t.subscriptionsChecked },
    { label: "Renewal charges", corrected: t.renewalsCorrected, checked: t.renewalsChecked },
    { label: "Subscription status changes", corrected: t.mandatesCorrected, checked: t.mandatesChecked },
    { label: "Refunds", corrected: t.refundsCorrected, checked: t.refundsChecked },
    { label: "Disputes", corrected: t.disputesCorrected, checked: t.disputesChecked },
  ];
  const out = rows.filter((r) => r.corrected > 0);
  if (t.errors > 0) out.push({ label: "Gateway or database errors", corrected: t.errors, checked: 0 });
  return out;
}
