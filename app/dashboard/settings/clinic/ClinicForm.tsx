"use client";
import { useState } from "react";
import { GlassButton, GlassPanel } from "@/components/glass";
import { uploadPhoto, useSave } from "@/components/clinic/useSave";

type Form = { name: string; address: string; phone: string; mapsUrl: string; logoUrl: string };

export function ClinicForm({ initial }: { initial: Form }) {
  const [f, setF] = useState(initial);
  const [uploading, setUploading] = useState(false);
  const save = useSave();
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    setUploading(true); save.setError("");
    const r = await uploadPhoto(file);
    setUploading(false);
    if (r.url) setF((x) => ({ ...x, logoUrl: r.url! })); else save.setError(r.error ?? "Upload failed.");
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save.run("/api/clinic/settings", "PATCH", f); }} style={{ display: "grid", gap: 14 }}>
      <GlassPanel large style={{ padding: 20, display: "grid", gap: 14 }}>
        <label className="g-field">Clinic name<input className="g-input" value={f.name} onChange={set("name")} required maxLength={120} /></label>
        <label className="g-field">Address<input className="g-input" value={f.address} onChange={set("address")} maxLength={300} autoComplete="street-address" /></label>
        <label className="g-field">Phone<input className="g-input" value={f.phone} onChange={set("phone")} inputMode="tel" maxLength={40} autoComplete="tel" /></label>
        <label className="g-field">Google Maps link (for Directions)<input className="g-input" value={f.mapsUrl} onChange={set("mapsUrl")} placeholder="https://maps.app.goo.gl/..." inputMode="url" maxLength={500} /></label>
        <div className="g-field">
          Logo
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            {f.logoUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={f.logoUrl} alt="Clinic logo" width={72} height={72} style={{ borderRadius: 16, objectFit: "cover" }} /> : <span className="g-muted">No logo yet</span>}
            <label className="g-btn" style={{ cursor: "pointer" }}>{uploading ? "Uploading…" : f.logoUrl ? "Change logo" : "Upload logo"}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} aria-label="Upload logo" /></label>
            {f.logoUrl && <GlassButton onClick={() => setF({ ...f, logoUrl: "" })}>Remove</GlassButton>}
          </div>
        </div>
      </GlassPanel>
      {save.error && <p role="alert" className="g-error">{save.error}</p>}
      {save.ok && <p role="status" className="g-ok">{save.ok}</p>}
      <GlassButton type="submit" tone="primary" disabled={save.busy || uploading}>{save.busy ? "Saving…" : "Save"}</GlassButton>
    </form>
  );
}
