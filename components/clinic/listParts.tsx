"use client";
import { useEffect, useState } from "react";
import { STATUS_LABEL, type StatusGroup } from "@/lib/clinicLists";

/** A debounced value: the list reloads when typing pauses, not on every key. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
      {options.map((o) => <button key={o.value} type="button" className="g-chip" aria-pressed={o.value === value} onClick={() => onChange(o.value)} style={{ flexShrink: 0 }}>{o.label}</button>)}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <input className="g-input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} style={{ fontSize: 17, minHeight: 52 }} />;
}

const TONE: Record<StatusGroup, { bg: string; fg: string }> = {
  waiting: { bg: "#fde9b8", fg: "#5a3a00" }, upcoming: { bg: "#dbe7fb", fg: "#123c8c" }, seen: { bg: "#d4f0e4", fg: "#0b5a3d" },
  missed: { bg: "#fbdcdc", fg: "#8a1c1c" }, cancelled: { bg: "#e8eaee", fg: "#3d4656" }, pending: { bg: "#fde9b8", fg: "#5a3a00" },
};
export function StatusBadge({ group }: { group: StatusGroup }) {
  const t = TONE[group];
  return <span style={{ background: t.bg, color: t.fg, borderRadius: 999, padding: "4px 12px", fontWeight: 700, fontSize: 13, whiteSpace: "nowrap" }}>{STATUS_LABEL[group]}</span>;
}

export function Avatar({ name, size = 52 }: { name: string; size?: number }) {
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 999, background: "var(--g-teal)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: size * 0.42, flexShrink: 0 }}>{name.replace(/^(Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s*/i, "").charAt(0).toUpperCase() || "?"}</span>;
}

/** "tel:" and wa.me links for a stored phone. */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
export const waHref = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "")}`;
