"use client";

import { usePathname } from "next/navigation";

type Kind = "calendar" | "people" | "clinic" | "steth" | "chart";

/** Which line-art goes with a dashboard page. */
export function artFor(path: string): Kind {
  if (/\/(appointments|calendar|queue|reception)/.test(path)) return "calendar";
  if (/\/(clients|patients)/.test(path)) return "people";
  if (/\/(staff|services|website|booking-page|settings\/doctors)/.test(path)) return "clinic";
  if (/\/(analytics|expenses|offers|billing)/.test(path)) return "chart";
  return "steth";
}

const P = { fill: "none", stroke: "#123C8C", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const T = { ...P, stroke: "#0E8A85" } as const;
const M = { ...P, stroke: "#F2B33D", strokeWidth: 4 } as const;

/** Decorative line art on the right of the page-header band; one style for every page. */
export function PageArt() {
  const kind = artFor(usePathname() || "");
  return (
    <svg className="ph-art" width="180" height="72" viewBox="0 0 180 72" aria-hidden="true" focusable="false">
      {kind === "calendar" && (<><rect x="60" y="12" width="84" height="52" rx="8" {...P} /><path d="M60 28h84M80 12V5M124 12V5" {...P} /><path d="M78 42h12M98 42h12M118 42h12M78 54h12" {...T} /><path d="M10 40h22l6-14 8 28 7-20 5 6h14" {...T} /><path d="M156 20v14M149 27h14" {...M} /></>)}
      {kind === "people" && (<><circle cx="70" cy="24" r="11" {...P} /><path d="M48 62c0-14 10-22 22-22s22 8 22 22" {...P} /><circle cx="122" cy="28" r="9" {...T} /><path d="M104 62c0-11 8-18 18-18s18 7 18 18" {...T} /><path d="M156 16v12M150 22h12" {...M} /></>)}
      {kind === "clinic" && (<><rect x="56" y="18" width="88" height="46" rx="6" {...P} /><path d="M56 34h88M80 18V8h40v10" {...P} /><path d="M100 40v16M92 48h16" {...M} /><rect x="66" y="48" width="12" height="16" {...T} /><rect x="122" y="48" width="12" height="16" {...T} /></>)}
      {kind === "chart" && (<><path d="M52 62h96M52 62V10" {...P} /><path d="M64 52l22-18 18 10 30-28" {...T} /><rect x="64" y="46" width="10" height="16" {...P} /><rect x="96" y="38" width="10" height="24" {...P} /><rect x="128" y="28" width="10" height="34" {...P} /><path d="M156 14v12M150 20h12" {...M} /></>)}
      {kind === "steth" && (<><path d="M64 12v20c0 12 8 20 20 20s20-8 20-20V12" {...P} /><path d="M84 52v6c0 6 6 10 14 10s14-4 14-10" {...T} /><circle cx="126" cy="50" r="8" {...P} /><path d="M154 16v12M148 22h12" {...M} /></>)}
    </svg>
  );
}
