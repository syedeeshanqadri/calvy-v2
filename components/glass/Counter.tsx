import { GlassPanel } from "./GlassPanel";

/** A label over a big number ("Waiting 7"), as in the approved queue design. Read out as one phrase by screen readers. */
export function Counter({ label, value, color, className = "" }: { label: string; value: number | string; color?: string; className?: string }) {
  return (
    <GlassPanel className={`g-counter ${className}`.trim()} role="group" aria-label={`${label}: ${value}`}>
      <span aria-hidden="true">{label}</span>
      <b aria-hidden="true" style={color ? { color } : undefined}>{value}</b>
    </GlassPanel>
  );
}
