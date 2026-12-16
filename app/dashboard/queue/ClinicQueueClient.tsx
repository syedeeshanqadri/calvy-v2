"use client";

import { NotesBox } from "@/components/clinic/NotesBox";
import { useCallback, useEffect, useState } from "react";
import { ClinicIllustration, ConfirmSheet, Counter, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { useLivePoll } from "@/lib/useLivePoll";
import { buttonStates, counters, lateLabel, patientLine, type QueueMe } from "@/lib/clinicQueueView";
import type { QueueRow, QueueSessionInfo, QueueView } from "@/lib/queueDb";

type Payload = { key: string; sessions: QueueSessionInfo[]; queue: QueueView | null; me: QueueMe | null; error: string };
type CheckIn = "NOT_ARRIVED" | "ON_THE_WAY" | "ARRIVED";

const POLL_MS = 10_000;
const CHECK_IN: { value: CheckIn; label: string }[] = [{ value: "ARRIVED", label: "Arrived" }, { value: "ON_THE_WAY", label: "On the way" }, { value: "NOT_ARRIVED", label: "Not arrived" }];
const NO_ONE: QueueMe = { role: "reception", control: "BOTH", canControl: false };

/** The clinic queue screen: counters, who is being seen, the waiting list with arrival state, walk-ins, running late and close. */
export function ClinicQueueClient({ today, viewerName, viewerPhoto = null, services, clinicName }: { today: string; viewerName: string; viewerPhoto?: string | null; services: { id: string; name: string }[]; clinicName: string }) {
  const [date, setDate] = useState(today);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [data, setData] = useState<Payload | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [walkOpen, setWalkOpen] = useState(false);
  const [walk, setWalk] = useState({ name: "", phone: "", serviceId: services[0]?.id ?? "" });
  const key = `${date}|${sessionId ?? ""}|${tick}`;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/queue?date=${date}${sessionId ? `&sessionId=${sessionId}` : ""}`)
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
      .then(({ ok, body }) => {
        if (!cancelled) setData({ key, sessions: ok ? body.sessions ?? [] : [], queue: ok ? body.queue ?? null : null, me: ok ? body.me ?? null : null, error: ok ? "" : body.error ?? "Could not load the queue." });
      })
      .catch(() => { if (!cancelled) setData({ key, sessions: [], queue: null, me: null, error: "Network error. Retrying…" }); });
    return () => { cancelled = true; };
  }, [key, date, sessionId]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  useLivePoll(() => { if (!busy) refresh(); }, POLL_MS);

  const sessions = data?.sessions ?? [];
  const queue = data?.queue ?? null;
  const me = data?.me ?? NO_ONE;
  const serving = queue?.open.find((r) => r.state === "SERVING") ?? null;
  const waiting = queue?.open.filter((r) => r.state !== "SERVING") ?? [];
  const stats = counters(queue?.open ?? [], queue?.closed ?? []);
  const btn = buttonStates({ me, serving, waiting: waiting.length, sessionClosed: !!queue?.sessionClosed, busy, hasToken: stats.booked > 0 });

  async function post(url: string, body: unknown, ok: (d: Record<string, unknown>) => string) {
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Something went wrong.");
      setMessage(ok(d));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
      refresh();
    }
  }
  const act = (action: string, extra: Record<string, unknown> = {}) =>
    post("/api/queue/action", { sessionId: queue!.session.id, date, action, ...extra }, (d) => String(d.message ?? "Done."));

  const [closeAsk, setCloseAsk] = useState(false);
  const closeSession = () => setCloseAsk(true);
  async function addWalkIn(e: React.FormEvent) {
    e.preventDefault();
    if (!queue) return;
    const done = await post("/api/queue/walk-in", { sessionId: queue.session.id, date, name: walk.name, phone: walk.phone, serviceId: walk.serviceId || undefined },
      (d) => `Walk-in added: token ${d.tokenNumber} for ${walk.name.trim()}, around ${d.etaTime}.`);
    if (done) { setWalk((w) => ({ ...w, name: "", phone: "" })); setWalkOpen(false); }
  }

  const late = queue ? lateLabel(queue.lateMinutes) : null;
  const hint = (b: keyof typeof btn) => (btn[b].reason ? <span className="sr-only"> ({btn[b].reason})</span> : null);
  const why = (b: keyof typeof btn) => (btn[b].enabled ? undefined : btn[b].reason ?? undefined);

  return (
    <GlassApp className="rounded-3xl p-4 sm:p-6" >
      <div data-testid="clinic-queue" style={{ display: "grid", gap: 16 }}>
        <header style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "space-between" }}>
          <div style={{ minWidth: 0 }}>
            <p className="g-muted" style={{ margin: 0, fontSize: 14 }}>{clinicName}</p>
            <h1 style={{ fontSize: 26, fontWeight: 700, margin: "2px 0 0" }}>Hello, {viewerName || "there"}</h1>
            {late && <p data-testid="late-chip" style={{ margin: "6px 0 0", fontWeight: 600, color: "var(--g-primary)" }}>{late}</p>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            {viewerPhoto ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={viewerPhoto} alt="" width={56} height={56} style={{ width: 56, height: 56, borderRadius: 999, objectFit: "cover", border: "2px solid var(--g-border)" }} /> : null}
            <ClinicIllustration name="clinic" size={viewerPhoto ? 72 : 96} />
          </div>
        </header>

        <GlassPanel style={{ padding: 14, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
          <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
            <span className="g-muted">Date</span>
            <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSessionId(null); setData(null); }} style={{ minHeight: 44, borderRadius: 14, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.7)", padding: "0 12px" }} />
          </label>
          {sessions.length > 1 && (
            <label style={{ display: "grid", gap: 4, fontSize: 13, flex: 1, minWidth: 180 }}>
              <span className="g-muted">Doctor and session</span>
              <select data-testid="session-picker" value={queue?.session.id ?? ""} onChange={(e) => setSessionId(e.target.value)} style={{ minHeight: 44, borderRadius: 14, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.7)", padding: "0 12px" }}>
                {sessions.map((s) => <option key={s.id} value={s.id}>{s.staffName ? `${s.staffName}, ` : ""}{s.name} ({s.startTime} to {s.endTime})</option>)}
              </select>
            </label>
          )}
        </GlassPanel>

        {!data && <p className="g-muted">Loading the queue…</p>}
        {data?.error && <p role="alert" style={{ color: "#9b1c1c", margin: 0 }}>{data.error}</p>}
        {data && !data.error && sessions.length === 0 && (
          <GlassPanel style={{ padding: 24, textAlign: "center" }}>
            <ClinicIllustration name="empty" />
            <p style={{ margin: "8px 0 0", fontWeight: 600 }}>No session runs on this day.</p>
            <p className="g-muted" style={{ margin: "4px 0 0" }}>Pick another date, or add sessions in Settings.</p>
          </GlassPanel>
        )}

        {queue && (
          <>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))" }}>
              <Counter label="Booked" value={stats.booked} /><Counter label="Waiting" value={stats.waiting} /><Counter label="Seen" value={stats.seen} /><Counter label="Not present" value={stats.notPresent} />
            </div>

            <div className="g-qcols">
            <div className="g-qleft">
            <GlassPanel dark style={{ padding: 20 }} data-testid="now-seeing">
              <p style={{ margin: 0, opacity: 0.85, fontSize: 14 }}>Now seeing</p>
              {serving ? (
                <>
                  <p className="g-display" style={{ fontSize: 44, fontWeight: 700, margin: "2px 0 0" }}>Token {serving.tokenNumber}</p>
                  <p style={{ margin: "2px 0 0", fontSize: 17 }}>{patientLine(serving)}</p>
                  <p style={{ margin: "4px 0 0", opacity: 0.85, fontSize: 14 }}>
                    {serving.serviceName}{serving.followUp ? " · Follow-up" : ""}{serving.source === "WALK_IN" ? " · Walk-in" : ""}{serving.isOnline ? " · Online" : ""}
                  </p>
                </>
              ) : <p style={{ fontSize: 20, margin: "6px 0 0" }}>Nobody yet. {waiting.length > 0 ? "Call the next token." : "The queue is empty."}</p>}
              {serving && <NotesBox appointmentId={serving.id} light />}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
                {serving ? (
                  <GlassButton tone="accent" disabled={!btn.attended.enabled} title={why("attended")} onClick={() => void act("attend", { appointmentId: serving.id, callNext: true })} data-testid="btn-attended">Attended · Call next{hint("attended")}</GlassButton>
                ) : (
                  <GlassButton tone="accent" disabled={!btn.callNext.enabled} title={why("callNext")} onClick={() => void act("next")} data-testid="btn-call-next">Call next{hint("callNext")}</GlassButton>
                )}
                <GlassButton disabled={!btn.notPresent.enabled} title={why("notPresent")} onClick={() => serving && void act("not_present", { appointmentId: serving.id })} data-testid="btn-not-present">Not present{hint("notPresent")}</GlassButton>
                <GlassButton disabled={!btn.skip.enabled} title={why("skip")} onClick={() => serving && void act("skip", { appointmentId: serving.id })} data-testid="btn-skip">Skip{hint("skip")}</GlassButton>
                <GlassButton disabled={!btn.followUp.enabled} title={why("followUp")} onClick={() => serving && void post("/api/queue/action", { sessionId: queue.session.id, date, action: "follow_up", appointmentId: serving.id }, (d) => String(d.message))} data-testid="btn-follow-up">Book follow-up{hint("followUp")}</GlassButton>
              </div>
            </GlassPanel>

            {(message || error) && <p role={error ? "alert" : "status"} style={{ margin: 0, fontWeight: 600, color: error ? "#9b1c1c" : "var(--g-primary)" }}>{error || message}</p>}

            </div>
            <div className="g-qright">
            <GlassPanel large style={{ padding: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Waiting ({waiting.length})</h2>
                <GlassButton tone="primary" disabled={!btn.walkIn.enabled} title={why("walkIn")} onClick={() => setWalkOpen(true)} data-testid="btn-walk-in">+ Walk-in</GlassButton>
              </div>
              {waiting.length === 0 ? <p className="g-muted" style={{ margin: 0 }}>Nobody is waiting.</p> : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                  {waiting.map((r) => <WaitingRow key={r.id} r={r} disabled={!btn.checkIn.enabled} onCheckIn={(v) => void act("check_in", { appointmentId: r.id, checkIn: v })} />)}
                </ul>
              )}
            </GlassPanel>
            </div>
            </div>

            <GlassPanel style={{ padding: 16, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
              <span style={{ fontWeight: 600 }}>Running late</span>
              <GlassButton disabled={!btn.late.enabled} title={why("late")} onClick={() => void act("late", { minutes: 15 })} data-testid="btn-late-15">+15 min</GlassButton>
              <GlassButton disabled={!btn.late.enabled} title={why("late")} onClick={() => void act("late", { minutes: 30 })} data-testid="btn-late-30">+30 min</GlassButton>
              <span style={{ flex: 1 }} />
              <GlassButton tone="dark" disabled={!btn.close.enabled} title={why("close")} onClick={closeSession} data-testid="btn-close">Close today&apos;s session</GlassButton>
            </GlassPanel>
            {!btn.attended.enabled && !me.canControl && <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>{btn.attended.reason}</p>}
          </>
        )}
      </div>

      <ConfirmSheet open={closeAsk} title="Close today's session?" confirmLabel="Close the session" danger busy={busy} onCancel={() => setCloseAsk(false)} onConfirm={() => { setCloseAsk(false); void act("close"); }}>
        Everyone still waiting is told, and keeps their fee for one free rebooking.
      </ConfirmSheet>
      <FullScreenSheet open={walkOpen} title="Add a walk-in" onClose={() => setWalkOpen(false)}>
        <form onSubmit={addWalkIn} style={{ display: "grid", gap: 14, maxWidth: 420 }}>
          <label style={{ display: "grid", gap: 4 }}>Name<input required value={walk.name} onChange={(e) => setWalk({ ...walk, name: e.target.value })} style={field} /></label>
          <label style={{ display: "grid", gap: 4 }}>Phone<input required inputMode="tel" value={walk.phone} onChange={(e) => setWalk({ ...walk, phone: e.target.value })} style={field} /></label>
          {services.length > 1 && (
            <label style={{ display: "grid", gap: 4 }}>Service
              <select value={walk.serviceId} onChange={(e) => setWalk({ ...walk, serviceId: e.target.value })} style={field}>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </label>
          )}
          <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>Walk-ins take the last place in the queue. No fee.</p>
          <GlassButton tone="primary" type="submit" disabled={busy || !walk.name.trim() || !walk.phone.trim()} data-testid="walk-in-submit">Add to queue</GlassButton>
        </form>
      </FullScreenSheet>
    </GlassApp>
  );
}

const field = { minHeight: 48, borderRadius: 14, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.8)", padding: "0 12px", fontSize: 16 } as const;

function WaitingRow({ r, disabled, onCheckIn }: { r: QueueRow; disabled: boolean; onCheckIn: (v: CheckIn) => void }) {
  return (
    <li className="g-panel" style={{ padding: 12, display: "grid", gap: 8 }} data-testid={`waiting-${r.tokenNumber}`}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <span style={{ fontWeight: 700 }}>#{r.tokenNumber} {patientLine(r)}</span>
        <span className="g-muted" style={{ fontSize: 13 }}>around {r.etaTime}</span>
      </div>
      <div className="g-muted" style={{ fontSize: 13 }}>
        {r.serviceName}{r.followUp ? " · Follow-up" : ""}{r.source === "WALK_IN" ? " · Walk-in" : ""}{r.notPresentCount > 0 ? ` · missed ${r.notPresentCount} call${r.notPresentCount > 1 ? "s" : ""}` : ""}
      </div>
      <div role="group" aria-label={`Arrival of token ${r.tokenNumber}`} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {CHECK_IN.map((c) => (
          <button key={c.value} type="button" className="g-btn" disabled={disabled} aria-pressed={r.checkIn === c.value} onClick={() => onCheckIn(c.value)}
            style={r.checkIn === c.value ? { background: "var(--g-primary)", color: "#fff", borderColor: "transparent" } : undefined} data-testid={`checkin-${r.tokenNumber}-${c.value}`}>{c.label}</button>
        ))}
      </div>
    </li>
  );
}
