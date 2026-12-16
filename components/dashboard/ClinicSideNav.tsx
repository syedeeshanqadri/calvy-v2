"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import { Calendar, ChevronLeft, ConciergeBell, ListOrdered, LogOut, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/providers/AccessProvider";
import { useBilling } from "@/components/providers/BillingProvider";
import { useClinicBrand } from "@/components/providers/ShellProvider";
import { ShareButton } from "@/components/clinic/ShareButton";
import { releaseThisDevice } from "@/components/dashboard/PushSetup";

const ITEMS = [
  { label: "Queue", href: "/dashboard/queue", icon: ListOrdered },
  { label: "Reception", href: "/dashboard/reception", icon: ConciergeBell },
  { label: "Appointments", href: "/dashboard/appointments", icon: Calendar },
  { label: "Patients", href: "/dashboard/clients", icon: Users },
  { label: "Settings", href: "/dashboard/settings", icon: SlidersHorizontal, ownerOnly: true },
] as const;

/** The Free clinic's side panel (1024px and up): glass, full height, never scrolls with the page. The phone keeps its bottom bar. */
export function ClinicSideNav({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const pathname = usePathname();
  const { allows, isOwner } = useAccess();
  const billing = useBilling();
  const brand = useClinicBrand();
  const { data: session } = useSession();
  const name = session?.user?.name ?? "You";
  const photo = session?.user?.image ?? null;
  const initials = name.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
  const items = ITEMS.filter((i) => allows(i.href) && (!("ownerOnly" in i) || isOwner));

  return (
    <aside className={cn("cs-side", collapsed && "cs-collapsed")} aria-label="Clinic navigation" data-testid="clinic-side">
      <div className="cs-brand">
        {brand?.logoUrl
          ? <Image src={brand.logoUrl} alt="" width={40} height={40} unoptimized className="cs-logo" />
          : <span className="cs-logo cs-initials" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg></span>}
        {!collapsed && <span style={{ minWidth: 0, flex: 1 }}><span className="cs-name" title={brand?.name}>{brand?.name ?? "Your clinic"}</span><span className="cs-sub">on Calvy · {billing.badge}</span></span>}
        <button type="button" onClick={onToggle} className={cn("cs-toggle", collapsed && "cs-rot")} aria-label={collapsed ? "Expand the side panel" : "Collapse the side panel"}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
      </div>

      <nav className="cs-nav" aria-label="Main">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} title={collapsed ? item.label : undefined} className={cn("cs-item", active && "cs-active")}>
              <item.icon size={20} aria-hidden="true" />
              {!collapsed ? <span>{item.label}</span> : <span className="sr-only">{item.label}</span>}
            </Link>
          );
        })}
        <div className="cs-share"><ShareButton variant="side" collapsed={collapsed} />{!collapsed && <p className="cs-cap">Link · WhatsApp · QR poster</p>}</div>
      </nav>

      <div className="cs-user">
        <div className="cs-userrow">
          {photo
            ? <Image src={photo} alt="" width={36} height={36} unoptimized className="cs-avatar" />
            : <span className="cs-avatar cs-initials" aria-hidden="true">{initials}</span>}
          {!collapsed && (
            <span className="cs-who">
              <b title={name}>{name}</b>
              <span>{billing.badge} plan</span>
            </span>
          )}
        </div>
        {!collapsed && billing.isFree && billing.available && (
          <Link href="/dashboard/billing" className="cs-upgrade"><Sparkles size={14} aria-hidden="true" /> Upgrade</Link>
        )}
        <button type="button" title="Sign out" aria-label="Sign out" className="cs-signout" onClick={async () => { await releaseThisDevice(); await signOut({ callbackUrl: "/login" }); }}>
          <LogOut size={18} aria-hidden="true" />{!collapsed && <span>Sign out</span>}
        </button>
      </div>
    </aside>
  );
}
