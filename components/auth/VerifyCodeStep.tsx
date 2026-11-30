"use client";
import { useState } from "react";
import { MailCheck } from "lucide-react";

type Msg = { ok: boolean; text: string } | null;

/**
 * "Verify your email to publish your site": for an owner who signed up through the bot-check fallback (Turnstile was blocked in their browser).
 * Their site stays offline, and no customer email/WhatsApp or payment connection works, until they type the 6-digit code we email them.
 */
export function VerifyCodeStep({ email }: { email: string }) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/account/verify/code", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (res.ok) { setSent(true); setMsg({ ok: true, text: json.alreadyVerified ? "Your email is already verified. Reload the page." : `We sent a 6-digit code to ${email}.` }); }
      else setMsg({ ok: false, text: json.error ?? "Could not send the code. Try again." });
    } catch { setMsg({ ok: false, text: "We could not reach the server. Try again." }); }
    setBusy(false);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/account/verify/code", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const json = await res.json().catch(() => ({}));
      if (res.ok) { setMsg({ ok: true, text: "Verified. Your site is published." }); window.setTimeout(() => window.location.reload(), 800); return; }
      setMsg({ ok: false, text: json.error ?? "That code did not work. Try again." });
    } catch { setMsg({ ok: false, text: "We could not reach the server. Try again." }); }
    setBusy(false);
  }

  return (
    <div role="region" aria-label="Verify your email" data-testid="verify-code-step" className="border-b border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900">
      <div className="mx-auto max-w-xl">
        <p className="font-semibold flex items-center gap-2 text-base"><MailCheck size={18} aria-hidden />Verify your email to publish your site</p>
        <p className="mt-1 text-amber-800">Our security check could not run in your browser, so your site is not public yet, and customer emails, WhatsApp and payments stay off until you verify {email}.</p>
        {!sent ? (
          <button type="button" onClick={send} disabled={busy} className="mt-3 min-h-11 rounded-xl bg-amber-900 px-4 font-semibold text-white disabled:opacity-60">{busy ? "Sending…" : "Email me a 6-digit code"}</button>
        ) : (
          <form onSubmit={verify} className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="verify-code" className="sr-only">6-digit code</label>
            <input id="verify-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className="min-h-11 w-36 rounded-xl border border-amber-300 bg-white px-3 text-center text-lg tracking-widest text-[#0f0f1a]" />
            <button type="submit" disabled={busy || code.length !== 6} className="min-h-11 rounded-xl bg-amber-900 px-4 font-semibold text-white disabled:opacity-60">{busy ? "Checking…" : "Verify"}</button>
            <button type="button" onClick={send} disabled={busy} className="min-h-11 px-2 font-semibold underline underline-offset-2">Send a new code</button>
          </form>
        )}
        <p role="status" className={`mt-2 text-xs ${msg?.ok ? "text-green-700" : "text-red-700"}`}>{msg?.text ?? ""}</p>
      </div>
    </div>
  );
}
