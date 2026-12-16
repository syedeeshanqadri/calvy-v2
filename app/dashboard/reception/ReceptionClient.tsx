"use client";

import { useCallback, useEffect, useState } from "react";
import { ClinicIllustration, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { useLivePoll } from "@/lib/useLivePoll";
import { buttonStates, lateLabel, type QueueMe } from "@/lib/clinicQueueView";
import { cardTitle, searchCards } from "@/lib/receptionView";
import type { QueueRow, ReceptionCard } from "@/lib/queueDb";

type Payload = { key: string; cards: ReceptionCard[]; me: QueueMe | null; error: string };
const POLL_MS = 10_000;
const TINTS = ["#CFE6EC", "#FCE3A6", "#DCE5FA"];
const initials = (n: string) => n.replace(/^Dr\.?\s*/i, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const STATE = {
  seeing: { label: "Seeing patients", bg: "#D6F2EE", fg: "#0A5C58" },
  late: { label: "Running late", bg: "#FDEFC8", fg: "#6B4A00" },
  idle: { label: "Not started", bg: "#E8ECF2", fg: "#33465E" },
  closed: { label: "Closed", bg: "#E8ECF2", fg: "#33465E" },
};
const CHIPS = {
  arrived: { label: "Arrived", bg: "#D6F2EE", fg: "#0A5C58" }, walk: { label: "Walk-in", bg: "#E3ECFA", fg: "#123C8C" },
  way: { label: "On the way", bg: "#FDEFC8", fg: "#6B4A00" }, not: { label: "Not arrived", bg: "#E8ECF2", fg: "#33465E" },
};
const NO_ONE: QueueMe = { role: "reception", control: "BOTH", canControl: false };

/** Reception home: a card per doctor (who is in the cabin, the next three), search, check-in and walk-ins. */
export function ReceptionClient({ today, services, clinicName, viewerName = "", viewerPhoto = null }: { today: string; services: { id: string; name: string }[]; clinicName: string; viewerName?: string; viewerPhoto?: string | null }) {
  const [date, setDate] = useState(today);
  const [data, setData] = useState<Payload | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [walkOpen, setWalkOpen] = useState(false);
  const [walk, setWalk] = useState({ sessionId: "", name: "", phone: "", serviceId: services[0]?.id ?? "" });
  const key = `${date}|${tick}`;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/queue/reception?date=${date}`)
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
      .then(({ ok, body }) => { if (!cancelled) setData({ key, cards: ok ? body.cards ?? [] : [], me: ok ? body.me ?? null : null, error: ok ? "" : body.error ?? "Could not load." }); })
      .catch(() => { if (!cancelled) setData({ key, cards: [], me: null, error: "Network error. Retrying…" }); });
    return () => { cancelled = true; };
  }, [key, date]);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  useLivePoll(() => { if (!busy) refresh(); }, POLL_MS);

  const cards = data?.cards ?? [];
  const me = data?.me ?? NO_ONE;
  const hits = searchCards(cards, query);

  async function post(url: string, body: unknown, ok: (d: Record<string, unknown>) => string) {
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Something went wrong.");
      setMessage(ok(d));
      return true;
    } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); refresh(); }
  }
  const act = (c: ReceptionCard, action: string, extra: Record<string, unknown> = {}) =>
    post("/api/queue/action", { sessionId: c.session.id, date, action, ...extra }, (d) => String(d.message ?? "Done."));
  const checkIn = (c: ReceptionCard, r: QueueRow) => act(c, "check_in", { appointmentId: r.id, checkIn: "ARRIVED" });

  async function addWalkIn(e: React.FormEvent) {
    e.preventDefault();
    const sessionId = walk.sessionId || cards[0]?.session.id;
    if (!sessionId) return;
    const done = await post("/api/queue/walk-in", { sessionId, date, name: walk.name, phone: walk.phone, serviceId: walk.serviceId || undefined }, (d) => `Walk-in added: token ${d.tokenNumber} for ${walk.name.trim()}, around ${d.etaTime}.`);
    if (done) { setWalk((w) => ({ ...w, name: "", phone: "" })); setWalkOpen(false); }
  }

  const waitingTotal = cards.reduce((n, c) => n + c.waiting.length, 0);
  const inCabin = cards.filter((c) => c.serving).length;
  const sessionLabel = new Set(cards.map((c) => c.session.name)).size === 1 ? cards[0].session.name : "All sessions";
  const controlLabel = me.control === "BOTH" ? "Reception + Doctors" : me.control === "RECEPTION" ? "Reception" : "Doctors";

  return (
    <GlassApp>
      <div data-testid="reception" style={{ display: "grid", gap: 20 }}>
        <header className="g-panel g-panel-lg r-head">
          {viewerPhoto
            /* eslint-disable-next-line @next/next/no-img-element */
            ? <img src={viewerPhoto} alt="" width={64} height={64} className="r-photo" />
            : <span className="r-photo r-photo-ph" aria-hidden="true">{(viewerName || clinicName).charAt(0).toUpperCase()}</span>}
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            <div className="g-muted" style={{ fontSize: 14, fontWeight: 500 }}>Welcome back, {viewerName || "Reception"}</div>
            <h1 className="g-display" style={{ margin: "2px 0 0", fontSize: 30, letterSpacing: "-0.02em" }}>{clinicName}{cards.length ? ` · ${sessionLabel}` : ""}</h1>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <input type="search" aria-label="Search by name, phone or token" placeholder="Find name, phone or token" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="reception-search" className="r-find" />
            <input type="date" aria-label="Date" value={date} onChange={(e) => { setDate(e.target.value); setData(null); }} className="r-find" style={{ width: "auto" }} />
            <button type="button" className="r-blue" disabled={busy || cards.length === 0} onClick={() => setWalkOpen(true)} data-testid="reception-walk-in">+ Walk-in token</button>
          </div>
        </header>

        <div className="r-pills">
          <span className="r-pill-dark">All doctors · {cards.length}</span>
          <span className="g-panel r-pill">Waiting {waitingTotal}</span>
          <span className="g-panel r-pill">In cabin {inCabin}</span>
          <span className="g-panel r-pill" style={{ color: "#0A5C58" }}>Queue control: {controlLabel}</span>
        </div>

        {query.trim() && (
          <GlassPanel large style={{ padding: 18 }} data-testid="search-results">
            <h2 className="g-display" style={{ fontSize: 18, margin: "0 0 10px" }}>{hits.length ? `${hits.length} found` : "Nobody matches that"}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {hits.map((h) => (
                <li key={h.row.id} className="r-line" style={{ flexWrap: "wrap" }}>
                  <span style={{ flex: 1, minWidth: 160, fontSize: 14, fontWeight: 600 }}><b className="g-display" style={{ color: "#123C8C", fontSize: 18 }}>#{h.row.tokenNumber}</b> {h.row.clientName} <span className="g-muted" style={{ fontWeight: 400 }}>with {cards[h.cardIndex].session.staffName ?? cards[h.cardIndex].session.name}{h.where === "cabin" ? " (in the cabin)" : ""}</span></span>
                  {h.where === "waiting" && <button type="button" className="r-out" style={{ minHeight: 40, padding: "0 14px" }} disabled={busy} onClick={() => void checkIn(cards[h.cardIndex], h.row)}>Check in</button>}
                </li>
              ))}
            </ul>
          </GlassPanel>
        )}

        {(message || error) && <p role={error ? "alert" : "status"} style={{ margin: 0, fontWeight: 600, color: error ? "#9b1c1c" : "var(--g-primary)" }}>{error || message}</p>}
        {!data && <p className="g-muted">Loading…</p>}
        {data?.error && <p role="alert" style={{ color: "#9b1c1c", margin: 0 }}>{data.error}</p>}
        {data && !data.error && cards.length === 0 && (
          <GlassPanel large style={{ padding: 24, textAlign: "center" }}><ClinicIllustration name="empty" /><p style={{ margin: "8px 0 0", fontWeight: 600 }}>No doctor sessions on this day.</p></GlassPanel>
        )}

        <section className="r-grid">
          {cards.map((c, i) => {
            const st = buttonStates({ me, serving: c.serving, waiting: c.waiting.length, sessionClosed: c.sessionClosed, busy, hasToken: true });
            const late = lateLabel(c.lateMinutes);
            const state = c.sessionClosed ? STATE.closed : late ? { ...STATE.late, label: late } : c.serving ? STATE.seeing : STATE.idle;
            const firstToCheckIn = c.next.find((r) => r.checkIn !== "ARRIVED");
            return (
              <div key={c.session.id} className="g-panel g-panel-lg r-card" data-testid={`card-${c.session.id}`}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  {c.session.staffPhoto
                    /* eslint-disable-next-line @next/next/no-img-element */
                    ? <img src={c.session.staffPhoto} alt="" width={46} height={46} className="r-avatar" />
                    : <span className="r-avatar" aria-hidden="true" style={{ background: TINTS[i % TINTS.length] }}>{initials(c.session.staffName ?? c.session.name)}</span>}
                  <div style={{ flexGrow: 1, minWidth: 0 }}>
                    <h2 className="g-display" style={{ margin: 0, fontSize: 19 }}>{c.session.staffName ?? c.session.name}</h2>
                    <div className="g-muted" style={{ fontSize: 13 }}>{[c.session.staffSpecialty, `${c.session.name} ${c.session.startTime} – ${c.session.endTime}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <span className="q-chip" style={{ background: state.bg, color: state.fg }}>{state.label}</span>
                </div>
                <div className="r-cabin">
                  <div style={{ fontSize: 12, color: "#BFD6FF", fontWeight: 700, letterSpacing: ".06em" }}>IN CABIN</div>
                  <div className="g-display" style={{ fontSize: 40, fontWeight: 700, lineHeight: 1 }}>{c.serving ? c.serving.tokenNumber : "–"}</div>
                  <div style={{ minWidth: 0, fontSize: 15, fontWeight: 600 }} data-testid={`cabin-${c.session.id}`}>{c.serving ? c.serving.clientName : "Free"}</div>
                </div>
                {c.next.length === 0 ? <p className="g-muted" style={{ margin: 0, fontSize: 14 }}>Nobody waiting.</p> : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                    {c.next.map((r) => {
                      const chip = r.checkIn === "ARRIVED" ? CHIPS.arrived : r.source === "WALK_IN" ? CHIPS.walk : r.checkIn === "ON_THE_WAY" ? CHIPS.way : CHIPS.not;
                      return (
                        <li key={r.id} className="r-line">
                          <div className="g-display" style={{ width: 40, fontSize: 20, fontWeight: 700, color: "#123C8C" }}>{r.tokenNumber}</div>
                          <div style={{ flexGrow: 1, minWidth: 0, fontSize: 14, fontWeight: 600 }}>{r.clientName}</div>
                          <span className="q-chip" style={{ background: chip.bg, color: chip.fg }}>{chip.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="r-btns">
                  <button type="button" className="r-blue" disabled={!st.callNext.enabled} title={st.callNext.reason ?? undefined} onClick={() => void act(c, c.serving ? "attend" : "next", c.serving ? { appointmentId: c.serving.id, callNext: true } : {})} data-testid={`send-in-${c.session.id}`}>Send in next</button>
                  <button type="button" className="r-out" disabled={!st.checkIn.enabled || !firstToCheckIn} onClick={() => firstToCheckIn && void checkIn(c, firstToCheckIn)} data-testid={`checkin-${c.session.id}`}>Check in</button>
                  <button type="button" className="r-out" disabled={!st.notPresent.enabled} title={st.notPresent.reason ?? undefined} onClick={() => c.serving && void act(c, "not_present", { appointmentId: c.serving.id })} data-testid={`not-present-${c.session.id}`}>Not present</button>
                </div>
                {!me.canControl && <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>{st.callNext.reason}</p>}
              </div>
            );
          })}
        </section>
      </div>

      <FullScreenSheet open={walkOpen} title="Add a walk-in token" onClose={() => setWalkOpen(false)}>
        <form onSubmit={addWalkIn} style={{ display: "grid", gap: 14, maxWidth: 420 }}>
          <label style={{ display: "grid", gap: 4 }}>Doctor
            <select value={walk.sessionId || cards[0]?.session.id || ""} onChange={(e) => setWalk({ ...walk, sessionId: e.target.value })} style={field} data-testid="walk-in-doctor">
              {cards.map((c) => <option key={c.session.id} value={c.session.id}>{cardTitle(c)}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 4 }}>Name<input required value={walk.name} onChange={(e) => setWalk({ ...walk, name: e.target.value })} style={field} /></label>
          <label style={{ display: "grid", gap: 4 }}>Phone<input required inputMode="tel" value={walk.phone} onChange={(e) => setWalk({ ...walk, phone: e.target.value })} style={field} /></label>
          {services.length > 1 && <label style={{ display: "grid", gap: 4 }}>Service<select value={walk.serviceId} onChange={(e) => setWalk({ ...walk, serviceId: e.target.value })} style={field}>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
          <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>Walk-ins take the last place in that doctor&apos;s queue. No fee.</p>
          <GlassButton tone="primary" type="submit" disabled={busy || !walk.name.trim() || !walk.phone.trim()} data-testid="reception-walk-in-submit">Add to queue</GlassButton>
        </form>
      </FullScreenSheet>
    </GlassApp>
  );
}

const field = { minHeight: 48, borderRadius: 14, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.8)", padding: "0 12px", fontSize: 16 } as const;
