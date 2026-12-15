import type { PackId } from "@/lib/packs/types";

/** Launch locks: platform flags in AppSetting, default ON (no row = locked). Admin → Settings reopens each one. docs/PLAN.md "Parked bucket". */
export const LOCK_KEYS = { clinicOnly: "lock.clinicOnly", premiumClosed: "lock.premiumClosed" } as const;
export interface LaunchLocks { clinicOnly: boolean; premiumClosed: boolean }
export const LOCKS_DEFAULT: LaunchLocks = { clinicOnly: true, premiumClosed: true };

type Db = { appSetting: { findMany: (a: { where: { key: { in: string[] } } }) => Promise<{ key: string; value: string }[]> } };

/** "0" / "false" / "off" opens the lock; anything else (or no row) keeps it. */
export function parseLock(v: string | undefined | null): boolean {
  return !(v === "0" || v === "false" || v === "off");
}

export async function getLaunchLocks(db: Db): Promise<LaunchLocks> {
  const rows = await db.appSetting.findMany({ where: { key: { in: Object.values(LOCK_KEYS) } } });
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return { clinicOnly: parseLock(m.get(LOCK_KEYS.clinicOnly)), premiumClosed: parseLock(m.get(LOCK_KEYS.premiumClosed)) };
}

/** Is this pack open for a NEW business? Only the clinic while the lock is on. */
export function packAllowed(locks: Pick<LaunchLocks, "clinicOnly">, packId: PackId): boolean {
  return !locks.clinicOnly || packId === "CLINIC";
}

/** May a business with this current plan start a checkout for `planId`? Premium and Business are closed to new buyers while the lock is on; an existing paid plan is not cut off. */
export function checkoutAllowed(locks: Pick<LaunchLocks, "premiumClosed">, currentPlan: string): boolean {
  return !locks.premiumClosed || currentPlan === "professional" || currentPlan === "business";
}

export const CLINIC_ONLY_MESSAGE = "Calvy is open for clinics at the moment. Other business types are coming soon.";
export const PREMIUM_CLOSED_MESSAGE = "Premium is coming soon. For now, enjoy the Free plan.";
