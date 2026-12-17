"use client";
import { useState } from "react";
import { GlassPanel } from "@/components/glass";
import { SaveBar } from "@/components/clinic/SaveBar";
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
  const [base, setBase] = useState({ control: initial.queueControl, notes: initial.doctorNotesForReception });
  const dirty = control !== base.control || notes !== base.notes;
  const save = useSave();
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save.run("/api/clinic/settings", "PATCH", { queueControl: control, doctorNotesForReception: notes }).then((r) => { if (r.ok) setBase({ control, notes }); }); }} style={{ display: "grid", gap: 16 }}>
      <GlassPanel className="s-card">
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <legend className="g-field" style={{ marginBottom: 8 }}>Who runs the queue?</legend>
          {OPTIONS.map((o) => (
            <label key={o.value} className="g-row" style={{ border: `1px solid ${control === o.value ? "var(--g-primary)" : "var(--g-line)"}`, background: control === o.value ? "#EEF3FC" : "#fff", cursor: "pointer" }}>
              <input type="radio" name="queue-control" value={o.value} checked={control === o.value} onChange={() => setControl(o.value)} style={{ width: 18, height: 18 }} />
              <span><b style={{ display: "block", fontSize: 14, fontWeight: 500 }}>{o.title}</b><span className="s-help">{o.hint}</span></span>
            </label>
          ))}
        </fieldset>
      </GlassPanel>
      <GlassPanel className="s-card">
        <label className="g-row" style={{ padding: 0, cursor: "pointer" }}>
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} style={{ width: 18, height: 18 }} data-testid="notes-for-reception" />
          <span><b style={{ display: "block", fontSize: 14, fontWeight: 500 }}>Doctor notes visible to reception</b><span className="s-help">Off by default. Notes are always private to the doctor and you.</span></span>
        </label>
      </GlassPanel>
      <SaveBar dirty={dirty} busy={save.busy} error={save.error} ok={save.ok} onDiscard={() => { setControl(base.control); setNotes(base.notes); }} />
    </form>
  );
}
