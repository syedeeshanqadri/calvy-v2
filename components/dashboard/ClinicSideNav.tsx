"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Calendar, ChevronLeft, ConciergeBell, ListOrdered, SlidersHorizontal, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/providers/AccessProvider";
import { useBilling } from "@/components/providers/BillingProvider";
import { useClinicBrand } from "@/components/providers/ShellProvider";
import { ShareButton } from "@/components/clinic/ShareButton";
import { AccountMenu } from "./AccountMenu";

const ITEMS = [
  { label: "Queue", href: "/dashboard/queue", icon: ListOrdered },
  { label: "Reception", href: "/dashboard/reception", icon: ConciergeBell },
  { label: "Appointments", href: "/dashboard/appointments", icon: Calendar },
  { label: "Patients", href: "/dashboard/clients", icon: Users },
  { label: "Settings", href: "/dashboard/settings", icon: SlidersHorizontal, ownerOnly: true },
] as const;

/** The Free clinic's side panel (1024px and up): 248px, 68px collapsed, never scrolls with the page. Phones keep their bottom bar. */
export function ClinicSideNav({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const pathname = usePathname();
  const { allows, isOwner } = useAccess();
  const billing = useBilling();
  const brand = useClinicBrand();
  const items = ITEMS.filter((i) => allows(i.href) && (!("ownerOnly" in i) || isOwner));

  return (
    <aside className={cn("cs-side", collapsed && "cs-collapsed")} aria-label="Clinic navigation" data-testid="clinic-side">
      <div className="cs-brand">
        {brand?.logoUrl
          ? <Image src={brand.logoUrl} alt="" width={32} height={32} unoptimized className="cs-logo" />
          : <span className="cs-logo cs-initials" aria-hidden="true">{(brand?.name ?? "C").slice(0, 1).toUpperCase()}</span>}
        {!collapsed && <span style={{ minWidth: 0, flex: 1 }}><span className="cs-name" title={brand?.name}>{brand?.name ?? "Your clinic"}</span><span className="cs-sub">{billing.badge} plan</span></span>}
        <button type="button" onClick={onToggle} className={cn("cs-toggle", collapsed && "cs-rot")} aria-label={collapsed ? "Expand the side panel" : "Collapse the side panel"}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
      </div>

      <nav className="cs-nav" aria-label="Main">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} title={collapsed ? item.label : undefined} className={cn("cs-item", active && "cs-active")}>
              <item.icon size={18} aria-hidden="true" />
              {!collapsed ? <span>{item.label}</span> : <span className="sr-only">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="cs-foot">
        <ShareButton variant="side" collapsed={collapsed} />
        <AccountMenu variant="side" collapsed={collapsed} />
      </div>
    </aside>
  );
}
