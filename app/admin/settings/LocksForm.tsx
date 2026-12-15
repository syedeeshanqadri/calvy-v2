"use client";
import { useState } from "react";

export default function LocksForm({ initial }: { initial: { clinicOnly: boolean; premiumClosed: boolean } }) {
  const [clinicOnly, setClinicOnly] = useState(initial.clinicOnly);
  const [premiumClosed, setPremiumClosed] = useState(initial.premiumClosed);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true); setError(""); setMsg("");
    const r = await fetch("/api/admin/settings/locks", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clinicOnly, premiumClosed, reason }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.status === 428) { setNeedCode(true); return; }
    if (!r.ok) { setError(d.error ?? "Could not save."); return; }
    setMsg("Saved.");
  }
  async function confirmCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const r = await fetch("/api/admin/2fa/reauth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    setBusy(false);
    if (!r.ok) { setError((await r.json().catch(() => ({}))).error ?? "That code is not right."); return; }
    setNeedCode(false); setCode("");
    await save();
  }
  const box = "flex items-start gap-3 text-sm";
  return (
    <div className="space-y-3">
      <label className={box}><input type="checkbox" checked={clinicOnly} onChange={(e) => setClinicOnly(e.target.checked)} className="mt-1 h-4 w-4" data-testid="lock-clinic" />
        <span><b>Clinics only.</b> New sign-ups can pick only Clinic; the other business types are shown as &ldquo;Coming soon&rdquo; and refused by the server. Untick to reopen them.</span></label>
      <label className={box}><input type="checkbox" checked={premiumClosed} onChange={(e) => setPremiumClosed(e.target.checked)} className="mt-1 h-4 w-4" data-testid="lock-premium" />
        <span><b>Premium and Contact sales closed.</b> Shown as &ldquo;Coming soon&rdquo; and new checkouts are refused. Existing subscriptions keep working. Untick to reopen them.</span></label>
      <label className="block text-xs text-[#6b6b80]">Reason for the change (required)<input value={reason} onChange={(e) => setReason(e.target.value)} className="w-full h-10 rounded-xl border border-[#e8e6e0] px-3 text-sm bg-white" /></label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {msg && <p role="status" className="text-sm text-green-700">{msg}</p>}
      <button type="button" onClick={save} disabled={busy || reason.trim().length < 8} className="min-h-10 px-4 rounded-xl bg-accent text-white text-sm font-semibold disabled:opacity-50">Save locks</button>
      {needCode && (
        <form method="post" action="/api/form/needs-js" onSubmit={confirmCode} className="rounded-2xl border border-amber-300 p-4 space-y-2">
          <p className="text-sm font-semibold">Enter a fresh authenticator code to continue.</p>
          <div className="flex gap-2"><input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="h-10 w-28 rounded-xl border border-[#e8e6e0] px-3 text-sm bg-white" aria-label="Authenticator code" /><button type="submit" disabled={busy} className="min-h-10 px-4 rounded-xl border border-[#e8e6e0] text-sm font-semibold">Confirm</button></div>
        </form>
      )}
    </div>
  );
}
