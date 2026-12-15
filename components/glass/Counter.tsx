import { GlassPanel } from "./GlassPanel";

/** A big number with a label ("Waiting 7"). Read out as one phrase by screen readers. */
export function Counter({ label, value, className = "" }: { label: string; value: number | string; className?: string }) {
  return (
    <GlassPanel className={`g-counter ${className}`.trim()} role="group" aria-label={`${label}: ${value}`}>
      <b aria-hidden="true">{value}</b>
      <span aria-hidden="true">{label}</span>
    </GlassPanel>
  );
}
