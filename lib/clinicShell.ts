// The Free clinic shell (pure): four tabs and the pages that stay hidden until Premium. Server pages enforce it too (lib/clinicShellGate.ts);
// the navigation only decides what to SHOW.
import { landsOnQueue } from "@/lib/clinicPlan";

export const isFreeClinicShell = landsOnQueue;

export const SHELL_TABS = [
  { label: "Queue", href: "/dashboard/queue" },
  { label: "Appointments", href: "/dashboard/appointments" },
  { label: "Patients", href: "/dashboard/clients" },
  { label: "Settings", href: "/dashboard/settings" },
] as const;

/** Premium-only pages: a Free clinic sees them in the menu with a lock ("Premium · coming soon") and a direct visit goes back to the Queue. Everything else that existed before the clinic work stays on Free. */
export const SHELL_HIDDEN = ["/dashboard/analytics", "/dashboard/expenses", "/dashboard/offers", "/dashboard/broadcasts", "/dashboard/settings/whatsapp"] as const;

const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

export function hiddenInShell(pathname: string): boolean {
  return SHELL_HIDDEN.some((p) => under(pathname, p));
}

/** Is this link one of the four tabs (or a page under one)? */
export function inShellTabs(href: string): boolean {
  return SHELL_TABS.some((t) => under(href, t.href));
}

/** Bottom bar and sidebar for the shell: exactly the four tabs, in order. */
export function shellNav<T extends { href: string }>(items: T[]): T[] {
  return SHELL_TABS.map((t) => items.find((i) => i.href === t.href)).filter((i): i is T => !!i);
}
