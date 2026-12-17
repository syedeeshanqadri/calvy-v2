"use client";
import { useEffect, useState } from "react";
import { ClinicIllustration, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { directionsHref, tokenMessage, whatsAppLink } from "@/lib/clinicBook";
import type { TrackingPage } from "@/lib/trackingDb";

const POLL_MS = 15_000;

/** The patient's live page for a clinic token: now serving, your token, people before you, the wait, running-late notice, directions, Can't come. */
export function ClinicTrackClient({ code, initial, back }: { code: string; initial: TrackingPage; back: { href: string; label: string } }) {
  const [page, setPage] = useState(initial);
  const [problem, setProblem] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");

  async function refresh() {
    try {
      const res = await fetch(`/api/track/${encodeURIComponent(code)}`, { cache: "no-store" });
      if (res.status === 404) { setProblem("This link is no longer valid."); return; }
      if (!res.ok) { setProblem("Could not refresh. Trying again…"); return; }
      setPage(await res.json()); setProblem("");
    } catch { setProblem("Could not refresh. Trying again…"); }
  }
  useEffect(() => {
    const id = setInterval(() => { void refresh(); }, POLL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  async function cancel() {
    setBusy(true); setCancelError("");
    const r = await fetch(`/api/track/${encodeURIComponent(code)}/cancel`, { method: "POST" });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setCancelError(String(d.error ?? "Could not cancel. Please call the clinic.")); return; }
    setCancelOpen(false);
    await refresh();
  }

  const { business: b, session, staffName, view } = page;
  const directions = directionsHref({ mapsUrl: b.mapsUrl, address: b.address, name: b.name });
  const shareHref = whatsAppLink(tokenMessage({ clinic: b.name, token: view.yourToken, doctor: staffName, dateLabel: session.dateLabel, eta: view.etaTime, trackUrl: typeof window !== "undefined" ? window.location.href : null }));
  const late = view.lateMinutes > 0 && view.state === "waiting";

  return (
    <GlassApp className="pt p-4 sm:p-8">
      <main style={{ maxWidth: 520, margin: "0 auto", display: "grid", gap: 14, position: "relative" }} data-testid="clinic-track" data-state={view.state}>
        <a href={back.href} className="g-btn" style={{ justifySelf: "start", textDecoration: "none" }}>← {back.label}</a>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div className="g-muted" style={{ fontSize: 13 }}>{b.name}{staffName ? ` · ${staffName}` : ""}</div>
            <h1 className="g-display" style={{ margin: "2px 0 0", fontSize: 22 }}>{view.state === "done" ? "Your visit" : "Your visit today"}</h1>
          </div>
          {["waiting", "serving"].includes(view.state) && <span className="t-live"><span aria-hidden="true" />Live</span>}
        </header>

        {view.carriedFromEarlier && view.state !== "moved" && <p className="g-panel" style={{ padding: 12, margin: 0 }}>Moved from an earlier day. This is your token now.</p>}

        {view.state === "waiting" && (
          <>
            <div className="t-card">
              <div aria-hidden="true" className="t-glow" />
              <div className="t-tiles">
                <div className="t-tile"><div className="t-cap">NOW SERVING</div><div className="g-display t-num" data-testid="now-serving">{view.nowServing !== null ? view.nowServing : "–"}</div>{view.nowServing === null && <span className="sr-only">Not started</span>}</div>
                <div className="t-tile t-mine"><div className="t-cap">YOUR TOKEN</div><div className="g-display t-num" data-testid="your-token">{view.yourToken}</div></div>
              </div>
              <div style={{ position: "relative", marginTop: 16, fontSize: 15, textAlign: "center" }}>
                <span data-testid="people-before">{view.ahead === 0 ? "You are next" : `${view.ahead} ${view.ahead === 1 ? "patient" : "patients"} before you`}</span>
                {view.etaMinutes !== null && <> · <b data-testid="wait">{view.etaMinutes <= 1 ? "any moment now" : `about ${view.etaMinutes} min`}</b>{view.etaTime ? <span> (around {view.etaTime})</span> : null}</>}
              </div>
              <div aria-hidden="true" className="t-bar"><div style={{ width: `${view.nowServing && view.yourToken ? Math.min(100, Math.round((view.nowServing / view.yourToken) * 100)) : 4}%` }} /></div>
            </div>
            {late && (
              <div role="status" data-testid="late-notice" className="g-panel t-late">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#9A5B00" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                <div><b>{staffName ?? "The doctor"} is running about {view.lateMinutes} minutes late.</b> The time above already includes it.</div>
              </div>
            )}
            {view.movedBack && <p className="g-panel" style={{ padding: 14, margin: 0 }}>You were not here when your number was called, so you were moved back ({view.missedCalls} of 4 calls missed). Please stay close.</p>}
            <div className="g-panel t-info">
              <div><span className="g-muted">Session</span><b>{session.name} · {session.startTime} – {session.endTime}</b></div>
              <div><span className="g-muted">Date</span><b>{session.dateLabel}</b></div>
              {staffName && <div><span className="g-muted">Doctor</span><b>{staffName}</b></div>}
              {page.followUp && <div><span className="g-muted">Free follow-up</span><b>until {page.followUp.untilLabel}</b></div>}
            </div>
            <svg width="354" height="92" viewBox="0 0 354 92" fill="none" stroke="#123C8C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ opacity: 0.55, maxWidth: "100%", height: "auto" }}>
              <path d="M0 50h70l10-22 14 44 12-34 8 12h60" stroke="#0E8A85" />
              <rect x="210" y="20" width="130" height="70" rx="8" /><path d="M210 40h130M275 48v26M262 61h26" />
            </svg>
          </>
        )}

        {view.state === "serving" && (
          <GlassPanel dark style={{ padding: 28, textAlign: "center" }}>
            <p style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>It is your turn</p>
            <p className="g-display" style={{ margin: "6px 0", fontSize: 64, fontWeight: 600, lineHeight: 1 }}>#{view.yourToken}</p>
            <p style={{ margin: 0 }}>Please go to {staffName ?? "the doctor"} now.</p>
          </GlassPanel>
        )}

        {view.state === "done" && (
          <GlassPanel large style={{ padding: 24, textAlign: "center", display: "grid", gap: 10 }}>
            <h2 className="g-display" style={{ margin: 0, fontSize: 22 }}>Your visit is complete</h2>
            <p className="g-muted" style={{ margin: 0 }}>Thank you for visiting {b.name}.</p>
            {page.followUp && <a className="g-btn g-btn-primary" style={{ textDecoration: "none" }} href={page.followUp.href} data-testid="follow-up-link">Book your free follow-up (until {page.followUp.untilLabel})</a>}
          </GlassPanel>
        )}

        {view.state === "no_show" && <Final title="You missed your token">Your number was called four times and you were not here, so token #{view.yourToken} was closed.{page.feeKept ? " Your ₹10 fee is kept: you can rebook once without paying it again." : ""}</Final>}
        {view.state === "cancelled" && <Final title="This token was cancelled">{page.feeKept ? "Your ₹10 fee is kept: you can rebook once without paying it again." : "You can book again on any date."}</Final>}
        {view.state === "moved" && <Final title="Moved to the next working day">{view.movedTo ? <>Token #{view.yourToken} is now token <b>#{view.movedTo.token}</b> on {view.movedTo.dateLabel}. <a href={`/booking/${view.movedTo.code}`}>Track your new token</a></> : `Token #${view.yourToken} was moved to the next working day.`}</Final>}
        {view.state === "pending_payment" && <Final title="Waiting for your payment">Your place is held for a short time while the payment completes.</Final>}
        {view.state === "expired" && <Final title="This booking expired">The payment was not completed in time, so the place was released.</Final>}

        <div className="t-actions">
          {directions && <a className="g-panel t-act" style={{ color: "#123C8C" }} href={directions} target="_blank" rel="noopener noreferrer" data-testid="directions">Get directions</a>}
          {page.canCancel && <button type="button" className="g-panel t-act" style={{ color: "#8A2C0D", border: 0 }} onClick={() => { setCancelError(""); setCancelOpen(true); }} data-testid="cant-come">Can&apos;t come</button>}
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          {["waiting", "serving"].includes(view.state) && <a className="g-btn g-btn-accent" style={{ textDecoration: "none" }} href={shareHref} target="_blank" rel="noopener noreferrer" data-testid="send-whatsapp">Send to my WhatsApp</a>}
          {b.phone && <a className="g-btn" style={{ textDecoration: "none" }} href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>Call the clinic</a>}
        </div>
        <p className="g-muted" style={{ textAlign: "center", margin: 0, fontSize: 13 }}>{problem || "Updates by itself every 15 seconds."}</p>
      </main>

      <FullScreenSheet open={cancelOpen} title="Can't come?" onClose={() => setCancelOpen(false)}>
        <div style={{ display: "grid", gap: 14, maxWidth: 520, margin: "0 auto" }}>
          <p style={{ margin: 0, fontSize: 18 }}>Give up token <b>#{view.yourToken}</b> with {staffName ?? "the doctor"}? The next patient moves up.</p>
          <p className="g-muted" style={{ margin: 0 }}>Your ₹10 confirmation fee is kept, and you can book once more at {b.name} without paying it again.</p>
          {cancelError && <p role="alert" className="g-error">{cancelError}</p>}
          <GlassButton tone="primary" onClick={() => void cancel()} disabled={busy} data-testid="confirm-cancel">{busy ? "Cancelling…" : "Yes, cancel my token"}</GlassButton>
          <GlassButton onClick={() => setCancelOpen(false)}>No, keep it</GlassButton>
        </div>
      </FullScreenSheet>
    </GlassApp>
  );
}

function Final({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <GlassPanel large style={{ padding: 24, textAlign: "center" }}>
      <h2 className="g-display" style={{ margin: "0 0 8px", fontSize: 22 }}>{title}</h2>
      <p style={{ margin: 0 }}>{children}</p>
    </GlassPanel>
  );
}
