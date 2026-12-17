"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { ChevronUp, LogOut, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/providers/AccessProvider";
import { useClinicBrand } from "@/components/providers/ShellProvider";
import { releaseThisDevice } from "@/components/dashboard/PushSetup";

/** Avatar + name + role in one compact row; opens a small menu (Account, Sign out). `top` is the phone version: just the avatar, menu below it. */
export function AccountMenu({ variant = "side", collapsed = false }: { variant?: "side" | "top"; collapsed?: boolean }) {
  const { data: session } = useSession();
  const { isOwner } = useAccess();
  const brand = useClinicBrand();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const name = session?.user?.name ?? "You";
  const photo = session?.user?.image ?? null;
  const initials = name.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
  const role = brand?.role ?? (isOwner ? "Owner" : "Team");

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  const avatar = photo
    ? <Image src={photo} alt="" width={32} height={32} unoptimized className="cs-avatar" />
    : <span className="cs-avatar" aria-hidden="true">{initials}</span>;

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button type="button" className={variant === "side" ? "cs-userbtn" : "cs-toggle"} style={variant === "top" ? { width: 36, height: 36 } : undefined} aria-haspopup="menu" aria-expanded={open}
        aria-label={variant === "top" ? `Account menu for ${name}` : undefined} onClick={() => setOpen((v) => !v)} data-testid="account-menu">
        {avatar}
        {variant === "side" && !collapsed && (
          <>
            <span className="cs-who"><b title={name}>{name}</b><span>{role}</span></span>
            <ChevronUp size={14} aria-hidden="true" className={cn("flex-none text-[#5B6B80] transition-transform", !open && "rotate-180")} />
          </>
        )}
      </button>
      {open && (
        <div role="menu" className={cn("cs-menu", variant === "top" && "cs-menu-top")}>
          <Link role="menuitem" href={isOwner ? "/dashboard/billing" : "/dashboard/settings/notifications"} className="cs-menuitem" onClick={() => setOpen(false)}><UserRound size={16} aria-hidden="true" />Account</Link>
          <button role="menuitem" type="button" className="cs-menuitem" title="Sign out" onClick={async () => { await releaseThisDevice(); await signOut({ callbackUrl: "/login" }); }}><LogOut size={16} aria-hidden="true" />Sign out</button>
        </div>
      )}
    </div>
  );
}
