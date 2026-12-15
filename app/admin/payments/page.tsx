import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/auth";
import { checkoutFallbacks, loadPayments, PAYMENTS_LIMIT, TYPE_LABEL, type PaymentFilters } from "@/lib/admin/paymentsList";
import { formatMoney, gatewayLink, istStamp, STATUS_LABEL, type AdminPayStatus } from "@/lib/admin/money";
import { CopyId } from "@/components/admin/CopyId";
import { PaymentsExport } from "@/components/admin/PaymentsExport";
import { prisma } from "@/lib/prisma";
import { loadDisputes, loadReconcileStatus } from "@/lib/admin/reconcileStatus";
import { ModeBadge } from "@/components/admin/ModeBadge";

export const dynamic = "force-dynamic";

const field = "h-10 rounded-xl border border-[#e8e6e0] px-3 text-sm bg-white";
const STATUS_TONE: Record<AdminPayStatus, string> = { paid: "bg-green-100 text-green-800", failed: "bg-red-100 text-red-800", pending: "bg-amber-100 text-amber-800", refunded: "bg-purple-100 text-purple-800" };

/** Every payment Calvy itself received: the booking fee (Calvy's Razorpay; Cashfree before) and plan payments (Cashfree India, Razorpay international). Not the businesses' own gateway money. */
export default async function AdminPaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const f: PaymentFilters = { from: sp.from, to: sp.to, type: sp.type, status: sp.status, business: sp.business, mode: sp.mode };
  const [rows, fallbacks, reconcile, disputes] = await Promise.all([loadPayments(f), checkoutFallbacks(), loadReconcileStatus(prisma), loadDisputes(prisma)]);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="font-syne font-bold text-2xl">Payments</h1>
        <p className="text-[#6b6b80] text-sm mt-1">Every payment Calvy itself received: the booking fee and plan payments. Money businesses take on their own gateway is not listed here. Times are India time (IST).</p>
        <p className="text-sm mt-2" data-testid="checkout-fallbacks">Razorpay hosted page used instead of the window, last 30 days: <strong>{fallbacks.total}</strong>{fallbacks.total > 0 ? `, of which paid: ${fallbacks.paid}` : ""}</p>
      </div>

      <section aria-label="Reconciliation" data-testid="reconcile-status" className="bg-white rounded-2xl border border-[#e8e6e0] p-4 text-sm space-y-2">
        <h2 className="font-syne font-bold text-lg">Reconciliation</h2>
        <p>
          Last run: <strong>{reconcile.lastRunAt ? istStamp(reconcile.lastRunAt) : "never"}</strong>
          {reconcile.stale && <span className="ml-2 inline-block rounded-full text-xs font-bold px-2.5 py-0.5 bg-red-100 text-red-800">not running: check the cron</span>}
          {reconcile.lastCounts && <span className="text-[#6b6b80]"> · looked at {reconcile.lastCounts.paymentsChecked} orders, {reconcile.lastCounts.subscriptionsChecked} plan sign-ups, {reconcile.lastCounts.disputesChecked} disputes; corrected {reconcile.lastCounts.paymentsCorrected + reconcile.lastCounts.subscriptionsCorrected + reconcile.lastCounts.renewalsCorrected + reconcile.lastCounts.mandatesCorrected + reconcile.lastCounts.refundsCorrected + reconcile.lastCounts.disputesCorrected}, errors {reconcile.lastCounts.errors}</span>}
        </p>
        {reconcile.mismatches.length === 0 ? (
          <p className="text-green-800" data-testid="reconcile-clean">Last 7 days ({reconcile.weekRuns} runs): everything matched the gateway, nothing needed correcting.</p>
        ) : (
          <div data-testid="reconcile-mismatches">
            <p className="text-amber-800">Last 7 days ({reconcile.weekRuns} runs): the gateway and our records differed here, and the reconciliation fixed them (a webhook was missed or not applied):</p>
            <ul className="list-disc pl-5">{reconcile.mismatches.map((m) => <li key={m.label}>{m.label}: <strong>{m.corrected}</strong>{m.checked ? ` of ${m.checked} checked` : ""}</li>)}</ul>
          </div>
        )}
      </section>

      <section aria-label="Disputes" data-testid="disputes" className="bg-white rounded-2xl border border-[#e8e6e0] p-4 text-sm space-y-2">
        <h2 className="font-syne font-bold text-lg">Disputes</h2>
        <p className="text-[#6b6b80]">Chargebacks raised against payments Calvy received (from Razorpay). Answer them in the Razorpay dashboard before the date shown. Calvy issues no refunds, so nothing here changes a booking or a plan.</p>
        {disputes.length === 0 ? <p data-testid="disputes-empty">No disputes.</p> : (
          <div className="overflow-x-auto" role="region" aria-label="Dispute list" tabIndex={0}>
            <table className="w-full min-w-[720px]">
              <thead><tr className="text-left text-xs text-[#6b6b80]">{["Raised (IST)", "Dispute", "Payment", "Amount", "Reason", "Phase", "Status", "Answer by (IST)"].map((h) => <th key={h} className="px-2 py-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-[#f5f3ef]">
                {disputes.map((d) => (
                  <tr key={d.id}>
                    <td className="px-2 py-2 whitespace-nowrap text-xs">{istStamp(d.createdAt)}</td>
                    <td className="px-2 py-2"><CopyId value={d.providerDisputeId} /></td>
                    <td className="px-2 py-2"><CopyId value={d.providerPaymentId} /></td>
                    <td className="px-2 py-2 whitespace-nowrap font-bold">{formatMoney(d.amountMinor, d.currency)}</td>
                    <td className="px-2 py-2">{d.reason ?? "-"}</td>
                    <td className="px-2 py-2">{d.phase ?? "-"}</td>
                    <td className="px-2 py-2"><span className={`inline-block rounded-full text-xs font-bold px-2.5 py-0.5 ${d.status === "OPEN" || d.status === "UNDER_REVIEW" ? "bg-amber-100 text-amber-800" : d.status === "WON" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>{d.status.replace("_", " ").toLowerCase()}</span></td>
                    <td className="px-2 py-2 whitespace-nowrap text-xs">{d.respondBy ? istStamp(d.respondBy) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Filters">
        <label className="text-xs text-[#6b6b80]">From<input type="date" name="from" defaultValue={sp.from ?? ""} className={`${field} block`} /></label>
        <label className="text-xs text-[#6b6b80]">To<input type="date" name="to" defaultValue={sp.to ?? ""} className={`${field} block`} /></label>
        <label className="text-xs text-[#6b6b80]">Type
          <select name="type" defaultValue={sp.type ?? ""} className={`${field} block`}><option value="">All</option>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="text-xs text-[#6b6b80]">Status
          <select name="status" defaultValue={sp.status ?? ""} className={`${field} block`}><option value="">All</option>{(Object.keys(STATUS_LABEL) as AdminPayStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}</select>
        </label>
        <label className="text-xs text-[#6b6b80]">Business<input name="business" defaultValue={sp.business ?? ""} placeholder="Name contains" className={`${field} block w-44`} /></label>
        <label className="text-xs text-[#6b6b80]">Mode
          <select name="mode" defaultValue={sp.mode ?? ""} className={`${field} block`}><option value="">Live and sandbox</option><option value="live">Live only</option><option value="sandbox">Sandbox only</option></select>
        </label>
        <button type="submit" className="min-h-10 px-4 rounded-xl text-sm font-semibold bg-[#0f0f1a] text-white">Apply</button>
        <Link href="/admin/payments" className="min-h-10 inline-flex items-center px-2 text-sm underline">Clear</Link>
      </form>

      <PaymentsExport query={query} />

      <div className="min-w-0 max-w-full bg-white rounded-2xl border border-[#e8e6e0] overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-8 text-center text-[#6b6b80] text-sm">No payments match these filters.</div>
        ) : (
          <div className="max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label="Payments" tabIndex={0}>
            <table className="w-full min-w-[1080px] text-sm">
              <thead>
                <tr className="bg-[#fafaf8] border-b border-[#f0ede8]">
                  {["Date (IST)", "Type", "Business", "Customer", "Amount", "Gateway", "Gateway id", "Status", "Mode"].map((h) => <th key={h} className="text-left px-3 py-3 text-xs font-semibold text-[#6b6b80] first:pl-5 last:pr-5">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f5f3ef]">
                {rows.map((r) => (
                  <tr key={r.key} className="hover:bg-[#fafaf8]">
                    <td className="px-3 py-3 pl-5 whitespace-nowrap text-xs text-[#4b4b5e]">{istStamp(r.at)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{TYPE_LABEL[r.type]}</td>
                    <td className="px-3 py-3 font-semibold">{r.business}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">{r.customer} <span className="text-[#6b6b80]">{r.phoneLast4}</span></td>
                    <td className="px-3 py-3 whitespace-nowrap font-syne font-bold">
                      {formatMoney(r.amountMinor, r.currency)}
                      {r.refundedMinor > 0 && <span className="block text-xs font-normal text-purple-800">refunded {formatMoney(r.refundedMinor, r.currency)}</span>}
                    </td>
                    <td className="px-3 py-3">{r.gateway}{r.fallback ? <span className="block text-xs text-[#6b6b80]">hosted page ({r.fallback})</span> : null}</td>
                    <td className="px-3 py-3"><CopyId value={r.ref} href={gatewayLink(r.gateway, r.ref, r.mode)} /></td>
                    <td className="px-3 py-3"><span className={`inline-block rounded-full text-xs font-bold px-2.5 py-0.5 ${STATUS_TONE[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
                    <td className="px-3 py-3 pr-5"><ModeBadge mode={r.mode} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {rows.length >= PAYMENTS_LIMIT && <p className="text-xs text-[#6b6b80]">Showing the newest {PAYMENTS_LIMIT}. Narrow the dates, or export (the export holds up to 5000 rows).</p>}
    </div>
  );
}
