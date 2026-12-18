"use client";

import { NotesBox } from "@/components/clinic/NotesBox";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, Clock, UserX } from "lucide-react";
import { ClinicIllustration, ConfirmSheet, Counter, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { WelcomeArt } from "@/components/clinic/WelcomeArt";
import { useLivePoll } from "@/lib/useLivePoll";
import { buttonStates, counters, lateLabel, patientLine, type QueueMe } from "@/lib/clinicQueueView";
import type { QueueRow, QueueSessionInfo, QueueView } from "@/lib/queueDb";

type Payload = { key: string; sessions: QueueSessionInfo[]; queue: QueueView | null; me: QueueMe | null; error: string };
type CheckIn = "NOT_ARRIVED" | "ON_THE_WAY" | "ARRIVED";

const POLL_MS = 10_000;
const CHECK_IN: { value: CheckIn; label: string }[] = [{ value: "ARRIVED", label: "Arrived" }, { value: "ON_THE_WAY", label: "On the way" }, { value: "NOT_ARRIVED", label: "Not arrived" }];
function greeting(): string { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
function dateLabel(iso: string): string { const d = new Date(`${iso}T12:00:00`); return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); }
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

  const session = queue?.session ?? sessions[0] ?? null;
  const asDoctor = me.role === "doctor" && session?.staffName;
  const heading = asDoctor ? session!.staffName! : viewerName || "there";
  const photo = (asDoctor ? session?.staffPhoto : null) ?? viewerPhoto;
  const sourceLabel = (r: QueueRow) => (r.source === "WALK_IN" ? "Walk-in" : r.isOnline ? "Online consultation" : r.source === "ONLINE" ? "Booked online" : "Added by reception");
  const tagLine = serving ? [serving.followUp ? "Follow-up · free" : null, serving.notPresentCount > 0 ? `Missed ${serving.notPresentCount} call${serving.notPresentCount > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ") : "";

  return (
    <GlassApp>
      <div data-testid="clinic-queue" className="q-stack">
        <section className="g-panel q-welcome">
          {photo
            /* eslint-disable-next-line @next/next/no-img-element */
            ? <img src={photo} alt="" width={48} height={48} className="q-photo" />
            : <span className="q-photo q-photo-ph" aria-hidden="true">{heading.replace(/^Dr\.?\s*/i, "").charAt(0).toUpperCase() || "C"}</span>}
          <div style={{ flex: "1 1 320px", minWidth: 0 }}>
            <div className="g-muted" style={{ fontSize: 13, lineHeight: "18px" }}>{clinicName}</div>
            <h2 className="g-display" style={{ margin: "2px 0 6px", fontSize: 22, lineHeight: "30px", fontWeight: 600 }}><span suppressHydrationWarning>{greeting()}</span>, {heading}</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 13 }}>
              {session?.staffSpecialty && <span className="q-pill" style={{ background: "#D4E3FA", color: "#123C8C" }}>{session.staffSpecialty}</span>}
              {session && <span className="q-pill" style={{ background: "#C4ECE6", color: "#08524E" }}>{session.name} · {session.startTime} – {session.endTime}</span>}
              <span className="q-pill" style={{ background: "#DDE3EC", color: "#2E4057" }}>{dateLabel(date)}</span>
              {late && <span data-testid="late-chip" className="q-pill" style={{ background: "#FBE3A8", color: "#5F4100" }}>{late}</span>}
            </div>
          </div>
          <WelcomeArt />
        </section>

        <div className="g-panel q-controls">
          <label className="q-ctl"><span className="g-muted">Date</span>
            <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSessionId(null); setData(null); }} className="g-input" style={{ minHeight: 44 }} />
          </label>
          {sessions.length > 1 && (
            <label className="q-ctl" style={{ flex: 1, minWidth: 180 }}><span className="g-muted">Doctor and session</span>
              <select data-testid="session-picker" value={queue?.session.id ?? ""} onChange={(e) => setSessionId(e.target.value)} className="g-select" style={{ minHeight: 44 }}>
                {sessions.map((x) => <option key={x.id} value={x.id}>{x.staffName ? `${x.staffName}, ` : ""}{x.name} ({x.startTime} to {x.endTime})</option>)}
              </select>
            </label>
          )}
        </div>

        {!data && <p className="g-muted">Loading the queue…</p>}
        {data?.error && <p role="alert" style={{ color: "#9b1c1c", margin: 0 }}>{data.error}</p>}
        {data && !data.error && sessions.length === 0 && (
          <GlassPanel style={{ padding: 24, textAlign: "center" }}>
            <ClinicIllustration name="empty" />
            <p style={{ margin: "8px 0 0", fontWeight: 600, fontSize: 15 }}>No session runs on this day.</p>
            <p className="g-muted" style={{ margin: "4px 0 0" }}>Pick another date, or add sessions in Settings.</p>
          </GlassPanel>
        )}

        {queue && (
          <>
            <section className="q-counters">
              <Counter label="Booked" value={stats.booked} color="#123C8C" tint="#E3ECFB" icon={<CalendarDays size={16} />} />
              <Counter label="Waiting" value={stats.waiting} color="#0A6B67" tint="#D6F1EC" icon={<Clock size={16} />} />
              <Counter label="Seen" value={stats.seen} color="#123C8C" tint="#E3ECFB" icon={<CheckCircle2 size={16} />} />
              <Counter label="Not present" value={stats.notPresent} color="#9A3412" tint="#FBE6D6" icon={<UserX size={16} />} />
            </section>

            <section className="q-main">
              <div className="q-now" data-testid="now-seeing">
                <div aria-hidden="true" className="q-glow" />
                <div className="q-now-head">
                  <span className="q-now-label">NOW SEEING</span>
                  {serving && <span className="q-now-src">{sourceLabel(serving)}</span>}
                </div>
                {serving ? (
                  <div className="q-now-body">
                    <div className="q-token"><span style={{ fontSize: 12, color: "#BFD6FF", fontWeight: 500 }}>TOKEN</span><span className="g-display q-big">{serving.tokenNumber}</span></div>
                    <div style={{ minWidth: 0 }}>
                      <div className="g-display" style={{ fontSize: 24, lineHeight: "32px", fontWeight: 600 }}>{patientLine(serving)}</div>
                      <div style={{ fontSize: 14, color: "#D6E4FF", marginTop: 4 }}>{serving.serviceName}</div>
                      {tagLine && <div style={{ fontSize: 14, color: "#F7CF7A", marginTop: 8, fontWeight: 500 }}>{tagLine}</div>}
                    </div>
                  </div>
                ) : <p style={{ fontSize: 18, margin: "4px 0 0", position: "relative" }}>Nobody yet. {waiting.length > 0 ? "Call the next token." : "The queue is empty."}</p>}
                {serving && <NotesBox appointmentId={serving.id} light />}
                {(message || error) && <p role={error ? "alert" : "status"} style={{ margin: 0, fontWeight: 500, color: error ? "#FFB4B4" : "#BFD6FF", position: "relative" }}>{error || message}</p>}
                <div className="q-actions">
                  {serving ? (
                    <button type="button" className="q-go" disabled={!btn.attended.enabled} title={why("attended")} onClick={() => void act("attend", { appointmentId: serving.id, callNext: true })} data-testid="btn-attended">Attended · Call next{hint("attended")}</button>
                  ) : (
                    <button type="button" className="q-go" disabled={!btn.callNext.enabled} title={why("callNext")} onClick={() => void act("next")} data-testid="btn-call-next">Call next{hint("callNext")}</button>
                  )}
                  <button type="button" className="q-ghost" disabled={!btn.notPresent.enabled} title={why("notPresent")} onClick={() => serving && void act("not_present", { appointmentId: serving.id })} data-testid="btn-not-present">Not present{hint("notPresent")}</button>
                  <button type="button" className="q-ghost" disabled={!btn.skip.enabled} title={why("skip")} onClick={() => serving && void act("skip", { appointmentId: serving.id })} data-testid="btn-skip">Skip{hint("skip")}</button>
                  <button type="button" className="q-ghost" disabled={!btn.followUp.enabled} title={why("followUp")} onClick={() => serving && void post("/api/queue/action", { sessionId: queue.session.id, date, action: "follow_up", appointmentId: serving.id }, (d) => String(d.message))} data-testid="btn-follow-up">Book follow-up{hint("followUp")}</button>
                </div>
              </div>

              <div className="g-panel q-wait">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <h2 className="g-display" style={{ margin: 0 }}>Waiting <span className="g-muted" style={{ fontSize: 14, fontWeight: 400 }}>({waiting.length})</span></h2>
                  <button type="button" className="btn btn-primary" disabled={!btn.walkIn.enabled} title={why("walkIn")} onClick={() => setWalkOpen(true)} data-testid="btn-walk-in">+ Walk-in</button>
                </div>
                {waiting.length === 0 ? <p className="g-muted" style={{ margin: 0 }}>Nobody is waiting.</p> : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                    {waiting.map((r) => <WaitingRow key={r.id} r={r} disabled={!btn.checkIn.enabled} onCheckIn={(v) => void act("check_in", { appointmentId: r.id, checkIn: v })} />)}
                  </ul>
                )}
                <div className="q-late">
                  <button type="button" className="btn" disabled={!btn.late.enabled} title={why("late")} onClick={() => void act("late", { minutes: 15 })} data-testid="btn-late-15">Running late +15</button>
                  <button type="button" className="btn" disabled={!btn.late.enabled} title={why("late")} onClick={() => void act("late", { minutes: 30 })} data-testid="btn-late-30">+30 min</button>
                </div>
                <button type="button" className="btn" style={{ color: "#9B1C1C" }} disabled={!btn.close.enabled} title={why("close")} onClick={closeSession} data-testid="btn-close">Close today&apos;s session</button>
              </div>
            </section>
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

const CHIP: Record<CheckIn, { bg: string; fg: string; label: string }> = {
  ARRIVED: { bg: "#C4ECE6", fg: "#08524E", label: "Arrived" },
  ON_THE_WAY: { bg: "#FBE3A8", fg: "#5F4100", label: "On the way" },
  NOT_ARRIVED: { bg: "#DDE3EC", fg: "#2E4057", label: "Not arrived" },
};

function WaitingRow({ r, disabled, onCheckIn }: { r: QueueRow; disabled: boolean; onCheckIn: (v: CheckIn) => void }) {
  const chip = CHIP[r.checkIn ?? "NOT_ARRIVED"];
  const meta = [r.age != null ? `${r.age}` : null, r.gender, r.serviceName, r.followUp ? "Follow-up" : null, r.source === "WALK_IN" ? "Walk-in" : null, `~${r.etaTime}`, r.notPresentCount > 0 ? `missed ${r.notPresentCount}` : null].filter(Boolean).join(" · ");
  return (
    <li className="q-row" data-testid={`waiting-${r.tokenNumber}`}>
      <div className="q-row-top">
        <div className="q-tok g-display" aria-label={`Token ${r.tokenNumber}`}>{r.tokenNumber}</div>
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, lineHeight: "20px" }}>{r.clientName}</div>
          <div className="g-muted" style={{ fontSize: 13 }}>{meta}</div>
        </div>
        <span className="chip" style={{ background: chip.bg, color: chip.fg }}>{chip.label}</span>
      </div>
      <div role="group" aria-label={`Arrival of token ${r.tokenNumber}`} className="q-seg">
        {CHECK_IN.map((c) => (
          <button key={c.value} type="button" disabled={disabled} aria-pressed={r.checkIn === c.value} onClick={() => onCheckIn(c.value)} data-testid={`checkin-${r.tokenNumber}-${c.value}`}>{c.label}</button>
        ))}
      </div>
    </li>
  );
}
