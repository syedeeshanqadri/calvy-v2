import type { ReactNode } from "react";
import { GlassPanel } from "./GlassPanel";

/** A label over a big number ("Waiting 7"), as in the approved queue design. Read out as one phrase by screen readers. */
export function Counter({ label, value, color, className = "", icon, tint }: { label: string; value: number | string; color?: string; className?: string; icon?: ReactNode; tint?: string }) {
  return (
    <GlassPanel className={`g-counter ${className}`.trim()} role="group" aria-label={`${label}: ${value}`}>
      {icon && <i className="g-counter-ic" aria-hidden="true" style={tint ? { background: tint, color } : undefined}>{icon}</i>}
      <span aria-hidden="true">{label}</span>
      <b aria-hidden="true" style={color ? { color } : undefined}>{value}</b>
    </GlassPanel>
  );
}
