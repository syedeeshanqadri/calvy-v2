"use client";
import { useState } from "react";
import { GlassPanel } from "@/components/glass";
import { SaveBar } from "@/components/clinic/SaveBar";
import { useSave } from "@/components/clinic/useSave";

const CLOSES = [
  { label: "Open until the session starts", value: null }, { label: "30 minutes before", value: 30 }, { label: "1 hour before", value: 60 },
  { label: "2 hours before", value: 120 }, { label: "The evening before", value: 720 },
] as const;

export function BookingRulesForm({ initial }: { initial: { maxAdvanceDays: number; bookingClosesMin: number | null } }) {
  const [days, setDays] = useState(String(initial.maxAdvanceDays));
  const [closes, setCloses] = useState<number | null>(initial.bookingClosesMin);
  const [base, setBase] = useState({ days: String(initial.maxAdvanceDays), closes: initial.bookingClosesMin as number | null });
  const dirty = days !== base.days || closes !== base.closes;
  const save = useSave();
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save.run("/api/clinic/settings", "PATCH", { maxAdvanceDays: Number(days), bookingClosesMin: closes }).then((r) => { if (r.ok) setBase({ days, closes }); }); }} style={{ display: "grid", gap: 16 }}>
      <GlassPanel className="s-card">
        <label className="g-field">How many days ahead can patients book?
          <input className="g-input" type="number" inputMode="numeric" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} required />
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
          <legend className="g-field" style={{ marginBottom: 8 }}>When does online booking close for a session?</legend>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {CLOSES.map((c) => (
              <button key={String(c.value)} type="button" className="g-chip" aria-pressed={closes === c.value} onClick={() => setCloses(c.value)}>{c.label}</button>
            ))}
          </div>
          <span className="s-help">Applies to every doctor. Reception can still add walk-ins after it closes.</span>
        </fieldset>
      </GlassPanel>
      <SaveBar dirty={dirty} busy={save.busy} error={save.error} ok={save.ok} onDiscard={() => { setDays(base.days); setCloses(base.closes); }} />
    </form>
  );
}
