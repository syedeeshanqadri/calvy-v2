"use client";
import Image from "next/image";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { useBilling } from "@/components/providers/BillingProvider";
import { useClinicBrand } from "@/components/providers/ShellProvider";
import { ShareButton } from "@/components/clinic/ShareButton";
import { AccountMenu } from "./AccountMenu";
import { MenuLink, PremiumGroup, useClinicMenu } from "./ClinicMenuItems";

/** The Free clinic's side panel (1024px and up): 248px, 68px collapsed, never scrolls with the page. Phones keep their bottom bar. */
export function ClinicSideNav({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const billing = useBilling();
  const brand = useClinicBrand();
  const groups = useClinicMenu();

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
        {groups.map((g) => (
          <div key={g.title} role="group" aria-label={g.title}>
            {!collapsed && <p className="cs-group">{g.title}</p>}
            {g.items.map((item) => <MenuLink key={item.href} item={item} collapsed={collapsed} />)}
          </div>
        ))}
        <PremiumGroup collapsed={collapsed} />
      </nav>

      <div className="cs-foot">
        <ShareButton variant="side" collapsed={collapsed} />
        <AccountMenu variant="side" collapsed={collapsed} />
      </div>
    </aside>
  );
}
