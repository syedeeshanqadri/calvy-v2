"use client";
import { createContext, useContext } from "react";

// True for a Free India clinic: the navigation shows four tabs and the Share button. Server pages enforce it (lib/clinicShellGate.ts).
const ShellContext = createContext(false);
export function ShellProvider({ freeClinic, children }: { freeClinic: boolean; children: React.ReactNode }) {
  return <ShellContext.Provider value={freeClinic}>{children}</ShellContext.Provider>;
}
export const useFreeClinicShell = () => useContext(ShellContext);
