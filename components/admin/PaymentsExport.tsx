"use client";
import { useState } from "react";

/** CSV export of the filtered list. It asks for a fresh authenticator code (the same 5-minute window as other sensitive admin actions). */
export function PaymentsExport({ query }: { query: string }) {
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/admin/payments/export${query ? `?${query}` : ""}`;

  async function download() {
    setBusy(true); setError("");
    try {
      // Ask first (a fresh code may be needed), then let the browser itself fetch and save the file: a plain navigation, no Blob in the page.
      const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}check=1`);
      if (res.status === 428) { setAsking(true); return; }
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? "The export failed."); return; }
      setAsking(false); setCode("");
      window.location.assign(url);
    } catch { setError("We could not reach the server."); }
    finally { setBusy(false); }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const r = await fetch("/api/admin/2fa/reauth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const data = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setError(data.error ?? "That code is not right."); return; }
    await download();
  }

  return (
    <div className="space-y-2">
      {!asking && <button type="button" onClick={download} disabled={busy} className="min-h-10 px-4 rounded-xl text-sm font-semibold border border-[#e8e6e0] bg-white hover:bg-[#f8f7f4] disabled:opacity-50">Export CSV</button>}
      {asking && (
        <form method="post" action="/api/form/needs-js" onSubmit={confirm} aria-label="Confirm export with authenticator" className="flex flex-wrap items-center gap-2">
          <label className="text-sm font-semibold" htmlFor="export-code">Authenticator code to export</label>
          <input id="export-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="h-10 w-32 rounded-xl border border-[#e8e6e0] px-3 text-sm" />
          <button type="submit" disabled={busy || code.replace(/\s/g, "").length < 6} className="min-h-10 px-4 rounded-xl text-sm font-semibold border border-[#e8e6e0] bg-white hover:bg-[#f8f7f4] disabled:opacity-50">Confirm and download</button>
          <button type="button" onClick={() => { setAsking(false); setCode(""); setError(""); }} className="min-h-10 px-3 text-sm underline">Cancel</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
