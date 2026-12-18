"use client";
import { releaseThisDevice } from "@/components/dashboard/PushSetup";
import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  LayoutDashboard, CalendarDays, Calendar, Users, MoreHorizontal, X,
  UserCog, CreditCard, Wallet, BarChart2, Wrench, Link2, Globe,
  Sparkles, SlidersHorizontal, LogOut, Megaphone, Receipt, ListOrdered, Bell, BadgePercent,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/providers/AccessProvider";
import { useFlags } from "@/components/providers/FlagsProvider";
import type { FeatureFlag } from "@/lib/flags";
import { useTerms } from "@/components/providers/TermsProvider";
import type { TermKey } from "@/lib/packs/types";
import { useBilling } from "@/components/providers/BillingProvider";
import { useFreeClinicShell } from "@/components/providers/ShellProvider";
import { PlanBadge } from "@/components/dashboard/PlanBadge";
import { MenuLink, PremiumGroup, useClinicMenu } from "@/components/dashboard/ClinicMenuItems";

const PRIMARY: { label: string; href: string; icon: typeof LayoutDashboard; exact?: boolean; term?: TermKey }[] = [
  { label: "Today", href: "/dashboard", icon: LayoutDashboard, exact: true },
  { label: "Calendar", href: "/dashboard/calendar", icon: CalendarDays },
  { term: "client", label: "Clients", href: "/dashboard/clients", icon: Users },
];

// Token businesses live in the queue all day: it takes Calendar's place in the bar (Calendar moves to More).
const QUEUE_ITEM = { label: "Queue", href: "/dashboard/queue", icon: ListOrdered };
const CALENDAR_ITEM = PRIMARY[1];

const ALL_MORE_ITEMS: { label: string; href: string; icon: typeof UserCog; flag?: FeatureFlag; term?: TermKey; billing?: boolean }[] = [
  { term: "appointment", label: "Bookings", href: "/dashboard/appointments", icon: Calendar },
  { label: "Staff", href: "/dashboard/staff", icon: UserCog },
  { label: "Payments", href: "/dashboard/payments", icon: CreditCard, flag: "payments" },
  { label: "Analytics", href: "/dashboard/analytics", icon: BarChart2 },
  { label: "Expenses", href: "/dashboard/expenses", icon: Receipt },
  { term: "service", label: "Services", href: "/dashboard/services", icon: Wrench },
  { label: "Offers", href: "/dashboard/offers", icon: BadgePercent },
  { label: "Broadcasts", href: "/dashboard/broadcasts", icon: Megaphone, flag: "broadcasts" },
  { label: "Booking Page", href: "/dashboard/booking-page", icon: Link2 },
  { label: "Website", href: "/dashboard/website", icon: Globe },
  { label: "Plan & billing", href: "/dashboard/billing", icon: Sparkles, billing: true },
  { label: "Phone alerts", href: "/dashboard/alerts", icon: Bell },
  { label: "Settings", href: "/dashboard/settings", icon: SlidersHorizontal },
];

const CLINIC_BAR = [
  { label: "Queue", href: "/dashboard/queue", icon: ListOrdered },
  { label: "Reception", href: "/dashboard/reception", icon: Users },
  { label: "Appointments", href: "/dashboard/appointments", icon: Calendar },
  { label: "Patients", href: "/dashboard/clients", icon: Users },
];

export function BottomNav() {
  const pathname = usePathname();
  const flags = useFlags();
  const { allows, isOwner } = useAccess();
  const clinicGroups = useClinicMenu();
  const { t, tokenMode } = useTerms();
  const labelOf = (i: { label: string; term?: TermKey }) => (i.term ? t(i.term, { plural: true, cap: true }) : i.label);
  const freeClinic = useFreeClinicShell();
  // The Free clinic shell has a side panel from 1024px; every other business from 768px.
  const hideAt = freeClinic ? "lg:hidden" : "md:hidden";
  const bar = freeClinic
    ? CLINIC_BAR.filter((i) => allows(i.href)).filter((i) => i.href !== "/dashboard/reception" || !isOwner)
    : (tokenMode ? PRIMARY.map((i) => (i === CALENDAR_ITEM ? QUEUE_ITEM : i)) : PRIMARY).filter((i) => allows(i.href));
  const billing = useBilling();
  // Plan & billing is always listed: a team member sees it greyed out with the reason instead of not finding it.
  const MORE_ITEMS = (freeClinic ? ALL_MORE_ITEMS.filter((i) => "billing" in i && i.billing) : [...(tokenMode ? [CALENDAR_ITEM] : []), ...ALL_MORE_ITEMS]).filter((i) => ("billing" in i && i.billing) || ((!("flag" in i) || !i.flag || flags[i.flag]) && allows(i.href)));
  const [showMore, setShowMore] = useState(false);

  const isMoreActive = freeClinic ? !bar.some((b) => pathname.startsWith(b.href)) : MORE_ITEMS.some(item => pathname.startsWith(item.href));

  useEffect(() => {
    if (!showMore) return;
    const handleKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowMore(false); };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [showMore]);

  return (
    <>
      {/* More sheet backdrop */}
      {showMore && (
        <div
          className={cn("fixed inset-0 z-40 bg-black/40", hideAt)}
          onClick={() => setShowMore(false)}
        />
      )}

      {/* More sheet */}
      <div
        className={cn(
          hideAt, "fixed bottom-0 left-0 right-0 z-50 bg-white rounded-t-3xl shadow-2xl border-t border-[#e8e6e0] transition-transform duration-300 ease-out",
          showMore ? "translate-y-0" : "translate-y-full"
        )}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-[#e8e6e0]" />
        </div>

        <div className="flex items-center justify-between px-5 py-3">
          <p className="font-syne font-bold text-base">{freeClinic ? "Menu" : "More"}</p>
          <button
            onClick={() => setShowMore(false)}
            aria-label="Close menu"
            className="p-1.5 rounded-xl text-[#6b6b80] hover:bg-[#f8f7f4] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {freeClinic && (
          <div className="cs-sheet-menu px-3 pb-3 overflow-y-auto" style={{ maxHeight: "58dvh" }} data-testid="clinic-menu-sheet">
            {clinicGroups.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <p className="cs-group">{g.title}</p>
                {g.items.map((item) => <MenuLink key={item.href} item={item} onNavigate={() => setShowMore(false)} className="cs-item cs-sheet-item" />)}
              </div>
            ))}
            <PremiumGroup />
          </div>
        )}
        <div className={cn("grid grid-cols-3 gap-2 px-4 pb-3", freeClinic && "hidden")}>
          {MORE_ITEMS.map(item => {
            const isActive = pathname.startsWith(item.href);
            if ("billing" in item && item.billing && !billing.available) {
              return (
                <div key={item.href} data-testid="more-billing-unavailable" role="note" className="flex flex-col items-center gap-1 p-3 rounded-2xl text-[#6b6b80] opacity-80">
                  <item.icon size={20} strokeWidth={1.5} />
                  <span className="text-[11px] font-medium text-center leading-tight">{labelOf(item)}</span>
                  <span className="text-[10px] leading-tight text-center text-[#6b6b80]">Owner only</span>
                </div>
              );
            }
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setShowMore(false)}
                className={cn(
                  "flex flex-col items-center gap-2 p-3 rounded-2xl transition-colors",
                  isActive ? "bg-sky-50 text-sky-700" : "text-[#6b6b80] hover:bg-[#f8f7f4] hover:text-[#0f0f1a]"
                )}
              >
                <item.icon size={20} strokeWidth={isActive ? 2.5 : 1.5} />
                <span className="text-[11px] font-medium text-center leading-tight">{labelOf(item)}</span>
                {"billing" in item && item.billing && <PlanBadge plan={billing.badge} />}
              </Link>
            );
          })}
        </div>

        {!billing.available && billing.reason && <p data-testid="more-billing-reason" className="px-5 pb-2 text-[11px] leading-snug text-[#6b6b80]">Plan &amp; billing: {billing.reason}</p>}

        <div className="px-4 pb-3 pt-1 border-t border-[#f0ede8] mx-4 rounded-xl">
          <button
            onClick={async () => { await releaseThisDevice(); await signOut({ callbackUrl: "/login" }); }}
            className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-sm text-red-500 hover:bg-red-50 transition-colors font-medium"
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>

        <div className="safe-pb-plus-4" />
      </div>

      {/* Bottom tab bar */}
      {/* The home-indicator inset is added ONCE, as padding on the nav itself; the bar's own height is fixed at 3.5rem. */}
      <nav className={cn("fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-[#e8e6e0]", hideAt)} style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className={cn("flex items-stretch", freeClinic ? "h-16" : "h-14")}>
          {bar.map(item => {
            const isActive = "exact" in item && item.exact ? pathname === item.href : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 flex-1 basis-0 min-w-0 transition-colors active:scale-95",
                  isActive ? "text-sky-600" : "text-[#6b6b80]"
                )}
              >
                <item.icon size={22} strokeWidth={isActive ? 2.5 : 1.5} />
                <span className={cn("text-[10px] font-medium", isActive ? "text-sky-600" : "text-[#6b6b80]")}>
                  {labelOf(item)}
                </span>
              </Link>
            );
          })}

          <button
            onClick={() => setShowMore(true)}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 flex-1 basis-0 min-w-0 transition-colors active:scale-95",
              isMoreActive ? "text-sky-600" : "text-[#6b6b80]"
            )}
          >
            <MoreHorizontal size={22} strokeWidth={isMoreActive ? 2.5 : 1.5} />
            <span className={cn("text-[10px] font-medium", isMoreActive ? "text-sky-600" : "text-[#6b6b80]")}>
              {freeClinic ? "Menu" : "More"}
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
