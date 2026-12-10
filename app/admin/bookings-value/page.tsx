import { requireAdminPage } from "@/lib/admin/auth";
import { loadGmv } from "@/lib/admin/gmv";
import { formatCurrencyAmount } from "@/lib/currency";

export const dynamic = "force-dynamic";

/** Bookings value (GMV): what businesses earned through Calvy. It is NOT Calvy's revenue (that is /admin/revenue). Per currency, never summed across currencies. */
export default async function BookingsValuePage() {
  await requireAdminPage();
  const g = await loadGmv();
  const currencies = [...new Set([...g.allTime.map((x) => x.currency), ...g.thisMonth.map((x) => x.currency)])];
  return (
    <div className="min-w-0 space-y-8">
      <div>
        <h1 className="font-syne font-bold text-2xl">Bookings value (GMV)</h1>
        <p className="text-[#6b6b80] text-sm mt-1">What businesses earned through Calvy. This is <strong>not Calvy revenue</strong> (see Calvy revenue). Each currency is shown on its own and never added to another.</p>
      </div>

      {currencies.length === 0 && <p className="text-sm text-[#6b6b80]">No paid bookings yet.</p>}
      {currencies.map((c) => {
        const all = g.allTime.find((x) => x.currency === c);
        const month = g.thisMonth.find((x) => x.currency === c);
        const series = g.months.map((m) => ({ key: m.key, total: m.byCurrency.find((x) => x.currency === c)?.total ?? 0 }));
        const max = Math.max(...series.map((s) => s.total), 1);
        const tenants = g.tenants.filter((t) => t.currency === c);
        return (
          <section key={c} aria-label={`Bookings value in ${c}`} className="space-y-4">
            <h2 className="font-syne font-semibold text-lg">{c}</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: "All-time value", value: formatCurrencyAmount(all?.total ?? 0, c) },
                { label: "This month", value: formatCurrencyAmount(month?.total ?? 0, c) },
                { label: "This month bookings", value: String(month?.count ?? 0) },
                { label: "Avg per booking (month)", value: month && month.count > 0 ? formatCurrencyAmount(month.total / month.count, c) : formatCurrencyAmount(0, c) },
              ].map((s) => (
                <div key={s.label} className="bg-white rounded-2xl border border-[#e8e6e0] p-5">
                  <p className="font-syne font-bold text-2xl">{s.value}</p>
                  <p className="text-[#6b6b80] text-xs mt-1">{s.label}</p>
                </div>
              ))}
            </div>
            <div className="bg-white rounded-2xl border border-[#e8e6e0] p-6">
              <h3 className="font-syne font-semibold text-[15px] mb-6">Monthly value in {c} (last 6 months)</h3>
              <div className="flex items-end gap-3 h-40">
                {series.map((s) => (
                  <div key={s.key} className="flex-1 flex flex-col items-center gap-2">
                    <span className="text-xs font-semibold text-[#3d3d4d]">{formatCurrencyAmount(s.total, c)}</span>
                    <div className="w-full bg-[#f0ede8] rounded-t-lg relative" style={{ height: "80px" }}>
                      <div className="absolute bottom-0 left-0 right-0 bg-accent rounded-t-lg" style={{ height: `${Math.max((s.total / max) * 100, 2)}%` }} />
                    </div>
                    <span className="text-[10px] text-[#6b6b80]">{s.key}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="min-w-0 max-w-full bg-white rounded-2xl border border-[#e8e6e0] overflow-hidden">
              <div className="px-6 py-4 border-b border-[#f0ede8]"><h3 className="font-syne font-semibold text-[15px]">Top businesses this month ({c})</h3></div>
              {tenants.length === 0 ? <div className="p-6 text-center text-[#6b6b80] text-sm">No paid bookings this month</div> : (
                <div className="max-w-full overflow-x-auto" role="region" aria-label={`Top businesses in ${c}`} tabIndex={0}>
                  <table className="w-full min-w-[520px] text-sm">
                    <thead><tr className="bg-[#fafaf8] border-b border-[#f0ede8]">{["#", "Business", "Owner", "Bookings", "Value"].map((h) => <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-[#6b6b80] first:pl-6 last:pr-6">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-[#f5f3ef]">
                      {tenants.map((t, i) => (
                        <tr key={t.businessId}><td className="px-4 py-3 pl-6 text-[#6b6b80]">#{i + 1}</td><td className="px-4 py-3 font-semibold">{t.name}</td><td className="px-4 py-3 text-xs text-[#6b6b80]">{t.ownerEmail}</td><td className="px-4 py-3">{t.count}</td><td className="px-4 py-3 pr-6 font-syne font-bold">{formatCurrencyAmount(t.total, c)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
