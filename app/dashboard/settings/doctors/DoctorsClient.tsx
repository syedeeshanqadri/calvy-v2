"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmSheet, FullScreenSheet, GlassButton, GlassPanel } from "@/components/glass";
import { uploadPhoto, useSave } from "@/components/clinic/useSave";
import { WEEKDAYS, describeWeek, windowCapacity, type Week } from "@/lib/clinicSchedule";
import type { DoctorView } from "@/lib/clinicDoctors";

type Draft = {
  id: string | null; name: string; specialty: string; photoUrl: string; fee: string; minutesPerToken: string; maxTokens: string; bookingClosesMin: number | null; week: Week;
};

const DEFAULT_WEEK: Week = [null, ...Array.from({ length: 6 }, () => ({ start: "10:00", end: "14:00" }))];
const blank = (): Draft => ({ id: null, name: "", specialty: "", photoUrl: "", fee: "300", minutesPerToken: "10", maxTokens: "", bookingClosesMin: null, week: DEFAULT_WEEK.map((w) => (w ? { ...w } : null)) });
const toDraft = (d: DoctorView): Draft => ({ id: d.id, name: d.name, specialty: d.specialty, photoUrl: d.photoUrl, fee: String(d.fee), minutesPerToken: String(d.minutesPerToken), maxTokens: d.maxTokens == null ? "" : String(d.maxTokens), bookingClosesMin: d.bookingClosesMin, week: d.week.map((w) => (w ? { ...w } : null)) });

export function DoctorsClient({ initial }: { initial: DoctorView[] }) {
  const router = useRouter();
  const [doctors, setDoctors] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [uploading, setUploading] = useState(false);
  const save = useSave();

  async function refresh() {
    const r = await fetch("/api/clinic/doctors", { cache: "no-store" });
    if (r.ok) setDoctors((await r.json()).doctors);
    router.refresh();
  }
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setDay = (day: number, w: { start: string; end: string } | null) => setDraft((d) => (d ? { ...d, week: d.week.map((x, i) => (i === day ? w : x)) } : d));

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    setUploading(true); save.setError("");
    const r = await uploadPhoto(file);
    setUploading(false);
    if (r.url) set("photoUrl", r.url); else save.setError(r.error ?? "Upload failed.");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const body = {
      name: draft.name, specialty: draft.specialty, photoUrl: draft.photoUrl, fee: Number(draft.fee), minutesPerToken: Number(draft.minutesPerToken),
      maxTokens: draft.maxTokens.trim() === "" ? null : Number(draft.maxTokens), bookingClosesMin: draft.bookingClosesMin, week: draft.week,
    };
    const r = await save.run(draft.id ? `/api/clinic/doctors/${draft.id}` : "/api/clinic/doctors", draft.id ? "PUT" : "POST", body);
    if (r.ok) { setDraft(null); save.setOk(""); await refresh(); }
  }

  const [removeId, setRemoveId] = useState<string | null>(null);
  async function remove(id: string) {
    const r = await save.run(`/api/clinic/doctors/${id}`, "DELETE", undefined, "Removed.");
    if (r.ok) { setDraft(null); await refresh(); }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {doctors.length === 0 && <GlassPanel style={{ padding: 20 }}><p className="g-muted" style={{ margin: 0 }}>No doctors yet. Add your first doctor to open the queue.</p></GlassPanel>}
      {doctors.map((d) => (
        <GlassPanel key={d.id} className="g-row" data-testid="doctor-row">
          {d.photoUrl /* eslint-disable-next-line @next/next/no-img-element */ ? <img src={d.photoUrl} alt="" width={56} height={56} style={{ borderRadius: 999, objectFit: "cover" }} /> : <span aria-hidden="true" style={{ width: 56, height: 56, borderRadius: 999, background: "var(--g-teal)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 22 }}>{d.name.replace(/^Dr\.?\s*/i, "").charAt(0).toUpperCase()}</span>}
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 18 }}>{d.name}</b>
            <span className="g-muted" style={{ fontSize: 14 }}>{d.specialty} · ₹{d.fee} · {describeWeek(d.week)}</span>
          </span>
          <GlassButton onClick={() => { save.setError(""); save.setOk(""); setDraft(toDraft(d)); }} aria-label={`Edit ${d.name}`}>Edit</GlassButton>
        </GlassPanel>
      ))}
      {save.ok && !draft && <p role="status" className="g-ok">{save.ok}</p>}
      <GlassButton tone="primary" onClick={() => { save.setError(""); save.setOk(""); setDraft(blank()); }} data-testid="add-doctor">+ Add a doctor</GlassButton>

      <FullScreenSheet open={!!draft} title={draft?.id ? "Edit doctor" : "Add a doctor"} onClose={() => { if (!removeId) setDraft(null); }}>
        {draft && (
          <form onSubmit={submit} style={{ display: "grid", gap: 14, maxWidth: 640, margin: "0 auto" }}>
            <label className="g-field">Name<input className="g-input" value={draft.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} placeholder="Dr. Asha Rao" /></label>
            <label className="g-field">Specialty<input className="g-input" value={draft.specialty} onChange={(e) => set("specialty", e.target.value)} required maxLength={80} placeholder="General Physician" /></label>
            <div className="g-field">Photo
              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                {draft.photoUrl /* eslint-disable-next-line @next/next/no-img-element */ ? <img src={draft.photoUrl} alt="Doctor" width={72} height={72} style={{ borderRadius: 999, objectFit: "cover" }} /> : <span className="g-muted">No photo yet</span>}
                <label className="g-btn" style={{ cursor: "pointer" }}>{uploading ? "Uploading…" : draft.photoUrl ? "Change photo" : "Upload photo"}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} aria-label="Upload doctor photo" /></label>
                {draft.photoUrl && <GlassButton onClick={() => set("photoUrl", "")}>Remove</GlassButton>}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
              <label className="g-field">Fee shown to patients (₹)<input className="g-input" type="number" inputMode="decimal" min={0} value={draft.fee} onChange={(e) => set("fee", e.target.value)} required /></label>
              <label className="g-field">Minutes per patient<input className="g-input" type="number" inputMode="numeric" min={1} max={240} value={draft.minutesPerToken} onChange={(e) => set("minutesPerToken", e.target.value)} required /></label>
              <label className="g-field">Max tokens per session<input className="g-input" type="number" inputMode="numeric" min={1} max={500} value={draft.maxTokens} onChange={(e) => set("maxTokens", e.target.value)} placeholder="No limit" /></label>
            </div>
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
              <legend className="g-field" style={{ marginBottom: 8 }}>Sessions each weekday</legend>
              {WEEKDAYS.map((name, day) => {
                const w = draft.week[day];
                const cap = w ? windowCapacity(w, Number(draft.minutesPerToken) || 0) : 0;
                return (
                  <div key={name} className="g-panel" style={{ padding: 12, display: "grid", gap: 8 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 12, fontWeight: 700, fontSize: 16, minHeight: 44 }}>
                      <input type="checkbox" style={{ width: 24, height: 24 }} checked={!!w} onChange={(e) => setDay(day, e.target.checked ? { start: "10:00", end: "14:00" } : null)} />
                      {name}{w && <span className="g-muted" style={{ fontWeight: 500, fontSize: 13 }}>· room for {cap} {cap === 1 ? "patient" : "patients"}</span>}
                    </label>
                    {w && (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <label className="g-field">Starts<input className="g-input" type="time" value={w.start} onChange={(e) => setDay(day, { ...w, start: e.target.value })} required /></label>
                        <label className="g-field">Ends<input className="g-input" type="time" value={w.end} onChange={(e) => setDay(day, { ...w, end: e.target.value })} required /></label>
                      </div>
                    )}
                  </div>
                );
              })}
            </fieldset>
            {save.error && <p role="alert" className="g-error">{save.error}</p>}
            <GlassButton type="submit" tone="primary" disabled={save.busy || uploading}>{save.busy ? "Saving…" : "Save doctor"}</GlassButton>
            {draft.id && <GlassButton onClick={() => setRemoveId(draft.id!)} disabled={save.busy}>Remove this doctor</GlassButton>}
          </form>
        )}
      </FullScreenSheet>
      <ConfirmSheet open={!!removeId} title="Remove this doctor?" confirmLabel="Remove the doctor" danger busy={save.busy} onCancel={() => setRemoveId(null)} onConfirm={() => { const id = removeId; setRemoveId(null); if (id) void remove(id); }}>
        Their past visits stay. They stop taking new bookings.
      </ConfirmSheet>
    </div>
  );
}
