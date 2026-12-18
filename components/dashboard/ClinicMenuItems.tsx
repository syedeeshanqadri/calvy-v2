"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart2, Bell, BadgePercent, Calendar, CalendarDays, ConciergeBell, CreditCard, Crown, Globe, LayoutGrid, LifeBuoy, ListOrdered, Link2, Lock, Megaphone, MessageCircle, Monitor, Receipt, Sparkles, Stethoscope, Users, UserCog, Wrench, Building2, Clock4 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/providers/AccessProvider";
import { useFlags } from "@/components/providers/FlagsProvider";
import { CLINIC_MENU, PREMIUM_MENU, type MenuIcon, type MenuItem } from "@/lib/clinicMenu";

const ICONS: Record<MenuIcon, typeof Users> = {
  queue: ListOrdered, reception: ConciergeBell, appointments: Calendar, calendar: CalendarDays, patients: Users, doctors: UserCog, services: Wrench, availability: Clock4,
  booking: Link2, website: Globe, all: LayoutGrid, clinic: Building2, notifications: Bell, team: Stethoscope, billing: Sparkles, payments: CreditCard, support: LifeBuoy,
  analytics: BarChart2, expenses: Receipt, offers: BadgePercent, vip: Crown, whatsapp: MessageCircle, tv: Monitor, broadcasts: Megaphone,
};

/** The grouped clinic menu for whoever is signed in (a doctor or reception login only sees what their permissions open), then the locked Premium group. */
export function useClinicMenu() {
  const { allows, isOwner } = useAccess();
  const flags = useFlags();
  const ok = (i: MenuItem) => allows(i.href) && (!i.ownerOnly || isOwner) && (!i.flag || flags[i.flag]);
  return CLINIC_MENU.map((g) => ({ ...g, items: g.items.filter(ok) })).filter((g) => g.items.length > 0);
}

const isActive = (pathname: string, href: string) => pathname === href || (href !== "/dashboard/settings" && pathname.startsWith(href + "/")) ;

export function MenuLink({ item, collapsed, onNavigate, className = "cs-item", activeClass = "cs-active" }: { item: MenuItem; collapsed?: boolean; onNavigate?: () => void; className?: string; activeClass?: string }) {
  const pathname = usePathname();
  const Icon = ICONS[item.icon];
  const active = isActive(pathname, item.href);
  return (
    <Link href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} title={collapsed ? item.label : undefined} className={cn(className, active && activeClass)}>
      <Icon size={18} aria-hidden="true" />
      {collapsed ? <span className="sr-only">{item.label}</span> : <span>{item.label}</span>}
    </Link>
  );
}

/** The locked Premium group: visible, small lock, not clickable. */
export function PremiumGroup({ collapsed, headingClass = "cs-group" }: { collapsed?: boolean; headingClass?: string }) {
  return (
    <div data-testid="premium-group" role="group" aria-label="Premium, coming soon">
      {!collapsed && <p className={headingClass}>Premium</p>}
      {PREMIUM_MENU.map((p) => {
        const Icon = ICONS[p.icon];
        return (
          <div key={p.slug} data-testid={`premium-${p.slug}`} aria-disabled="true" title={`${p.label}: Premium · coming soon`} className="cs-item cs-locked">
            <Icon size={18} aria-hidden="true" />
            {collapsed ? <span className="sr-only">{p.label}, Premium, coming soon</span> : (
              <span className="cs-locked-text"><span>{p.label}</span><small>Premium · coming soon</small></span>
            )}
            <Lock size={13} aria-hidden="true" className="cs-lock" />
          </div>
        );
      })}
    </div>
  );
}

