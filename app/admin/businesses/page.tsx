import { TableCard, TruncCell } from "@/components/admin/TableCard";
import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/auth";
import { businessFilterSchema, listBusinesses } from "@/lib/admin/businesses";
import { PACK_IDS } from "@/lib/packs/types";
import { SITE_STATE_FILTERS } from "@/lib/admin/siteStatus";
import { OwnerVerifiedBadge, SiteStatusBadge } from "@/components/admin/SiteStatusBadge";

export const dynamic = "force-dynamic";

const field = "h-10 rounded-xl border border-[#e8e6e0] bg-white px-3 text-sm";

export default async function AdminBusinessesPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const raw = await props.searchParams;
  const parsed = businessFilterSchema.safeParse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
  const f = parsed.success ? parsed.data : businessFilterSchema.parse({});
  const { rows, total, pages } = await listBusinesses(f);

  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...over })) if (v !== undefined && v !== "" && !(k === "page" && v === 1)) p.set(k, String(v));
    return `/admin/businesses?${p}`;
  };

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h1 className="font-syne font-bold text-2xl">Businesses</h1><p className="text-sm text-[#6b6b80]">{total} found</p></div>
        <Link href="/admin/businesses/new" className="h-10 px-4 inline-flex items-center rounded-xl bg-accent text-white text-sm font-semibold">Create business</Link>
      </div>

      <form method="get" className="flex flex-wrap gap-2 items-end" aria-label="Filters">
        <input name="q" defaultValue={f.q} placeholder="Search name, address or owner email" className={`${field} w-64`} aria-label="Search" />
        <select name="pack" defaultValue={f.pack ?? ""} className={field} aria-label="Business type"><option value="">Any type</option>{PACK_IDS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
        <select name="region" defaultValue={f.region ?? ""} className={field} aria-label="Region"><option value="">Any region</option><option value="IN">India</option><option value="INTL">International</option></select>
        <select name="plan" defaultValue={f.plan ?? ""} className={field} aria-label="Plan"><option value="">Any plan</option><option value="free">free</option><option value="professional">professional</option><option value="business">business</option></select>
        <select name="status" defaultValue={f.status ?? ""} className={field} aria-label="Status"><option value="">Any status</option><optgroup label="Public site">{SITE_STATE_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup><optgroup label="Activity"><option value="active">Active (booked in 30 days)</option><option value="dormant">Dormant</option></optgroup></select>
        <label className="text-xs text-[#6b6b80]">Signed up from<input type="date" name="from" defaultValue={f.from} className={`${field} block`} /></label>
        <label className="text-xs text-[#6b6b80]">to<input type="date" name="to" defaultValue={f.to} className={`${field} block`} /></label>
        <button type="submit" className="h-10 px-4 rounded-xl border border-[#e8e6e0] bg-white text-sm font-semibold">Filter</button>
        <Link href="/admin/businesses" className="h-10 px-2 inline-flex items-center text-sm text-[#6b6b80] hover:underline">Clear</Link>
      </form>

      <TableCard minWidth={980} label="Businesses">
          <thead><tr className="bg-[#fafaf8] text-left text-xs text-[#6b6b80]">{["Business", "Owner", "Type", "Region", "Plan", "Status", "Bookings", "Signed up", "Came from"].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className="border-t border-[#f0ede8] hover:bg-[#fafaf8]">
                <td className="px-4 py-3 max-w-[260px]"><Link href={`/admin/businesses/${b.id}`} title={b.name} className="block truncate font-semibold hover:underline">{b.name}</Link><div className="text-xs text-[#6b6b80]">{b.slug}</div></td>
                <td className="px-4 py-3 text-[#6b6b80]">{b.owner.email}<OwnerVerifiedBadge verified={!!b.owner.emailVerified} />{b.owner.ownershipTransferredAt && <span data-testid="ownership-badge" title={`Taken over by a verified sign-in on ${b.owner.ownershipTransferredAt.toISOString().slice(0, 10)}; the account already had bookings. Review.`} className="ml-2 inline-block rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold align-middle">Ownership transferred</span>}</td>
                <td className="px-4 py-3">{b.packId}</td>
                <td className="px-4 py-3">{b.region}</td>
                <td className="px-4 py-3">{b.plan}{b.planOverridePlan ? <span className="ml-1 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">override</span> : null}</td>
                <td className="px-4 py-3"><SiteStatusBadge business={b} /></td>
                <td className="px-4 py-3">{b._count.appointments}</td>
                <td className="px-4 py-3 text-[#6b6b80]">{b.createdAt.toISOString().slice(0, 10)}</td>
                <TruncCell max={160} className="text-[#6b6b80]" text={b.owner.signupRef ? `${b.owner.signupRef} (${b.owner.signupSource ?? "?"})` : ""} />
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-[#6b6b80]">No businesses match.</td></tr>}
          </tbody>
        </TableCard>

      <nav className="flex items-center justify-between text-sm" aria-label="Pages">
        <span className="text-[#6b6b80]">Page {f.page} of {pages}</span>
        <span className="flex gap-2">
          {f.page > 1 && <Link href={qs({ page: f.page - 1 })} className="px-3 py-2 rounded-lg border border-[#e8e6e0] bg-white">Previous</Link>}
          {f.page < pages && <Link href={qs({ page: f.page + 1 })} className="px-3 py-2 rounded-lg border border-[#e8e6e0] bg-white">Next</Link>}
        </span>
      </nav>
    </div>
  );
}
