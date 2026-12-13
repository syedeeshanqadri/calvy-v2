"use client";
import { useState } from "react";
import { useSession } from "next-auth/react";

type Msg = { ok: boolean; text: string } | null;

/**
 * The one place a signed-in owner verifies their email: "Email me a 6-digit code", type it here, done. No link, no navigation, the session stays the same
 * (it is refreshed in place so the verified flag reaches the pages and the gates). Uses /api/account/verify/code (lib/emailCode.ts).
 * Shared by the onboarding plan step, the dashboard banner and gates, and the held-offline step of a fallback sign-up.
 */
export function VerifyCodeBox({ email, onVerified, tone = "amber", autoFocus }: { email: string; onVerified?: () => void; tone?: "amber" | "plain"; autoFocus?: boolean }) {
  const { update } = useSession();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const btn = tone === "amber" ? "bg-amber-900 text-white" : "bg-[#0f0f1a] text-white";
  const field = tone === "amber" ? "border-amber-300" : "border-[#e8e6e0]";

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/account/verify/code", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.alreadyVerified) { await finish(); return; }
      if (res.ok) { setSent(true); setMsg({ ok: true, text: `We sent a 6-digit code to ${email}.` }); }
      else setMsg({ ok: false, text: json.error ?? "Could not send the code. Try again." });
    } catch { setMsg({ ok: false, text: "We could not reach the server. Try again." }); }
    setBusy(false);
  }

  async function finish() {
    setDone(true); setMsg({ ok: true, text: "Email verified." });
    try { await update(); } catch { /* the page reload below picks the flag up anyway */ }
    onVerified?.();
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/account/verify/code", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const json = await res.json().catch(() => ({}));
      if (res.ok) { await finish(); setBusy(false); return; }
      setMsg({ ok: false, text: json.error ?? "That code did not work. Try again." });
    } catch { setMsg({ ok: false, text: "We could not reach the server. Try again." }); }
    setBusy(false);
  }

  if (done) return <p role="status" data-testid="verify-done" className="text-sm font-semibold text-green-700">Email verified.</p>;
  return (
    <div data-testid="verify-code-box">
      {!sent ? (
        <button type="button" onClick={send} disabled={busy} className={`min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-60 ${btn}`}>{busy ? "Sending…" : "Email me a 6-digit code"}</button>
      ) : (
        <form method="post" action="/api/form/needs-js" onSubmit={verify} className="flex flex-wrap items-center gap-2">
          <label htmlFor="verify-code" className="sr-only">6-digit code</label>
          <input id="verify-code" autoFocus={autoFocus} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className={`min-h-11 w-36 rounded-xl border bg-white px-3 text-center text-lg tracking-widest text-[#0f0f1a] ${field}`} />
          <button type="submit" disabled={busy || code.length !== 6} className={`min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-60 ${btn}`}>{busy ? "Checking…" : "Verify"}</button>
          <button type="button" onClick={send} disabled={busy} className="min-h-11 px-2 text-sm font-semibold underline underline-offset-2">Send a new code</button>
        </form>
      )}
      <p role="status" className={`mt-2 min-h-4 text-xs ${msg?.ok ? "text-green-700" : "text-red-700"}`}>{msg?.text ?? ""}</p>
    </div>
  );
}
