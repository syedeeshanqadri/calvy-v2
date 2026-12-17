"use client";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal, Search } from "lucide-react";
import { STATUS_LABEL, type StatusGroup } from "@/lib/clinicLists";

/** A debounced value: the list reloads when typing pauses, not on every key. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** One segmented control: the track is grey, the chosen segment is white. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="l-seg">
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

/** A compact dropdown filter (Doctor, Status). */
export function SelectFilter<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} className="l-select" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="l-search">
      <Search size={16} aria-hidden="true" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

/** The "…" at the end of a row: a small menu of actions. */
export function RowMenu({ label, onOpen }: { label: string; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div ref={ref} className="l-menuwrap">
      <button type="button" className="l-kebab" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}><MoreHorizontal size={18} aria-hidden="true" /></button>
      {open && <div role="menu" className="l-menu"><button role="menuitem" type="button" className="cs-menuitem" onClick={() => { setOpen(false); onOpen(); }}>Open details</button></div>}
    </div>
  );
}

const TONE: Record<StatusGroup, { bg: string; fg: string }> = {
  waiting: { bg: "#FDEFC8", fg: "#6B4A00" }, upcoming: { bg: "#E3ECFA", fg: "#123C8C" }, seen: { bg: "#D6F2EE", fg: "#0A5C58" },
  missed: { bg: "#FBE1E1", fg: "#8A1C1C" }, cancelled: { bg: "#E8ECF2", fg: "#33465E" }, pending: { bg: "#FDEFC8", fg: "#6B4A00" },
};
export function StatusBadge({ group }: { group: StatusGroup }) {
  const t = TONE[group];
  return <span className="chip" style={{ background: t.bg, color: t.fg }}>{STATUS_LABEL[group]}</span>;
}

export function Avatar({ name, size = 52 }: { name: string; size?: number }) {
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 999, background: "#DCE7FA", color: "#123C8C", display: "grid", placeItems: "center", fontWeight: 600, fontSize: size * 0.4, flexShrink: 0 }}>{name.replace(/^(Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s*/i, "").charAt(0).toUpperCase() || "?"}</span>;
}

/** "tel:" and wa.me links for a stored phone. */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
export const waHref = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "")}`;
