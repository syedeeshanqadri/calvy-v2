"use client";
import { useState } from "react";

/** Send JSON, keep one status line. `run` resolves true when the server accepted it. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  async function run(url: string, method: string, body?: unknown, done = "Saved."): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    setBusy(true); setError(""); setOk("");
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) { setError(String(data.error ?? "Could not save. Please try again.")); return { ok: false, data }; }
      setOk(done);
      return { ok: true, data };
    } catch {
      setError("No connection. Please try again.");
      return { ok: false, data: {} };
    } finally { setBusy(false); }
  }
  return { busy, error, ok, run, setError, setOk };
}

/** Upload a photo (doctor or logo) and return its URL. */
export async function uploadPhoto(file: File): Promise<{ url?: string; error?: string }> {
  const fd = new FormData(); fd.append("file", file);
  const r = await fetch("/api/clinic/photo", { method: "POST", body: fd });
  const d = await r.json().catch(() => ({}));
  return r.ok ? { url: d.url } : { error: d.error ?? "Upload failed." };
}
