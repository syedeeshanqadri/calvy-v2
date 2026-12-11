"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";

/** The inline email code that unlocks a "returning customers only" service: email, then the 6 digits, without leaving the booking. */
export function ReturningVerify({ businessSlug, businessName, serviceId, initialEmail, onVerified }: {
  businessSlug: string; businessName: string; serviceId: string; initialEmail: string;
  onVerified: (r: { email: string; unlocked: string[]; ticket: string }) => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [noVisit, setNoVisit] = useState(false);

  async function call(method: "POST" | "PUT", body: object) {
    setBusy(true); setError(""); setNoVisit(false);
    try {
      const res = await fetch("/api/customer/booking-code", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessSlug, email: email.trim(), ...body }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? "Something went wrong. Please try again."); return null; }
      return data as { unlocked?: string[]; verifiedTicket?: string };
    } catch { setError("Network error. Please try again."); return null; }
    finally { setBusy(false); }
  }

  async function send() {
    if (await call("POST", {})) { setSent(true); setCode(""); }
  }
  async function verify() {
    const data = await call("PUT", { code });
    if (!data) return;
    onVerified({ email: email.trim().toLowerCase(), unlocked: data.unlocked ?? [], ticket: data.verifiedTicket ?? "" });
    if (!data.unlocked?.includes(serviceId)) { setNoVisit(true); setSent(false); }
  }

  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  return (
    <div className="bk-card" data-testid="returning-verify" style={{ marginBottom: 12 }}>
      <div className="bk-field">
        <label htmlFor={`rv-email-${serviceId}`}>Email you used on your last visit</label>
        <input id={`rv-email-${serviceId}`} className="bk-input" type="email" autoComplete="email" value={email} disabled={sent} onChange={(e) => { setEmail(e.target.value); setNoVisit(false); }} />
      </div>
      {!sent ? (
        <button type="button" onClick={send} disabled={busy || !emailOk} className="st-btn st-btn-primary st-btn-block">
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} Email me a code
        </button>
      ) : (
        <>
          <p className="st-muted" role="status" style={{ fontSize: "0.875rem", marginBottom: 8 }}>We sent a 6-digit code to {email.trim()}.</p>
          <div className="bk-field">
            <label htmlFor={`rv-code-${serviceId}`}>6-digit code</label>
            <input id={`rv-code-${serviceId}`} className="bk-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          </div>
          <button type="button" onClick={verify} disabled={busy || code.length !== 6} className="st-btn st-btn-primary st-btn-block">
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} Verify
          </button>
          <p style={{ marginTop: 8, display: "flex", gap: 16, fontSize: "0.875rem" }}>
            <button type="button" onClick={send} disabled={busy} className="bk-link">Send a new code</button>
            <button type="button" onClick={() => { setSent(false); setError(""); }} className="bk-link">Change email</button>
          </p>
        </>
      )}
      {noVisit && <p className="bk-note warn" role="alert" style={{ marginTop: 10 }}>We couldn&apos;t find a past visit that unlocks this under {email.trim()}. Choose another option, or contact {businessName}.</p>}
      {error && <p className="bk-note err" role="alert" style={{ marginTop: 10 }}>{error}</p>}
    </div>
  );
}
