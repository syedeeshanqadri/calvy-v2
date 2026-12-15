"use client";
import { useCallback, useEffect, useState } from "react";
import { GlassButton, GlassPanel } from "@/components/glass";
import { useSave } from "@/components/clinic/useSave";

type Leave = { id: string; staffId: string | null; staffName: string | null; reason: string; start: { date: string }; end: { date: string; minutes: number } };
/** The stored end of a whole-day leave is midnight after the last day: show the last day itself. */
const lastDay = (e: { date: string; minutes: number }) => (e.minutes === 0 ? new Date(Date.parse(`${e.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : e.date);

const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function HolidaysClient({ doctors, today }: { doctors: { id: string; name: string }[]; today: string }) {
  const [who, setWho] = useState<string>("");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<Leave[] | null>(null);
  const save = useSave();

  const load = useCallback(async () => {
    const r = await fetch("/api/time-off", { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    setRows(r.ok ? (d.timeOff as Leave[]) : []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const r = await save.run("/api/time-off", "POST", { staffId: who || undefined, startDate: from, endDate: to || undefined, reason: reason || undefined }, "Added.");
    if (r.ok) { setReason(""); setTo(""); await load(); }
  }
  async function remove(id: string) {
    const r = await save.run(`/api/time-off/${id}`, "DELETE", undefined, "Removed.");
    if (r.ok) await load();
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <form onSubmit={add}>
        <GlassPanel large style={{ padding: 20, display: "grid", gap: 14 }}>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="g-field" style={{ marginBottom: 8 }}>Who is away?</legend>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="g-chip" aria-pressed={who === ""} onClick={() => setWho("")}>Whole clinic</button>
              {doctors.map((d) => <button key={d.id} type="button" className="g-chip" aria-pressed={who === d.id} onClick={() => setWho(d.id)}>{d.name}</button>)}
            </div>
          </fieldset>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
            <label className="g-field">From<input className="g-input" type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} required /></label>
            <label className="g-field">To (leave empty for one day)<input className="g-input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
          <label className="g-field">Reason (optional)<input className="g-input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Diwali, conference, ..." /></label>
          {save.error && <p role="alert" className="g-error">{save.error}</p>}
          {save.ok && <p role="status" className="g-ok">{save.ok}</p>}
          <GlassButton type="submit" tone="primary" disabled={save.busy}>Add leave</GlassButton>
        </GlassPanel>
      </form>
      <h2 className="g-display" style={{ fontSize: 18, margin: "8px 0 0" }}>Coming up</h2>
      {rows === null ? <p className="g-muted">Loading…</p> : rows.length === 0 ? <GlassPanel style={{ padding: 20 }}><p className="g-muted" style={{ margin: 0 }}>No leave or holidays set.</p></GlassPanel> : rows.map((r) => (
        <GlassPanel key={r.id} className="g-row" data-testid="leave-row">
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 17 }}>{r.staffName ?? "Whole clinic"}</b>
            <span className="g-muted">{r.start.date === lastDay(r.end) ? label(r.start.date) : `${label(r.start.date)} to ${label(lastDay(r.end))}`}{r.reason ? ` · ${r.reason}` : ""}</span>
          </span>
          <GlassButton onClick={() => void remove(r.id)} disabled={save.busy} aria-label={`Remove leave for ${r.staffName ?? "the whole clinic"}`}>Remove</GlassButton>
        </GlassPanel>
      ))}
    </div>
  );
}
