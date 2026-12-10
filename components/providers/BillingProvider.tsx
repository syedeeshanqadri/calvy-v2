"use client";
import { createContext, useContext } from "react";
import type { BillingNav } from "@/lib/billingAccess";

const DEFAULT: BillingNav = { badge: "Free", isFree: true, available: false, reason: null };
const BillingContext = createContext<BillingNav>(DEFAULT);

/** The current plan and whether Plan & billing is open to this account (lib/billingAccess.ts); filled in by the dashboard layout. */
export function BillingProvider({ value, children }: { value: BillingNav; children: React.ReactNode }) {
  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}
export const useBilling = () => useContext(BillingContext);
