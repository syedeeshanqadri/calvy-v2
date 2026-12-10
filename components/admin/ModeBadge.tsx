import type { PayMode } from "@/lib/payments/mode";

/** LIVE (real money) or SANDBOX (test money), the same everywhere in Admin. */
export function ModeBadge({ mode }: { mode: PayMode }) {
  return <span className={`inline-block rounded-full text-[11px] font-bold px-2.5 py-0.5 ${mode === "LIVE" ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{mode}</span>;
}
