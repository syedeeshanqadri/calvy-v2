"use client";
import { useState } from "react";
import { GlassButton, GlassPanel } from "@/components/glass";
import { useSave } from "@/components/clinic/useSave";

type Control = "RECEPTION" | "DOCTORS" | "BOTH";
const OPTIONS: { value: Control; title: string; hint: string }[] = [
  { value: "RECEPTION", title: "Reception only", hint: "Reception calls patients in. Doctors watch their queue." },
  { value: "DOCTORS", title: "Doctors only", hint: "Each doctor calls their own next patient." },
  { value: "BOTH", title: "Both", hint: "Reception and doctors can both run the queue." },
];

export function QueueControlForm({ initial }: { initial: { queueControl: Control; doctorNotesForReception: boolean } }) {
  const [control, setControl] = useState<Control>(initial.queueControl);
  const [notes, setNotes] = useState(initial.doctorNotesForReception);
  const save = useSave();
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save.run("/api/clinic/settings", "PATCH", { queueControl: control, doctorNotesForReception: notes }); }} style={{ display: "grid", gap: 14 }}>
      <GlassPanel large style={{ padding: 20, display: "grid", gap: 12 }}>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <legend className="g-field" style={{ marginBottom: 8 }}>Who runs the queue?</legend>
          {OPTIONS.map((o) => (
            <label key={o.value} className="g-row" style={{ border: `2px solid ${control === o.value ? "var(--g-primary)" : "var(--g-border)"}`, background: "rgba(255,255,255,.55)", cursor: "pointer" }}>
              <input type="radio" name="queue-control" value={o.value} checked={control === o.value} onChange={() => setControl(o.value)} style={{ width: 22, height: 22 }} />
              <span><b style={{ display: "block", fontSize: 17 }}>{o.title}</b><span className="g-muted" style={{ fontSize: 14 }}>{o.hint}</span></span>
            </label>
          ))}
        </fieldset>
      </GlassPanel>
      <GlassPanel large style={{ padding: 20 }}>
        <label className="g-row" style={{ padding: 0, cursor: "pointer" }}>
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} style={{ width: 24, height: 24 }} data-testid="notes-for-reception" />
          <span><b style={{ display: "block", fontSize: 17 }}>Doctor notes visible to reception</b><span className="g-muted" style={{ fontSize: 14 }}>Off by default. Notes are always private to the doctor and you.</span></span>
        </label>
      </GlassPanel>
      {save.error && <p role="alert" className="g-error">{save.error}</p>}
      {save.ok && <p role="status" className="g-ok">{save.ok}</p>}
      <GlassButton type="submit" tone="primary" disabled={save.busy}>{save.busy ? "Saving…" : "Save"}</GlassButton>
    </form>
  );
}
