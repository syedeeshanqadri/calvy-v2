"use client";
import { useState } from "react";
import { GlassPanel } from "@/components/glass";
import { SaveBar } from "@/components/clinic/SaveBar";
import { uploadPhoto, useSave } from "@/components/clinic/useSave";

type Form = { name: string; address: string; phone: string; mapsUrl: string; logoUrl: string };

export function ClinicForm({ initial }: { initial: Form }) {
  const [f, setF] = useState(initial);
  const [base, setBase] = useState(initial);
  const dirty = JSON.stringify(f) !== JSON.stringify(base);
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
    <form onSubmit={(e) => { e.preventDefault(); void save.run("/api/clinic/settings", "PATCH", f).then((r) => { if (r.ok) setBase(f); }); }} style={{ display: "grid", gap: 16 }}>
      <GlassPanel className="s-card">
        <label className="g-field">Clinic name<input className="g-input" value={f.name} onChange={set("name")} required maxLength={120} /></label>
        <label className="g-field">Address<input className="g-input" value={f.address} onChange={set("address")} maxLength={300} autoComplete="street-address" /></label>
        <label className="g-field">Phone<input className="g-input" value={f.phone} onChange={set("phone")} inputMode="tel" maxLength={40} autoComplete="tel" /></label>
        <label className="g-field">Google Maps link (for Directions)<input className="g-input" value={f.mapsUrl} onChange={set("mapsUrl")} placeholder="https://maps.app.goo.gl/..." inputMode="url" maxLength={500} /></label>
        <div className="g-field">
          Logo
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            {f.logoUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={f.logoUrl} alt="Clinic logo" width={56} height={56} style={{ borderRadius: 12, objectFit: "cover" }} /> : <span className="g-muted">No logo yet</span>}
            <label className="btn" style={{ cursor: "pointer" }}>{uploading ? "Uploading…" : f.logoUrl ? "Change logo" : "Upload logo"}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} aria-label="Upload logo" /></label>
            {f.logoUrl && <button type="button" className="btn" onClick={() => setF({ ...f, logoUrl: "" })}>Remove</button>}
          </div>
        </div>
      </GlassPanel>
      <SaveBar dirty={dirty || uploading} busy={save.busy || uploading} error={save.error} ok={save.ok} onDiscard={() => setF(base)} />
    </form>
  );
}
