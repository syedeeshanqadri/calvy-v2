"use client";

import { useState } from "react";
import { ClinicIllustration, Counter, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";

export function GlassGallery() {
  const [open, setOpen] = useState(false);
  return (
    <GlassApp className="p-4 sm:p-8 rounded-3xl">
      <h1 style={{ fontSize: 28, fontWeight: 700, margin: "0 0 16px" }}>Calvy glass</h1>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", marginBottom: 16 }}>
        <Counter label="Booked" value={18} /><Counter label="Waiting" value={7} /><Counter label="Seen" value={9} /><Counter label="Not present" value={2} />
      </div>
      <GlassPanel large style={{ padding: 20, marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: "0 0 6px" }}>Dr A, morning session</h2>
        <p className="g-muted" style={{ margin: "0 0 14px" }}>Muted text on a frosted panel.</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <GlassButton>Skip</GlassButton><GlassButton tone="primary">Send in next</GlassButton><GlassButton tone="accent">Running late +15</GlassButton><GlassButton tone="dark">Close session</GlassButton><GlassButton disabled>Disabled</GlassButton>
        </div>
      </GlassPanel>
      <GlassPanel dark style={{ padding: 20, marginBottom: 16 }}>
        <p style={{ margin: 0, opacity: 0.85 }}>Now seeing</p>
        <p className="g-display" style={{ fontSize: 40, fontWeight: 700, margin: "4px 0 0" }}>Token 12</p>
      </GlassPanel>
      <GlassPanel style={{ padding: 20, display: "flex", gap: 20, flexWrap: "wrap", marginBottom: 16 }}>
        {(["clinic", "doctor", "queue", "empty"] as const).map((n) => <ClinicIllustration key={n} name={n} size={110} />)}
      </GlassPanel>
      <GlassButton tone="primary" onClick={() => setOpen(true)}>Open a full-screen sheet</GlassButton>
      <FullScreenSheet open={open} title="Clinic details" onClose={() => setOpen(false)}>
        <GlassPanel style={{ padding: 16 }}><p style={{ margin: 0 }}>Sheet content goes here.</p></GlassPanel>
      </FullScreenSheet>
    </GlassApp>
  );
}
