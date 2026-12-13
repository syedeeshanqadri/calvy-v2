"use client";
import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { ShieldCheck, X } from "lucide-react";

const DISMISS_KEY = "calvy_secure_account_dismissed";

/**
 * "Secure your account": optional, never blocking. Set a password right here (no email link: the session is already verified) or link Google.
 * The server decides whether to show it at all (nothing is shown when a password or Google is already set).
 */
export function SecureAccount({ callbackUrl, onDismiss, compact }: { callbackUrl: string; onDismiss?: () => void; compact?: boolean }) {
  const [googleOn, setGoogleOn] = useState(false);
  const [form, setForm] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { fetch("/api/account/google").then((r) => (r.ok ? r.json() : null)).then((j) => setGoogleOn(!!j?.enabled && !j?.linked)).catch(() => {}); }, []);

  async function setPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/account/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
      const j = await res.json().catch(() => ({}));
      if (res.ok) { setDone(true); setPw(""); } else setError(j.error ?? "Could not set the password. Try again.");
    } catch { setError("We could not reach the server. Try again."); }
    setBusy(false);
  }
  async function linkGoogle() {
    setBusy(true); setError("");
    const r = await fetch("/api/account/google", { method: "POST" });
    if (!r.ok) { setBusy(false); setError((await r.json().catch(() => ({}))).error ?? "Could not start linking."); return; }
    await signIn("google", { callbackUrl });
  }

  return (
    <section data-testid="secure-account" aria-label="Secure your account" className={`rounded-2xl border border-[#e8e6e0] bg-[#f8f7f4] ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-start gap-2">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#0284c7]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[#0f0f1a]">Secure your account</p>
          {done ? (
            <p role="status" data-testid="secure-done" className="text-sm text-green-700 mt-1">Password set. You can now sign in with your email and password.</p>
          ) : (
            <>
              <p className="text-xs text-[#6b6b80] mt-0.5">Optional. Sign in any time without waiting for an email.</p>
              {!form ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setForm(true)} className="min-h-11 rounded-xl border border-[#0284c7] px-4 text-sm font-semibold text-[#0284c7]">Set a password</button>
                  {googleOn && <button type="button" onClick={linkGoogle} disabled={busy} className="min-h-11 rounded-xl border border-[#e8e6e0] bg-white px-4 text-sm font-semibold text-[#0f0f1a] disabled:opacity-60">{busy ? "Opening Google…" : "Link Google"}</button>}
                </div>
              ) : (
                <form method="post" action="/api/form/needs-js" onSubmit={setPassword} className="mt-2 flex flex-wrap items-start gap-2">
                  <label htmlFor="secure-pw" className="sr-only">New password</label>
                  <input id="secure-pw" type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters" className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#e8e6e0] bg-white px-3 text-sm" />
                  <button type="submit" disabled={busy || pw.length < 8} className="min-h-11 rounded-xl bg-[#0f0f1a] px-4 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : "Save password"}</button>
                </form>
              )}
              <p role="alert" className="mt-1 min-h-4 text-xs text-red-700">{error}</p>
            </>
          )}
        </div>
        {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss" className="-my-2 -mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-[#6b6b80] hover:text-[#0f0f1a]"><X size={16} aria-hidden /></button>}
      </div>
    </section>
  );
}

/** The dashboard version: shown by the layout for 7 days after onboarding while no password or Google is set; dismissible (remembered in this browser). */
export function SecureAccountCard() {
  const [hidden, setHidden] = useState(true);
  useEffect(() => { try { setHidden(localStorage.getItem(DISMISS_KEY) === "1"); } catch { setHidden(false); } }, []);
  if (hidden) return null;
  const dismiss = () => { setHidden(true); try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* storage blocked: hidden for this visit */ } };
  return <div className="mx-auto w-full max-w-3xl px-4 pt-3"><SecureAccount callbackUrl="/dashboard?google=linked" onDismiss={dismiss} compact /></div>;
}
