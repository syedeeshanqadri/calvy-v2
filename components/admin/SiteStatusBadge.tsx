import { adminSiteStatus, type AdminSiteInput, type AdminSiteTone } from "@/lib/admin/siteStatus";

const TONE: Record<AdminSiteTone, string> = {
  green: "bg-green-100 text-green-800",
  amber: "bg-amber-100 text-amber-800",
  grey: "bg-[#f0ede8] text-[#4a4a5a]",
  red: "bg-red-100 text-red-700",
};

/** The business's real public state (publicSiteState), as admin screens show it. */
export function SiteStatusBadge({ business }: { business: AdminSiteInput }) {
  const s = adminSiteStatus(business);
  return <span data-testid="site-status" data-state={s.state} className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap align-middle ${TONE[s.tone]}`}>{s.label}</span>;
}

/** Verified / unverified next to an owner's email. */
export function OwnerVerifiedBadge({ verified }: { verified: boolean }) {
  return verified
    ? <span data-testid="owner-verified" className="ml-2 inline-block rounded-full bg-green-100 text-green-800 px-2 py-0.5 text-[10px] font-semibold align-middle">verified</span>
    : <span data-testid="owner-unverified" className="ml-2 inline-block rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold align-middle">unverified</span>;
}
