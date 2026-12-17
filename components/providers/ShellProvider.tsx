"use client";
import { createContext, useContext } from "react";

// True for a Free India clinic: the navigation shows four tabs and the Share button. Server pages enforce it (lib/clinicShellGate.ts).
const ShellContext = createContext(false);
export type ClinicBrand = { name: string; logoUrl: string | null; role: string };
const BrandContext = createContext<ClinicBrand | null>(null);
export function ShellProvider({ freeClinic, brand = null, children }: { freeClinic: boolean; brand?: ClinicBrand | null; children: React.ReactNode }) {
  return <ShellContext.Provider value={freeClinic}><BrandContext.Provider value={brand}>{children}</BrandContext.Provider></ShellContext.Provider>;
}
export const useFreeClinicShell = () => useContext(ShellContext);
/** The clinic's name and logo, for the side panel. */
export const useClinicBrand = () => useContext(BrandContext);
