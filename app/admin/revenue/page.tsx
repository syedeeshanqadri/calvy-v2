import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/auth";
import { loadAdminRefunds } from "@/lib/admin/refunds";
import { loadMoneyRows } from "@/lib/admin/calvyMoney";
import { formatMoney, monthlyNet, summarise, tileValue, type ModeSplit } from "@/lib/admin/money";
import { formatCurrencyAmount } from "@/lib/currency";
import { ModeBadge } from "@/components/admin/ModeBadge";

export const dynamic = "force-dynamic";

function Tile({ label, split, currency, sandbox, tone }: { label: string; split: ModeSplit; currency: string; sandbox: boolean; tone?: "neg" }) {
  const v = tileValue(split, currency, sandbox);
  return (
    <div className="bg-white rounded-2xl border border-[#e8e6e0] p-5">
      <p className={`font-syne font-bold text-2xl ${tone === "neg" && split.live < 0 ? "text-red-700" : ""}`}>{v.main}</p>
      <p className="text-[#6b6b80] text-xs mt-1">{label} · live</p>
      {v.sandbox !== null && <p className="text-xs mt-2 text-slate-600"><ModeBadge mode="SANDBOX" /> <span className="ml-1">{v.sandbox}</span></p>}
    </div>
  );
}

/** Calvy's own money only: booking fees and plan payments (per currency, never added together), net of auto-refunds and chargebacks. Live by default; sandbox on request. */
export default async function CalvyRevenuePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const sandbox = sp.sandbox === "1";
  const now = new Date();
  const rows = await loadMoneyRows();
  const summary = summarise(rows);
  // INR and USD are always shown (a zero tile is information), plus any other currency that has money.
  const currencies = [...new Set(["INR", "USD", ...summary.map((s) => s.currency)])];
  const empty = { fees: { live: 0, sandbox: 0 }, plans: { live: 0, sandbox: 0 }, refunds: { live: 0, sandbox: 0 }, net: { live: 0, sandbox: 0 } };
  const series = monthlyNet(rows, sandbox, now);
  const refunds = await loadAdminRefunds();

  return (
    <div className="min-w-0 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-syne font-bold text-2xl">Calvy revenue</h1>
          <p className="text-[#6b6b80] text-sm mt-1">Only what Calvy itself earned: booking fees and plan subscriptions, net of auto-refunds and chargebacks. Each currency stands alone. What businesses earned is under <Link href="/admin/bookings-value" className="underline">Bookings value (GMV)</Link>.</p>
        </div>
        <div className="flex items-center gap-2 text-sm" role="group" aria-label="Which money">
          <Link href="/admin/revenue" aria-current={!sandbox ? "true" : undefined} className={`rounded-xl px-3 py-2 border ${!sandbox ? "bg-[#0f0f1a] text-white border-[#0f0f1a]" : "border-[#e8e6e0] bg-white"}`}>Live only</Link>
          <Link href="/admin/revenue?sandbox=1" aria-current={sandbox ? "true" : undefined} className={`rounded-xl px-3 py-2 border ${sandbox ? "bg-[#0f0f1a] text-white border-[#0f0f1a]" : "border-[#e8e6e0] bg-white"}`}>Include sandbox</Link>
        </div>
      </div>

      {currencies.map((c) => {
        const s = summary.find((x) => x.currency === c) ?? { currency: c, ...empty };
        const points = series[c] ?? [];
        const max = Math.max(...points.map((p) => Math.abs(p.netMinor)), 1);
        return (
          <section key={c} aria-label={`Calvy revenue in ${c}`} className="space-y-4">
            <h2 className="font-syne font-semibold text-lg">{c === "INR" ? "Rupees (INR)" : c === "USD" ? "US dollars (USD)" : c}</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {c === "INR" && <Tile label="Booking fees" split={s.fees} currency={c} sandbox={sandbox} />}
              <Tile label={c === "INR" ? "Plan subscriptions (INR)" : `Plan subscriptions (${c})`} split={s.plans} currency={c} sandbox={sandbox} />
              <Tile label="Auto-refunds & chargebacks" split={s.refunds} currency={c} sandbox={sandbox} tone="neg" />
              <Tile label="Net" split={s.net} currency={c} sandbox={sandbox} />
            </div>
            <div className="bg-white rounded-2xl border border-[#e8e6e0] p-6">
              <h3 className="font-syne font-semibold text-[15px] mb-6">Calvy net revenue in {c}, by month (last 6 months, {sandbox ? "live + sandbox" : "live"})</h3>
              {points.length === 0 ? <p className="text-sm text-[#6b6b80]">No {sandbox ? "" : "live "}revenue in {c} yet.</p> : (
                <div className="flex items-end gap-3 h-40">
                  {points.map((p) => (
                    <div key={p.month} className="flex-1 flex flex-col items-center gap-2">
                      <span className="text-xs font-semibold text-[#3d3d4d]">{formatMoney(p.netMinor, c)}</span>
                      <div className="w-full bg-[#f0ede8] rounded-t-lg relative" style={{ height: "80px" }}>
                        <div className={`absolute bottom-0 left-0 right-0 rounded-t-lg ${p.netMinor < 0 ? "bg-red-400" : "bg-accent"}`} style={{ height: `${Math.max((Math.abs(p.netMinor) / max) * 100, 2)}%` }} />
                      </div>
                      <span className="text-[10px] text-[#6b6b80]">{p.month}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        );
      })}

      <div className="min-w-0 max-w-full bg-white rounded-2xl border border-[#e8e6e0] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#f0ede8]">
          <h2 className="font-syne font-semibold text-[15px]">Auto-refunds &amp; chargebacks</h2>
          <p className="text-[#6b6b80] text-xs mt-1">Calvy issues no refunds, so every row here is an exception (a gateway auto-refund or a chargeback) and the team is emailed. Calvy&apos;s own money only: the booking fee and plan payments. Fee reversed in the ledger: {formatCurrencyAmount(refunds.feeReversedMinor / 100, "INR")}</p>
        </div>
        {refunds.rows.length === 0 ? (
          <div className="p-8 text-center text-[#6b6b80] text-sm">No auto-refunds or chargebacks recorded</div>
        ) : (
          <div className="max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label="Auto-refunds and chargebacks" tabIndex={0}>
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="bg-[#fafaf8] border-b border-[#f0ede8]">{["When", "Type", "Business", "Reference", "Refunded", "Of"].map((h) => <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-[#6b6b80] first:pl-6 last:pr-6">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-[#f5f3ef]">
                {refunds.rows.map((r) => (
                  <tr key={`${r.kind}:${r.refId}`} className="hover:bg-[#fafaf8] transition-colors">
                    <td className="px-4 py-3 pl-6 text-xs text-[#6b6b80]">{r.when.toISOString().slice(0, 16).replace("T", " ")}</td>
                    <td className="px-4 py-3">{r.kind}</td>
                    <td className="px-4 py-3 font-semibold">{r.business}</td>
                    <td className="px-4 py-3 text-xs text-[#6b6b80]">{r.refId}</td>
                    <td className="px-4 py-3 font-syne font-bold">{formatMoney(r.refundedMinor, r.currency)}{r.full ? " (full)" : " (partial)"}</td>
                    <td className="px-4 py-3 pr-6 text-[#6b6b80]">{formatMoney(r.amountMinor, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
