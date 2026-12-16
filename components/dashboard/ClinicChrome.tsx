"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { BottomNav } from "./BottomNav";
import { PushSetup } from "./PushSetup";
import { AlertCenter } from "./AlertCenter";
import { ClinicSideNav } from "./ClinicSideNav";

const SIDE_KEY = "calvy.clinicSide";
const ChromeContext = createContext(false);
/** True inside the Free clinic chrome: DashboardLayout then renders only its header and content, never a shell of its own. */
export const useInClinicChrome = () => useContext(ChromeContext);

/**
 * The ONE shell of every Free clinic dashboard page (app/dashboard/layout.tsx mounts it above the route, so it is never re-mounted when
 * the page changes): the glass side panel from 1024px, the bottom bar below, and the column the page fills. Same width, same place, same collapse state.
 */
export function ClinicChrome({ children }: { children: React.ReactNode }) {
  const [iconsOnly, setIconsOnly] = useState(false);
  useEffect(() => { try { if (localStorage.getItem(SIDE_KEY) === "1") setIconsOnly(true); } catch { /* storage blocked: the panel just starts open */ } }, []);
  const toggle = () => setIconsOnly((v) => { try { localStorage.setItem(SIDE_KEY, v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  return (
    <ChromeContext.Provider value>
      <div className="glass-app cs-shell flex h-dvh overflow-clip" data-testid="clinic-chrome">
        <div className={cn("hidden lg:flex flex-col flex-shrink-0 p-3 pr-0", iconsOnly ? "w-[88px]" : "w-72")}>
          <ClinicSideNav collapsed={iconsOnly} onToggle={toggle} />
        </div>
        <div className="flex flex-col flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
        <BottomNav />
        <PushSetup />
        <AlertCenter />
      </div>
    </ChromeContext.Provider>
  );
}
