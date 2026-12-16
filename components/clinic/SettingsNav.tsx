"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SETTINGS_SECTIONS } from "./settingsSections";

/** Wide screens: the section list stays on the left while one section's form fills the rest. Hidden on phones (they use the Back link). */
export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav className="g-setnav g-panel" aria-label="Settings sections">
      <Link href="/dashboard/settings" className="g-setlink" aria-current={pathname === "/dashboard/settings" ? "page" : undefined}>All settings</Link>
      {SETTINGS_SECTIONS.map((s) => {
        const active = pathname === s.href || pathname.startsWith(s.href + "/");
        return <Link key={s.href} href={s.href} className="g-setlink" aria-current={active ? "page" : undefined} data-testid={`setnav-${s.href.split("/").pop()}`}>{s.title}</Link>;
      })}
    </nav>
  );
}
