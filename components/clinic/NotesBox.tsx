"use client";
import { useEffect, useRef, useState } from "react";
import { GlassButton } from "@/components/glass";

/**
 * The doctor's private note for the visit being seen. Doctor and owner write it (saved with the button, and when the doctor moves on);
 * reception sees it read-only when the owner allowed that, and sees nothing otherwise. `light` sits on the dark Now-seeing card.
 */
export function NotesBox({ appointmentId, light = false }: { appointmentId: string; light?: boolean }) {
  const [state, setState] = useState<{ loaded: boolean; write: boolean; read: boolean }>({ loaded: false, write: false, read: false });
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef({ text: "", saved: "", id: appointmentId });
  useEffect(() => { latest.current = { text, saved, id: appointmentId }; });

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new visit starts blank until its note arrives
    setState({ loaded: false, write: false, read: false }); setText(""); setSaved(""); setMsg("");
    fetch(`/api/visit-notes?appointmentId=${encodeURIComponent(appointmentId)}`, { cache: "no-store" })
      .then(async (r) => ({ r, d: await r.json().catch(() => ({})) }))
      .then(({ r, d }) => {
        if (!alive) return;
        const access = d.access ?? { read: false, write: false };
        const body = r.ok ? (d.note?.body ?? "") : "";
        setText(body); setSaved(body);
        setState({ loaded: true, read: !!access.read && r.ok, write: !!access.write });
      })
      .catch(() => alive && setState({ loaded: true, read: false, write: false }));
    // Moving to the next patient saves what was typed for this one.
    return () => {
      alive = false;
      const l = latest.current;
      if (l.text !== l.saved && l.id === appointmentId) void fetch("/api/visit-notes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appointmentId, body: l.text }), keepalive: true });
    };
  }, [appointmentId]);

  async function save() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/visit-notes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appointmentId, body: text }) });
    setBusy(false);
    if (r.ok) { setSaved(text); setMsg("Note saved."); } else setMsg((await r.json().catch(() => ({}))).error ?? "Could not save the note.");
  }

  if (!state.loaded || !state.read) return null;
  const color = light ? "#fff" : "var(--g-text)";
  return (
    <div style={{ marginTop: 14, display: "grid", gap: 8 }} data-testid="visit-notes">
      <label className="g-field" style={{ color: light ? "#BFD6FF" : undefined, fontSize: 13 }}>
        Doctor&apos;s notes {state.write ? "(private to you and the owner)" : "(read only)"}
        <textarea className="g-textarea" style={light ? { color: "#fff", background: "rgba(255,255,255,.1)", border: "1px solid rgba(255,255,255,.25)", borderRadius: 16, minHeight: 80, resize: "none" } : { color: "var(--g-text)" }} value={text} onChange={(e) => setText(e.target.value)} readOnly={!state.write} maxLength={4000} rows={3} placeholder={state.write ? "Symptoms, diagnosis, advice…" : ""} data-testid="note-text" />
      </label>
      {state.write && (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <GlassButton onClick={() => void save()} disabled={busy || text === saved} data-testid="note-save">{busy ? "Saving…" : "Save note"}</GlassButton>
          {msg && <span role="status" style={{ color, fontWeight: 600 }}>{msg}</span>}
        </div>
      )}
    </div>
  );
}
