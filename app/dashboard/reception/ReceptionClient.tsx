"use client";

import { useCallback, useEffect, useState } from "react";
import { ClinicIllustration, FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { useLivePoll } from "@/lib/useLivePoll";
import { buttonStates, lateLabel, type QueueMe } from "@/lib/clinicQueueView";
import { cardTitle, searchCards } from "@/lib/receptionView";
import type { QueueRow, ReceptionCard } from "@/lib/queueDb";

type Payload = { key: string; cards: ReceptionCard[]; me: QueueMe | null; error: string };
const POLL_MS = 10_000;
const NO_ONE: QueueMe = { role: "reception", control: "BOTH", canControl: false };

/** Reception home: a card per doctor (who is in the cabin, the next three), search, check-in and walk-ins. */
export function ReceptionClient({ today, services }: { today: string; services: { id: string; name: string }[] }) {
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

  return (
    <GlassApp className="rounded-3xl p-4 sm:p-6">
      <div data-testid="reception" style={{ display: "grid", gap: 16 }}>
        <header style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <h1 style={{ fontSize: 26, fontWeight: 700, margin: 0, flex: 1 }}>Reception</h1>
          <input type="date" aria-label="Date" value={date} onChange={(e) => { setDate(e.target.value); setData(null); }} style={{ minHeight: 44, borderRadius: 14, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.7)", padding: "0 12px" }} />
          <GlassButton tone="primary" disabled={busy || cards.length === 0} onClick={() => setWalkOpen(true)} data-testid="reception-walk-in">+ Walk-in token</GlassButton>
        </header>
        <input type="search" aria-label="Search by name, phone or token" placeholder="Search name, phone or token" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="reception-search"
          style={{ minHeight: 48, borderRadius: 16, border: "1px solid var(--g-border)", background: "rgba(255,255,255,.8)", padding: "0 16px", fontSize: 16 }} />

        {query.trim() && (
          <GlassPanel style={{ padding: 14 }} data-testid="search-results">
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: "0 0 8px" }}>{hits.length ? `${hits.length} found` : "Nobody matches that"}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {hits.map((h) => (
                <li key={h.row.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ flex: 1, minWidth: 160 }}><b>#{h.row.tokenNumber}</b> {h.row.clientName} <span className="g-muted">with {cards[h.cardIndex].session.staffName ?? cards[h.cardIndex].session.name}{h.where === "cabin" ? " (in the cabin)" : ""}</span></span>
                  {h.where === "waiting" && <GlassButton disabled={busy} onClick={() => void checkIn(cards[h.cardIndex], h.row)}>Check in</GlassButton>}
                </li>
              ))}
            </ul>
          </GlassPanel>
        )}

        {(message || error) && <p role={error ? "alert" : "status"} style={{ margin: 0, fontWeight: 600, color: error ? "#9b1c1c" : "var(--g-primary)" }}>{error || message}</p>}
        {!data && <p className="g-muted">Loading…</p>}
        {data?.error && <p role="alert" style={{ color: "#9b1c1c", margin: 0 }}>{data.error}</p>}
        {data && !data.error && cards.length === 0 && (
          <GlassPanel style={{ padding: 24, textAlign: "center" }}><ClinicIllustration name="empty" /><p style={{ margin: "8px 0 0", fontWeight: 600 }}>No doctor sessions on this day.</p></GlassPanel>
        )}

        <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))" }}>
          {cards.map((c) => {
            const st = buttonStates({ me, serving: c.serving, waiting: c.waiting.length, sessionClosed: c.sessionClosed, busy, hasToken: true });
            const late = lateLabel(c.lateMinutes);
            return (
              <GlassPanel key={c.session.id} large style={{ padding: 16, display: "grid", gap: 12 }} data-testid={`card-${c.session.id}`}>
                <div>
                  <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{c.session.staffName ?? c.session.name}</h2>
                  <p className="g-muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{cardTitle(c)}{late ? ` · ${late}` : ""}{c.sessionClosed ? " · Closed" : ""}</p>
                </div>
                <div className="g-dark" style={{ padding: 14 }}>
                  <p style={{ margin: 0, opacity: 0.85, fontSize: 13 }}>In the cabin</p>
                  <p className="g-display" style={{ margin: "2px 0 0", fontSize: 22, fontWeight: 700 }} data-testid={`cabin-${c.session.id}`}>{c.serving ? `#${c.serving.tokenNumber} ${c.serving.clientName}` : "Free"}</p>
                </div>
                <div>
                  <p style={{ margin: "0 0 6px", fontWeight: 600, fontSize: 14 }}>Next</p>
                  {c.next.length === 0 ? <p className="g-muted" style={{ margin: 0, fontSize: 14 }}>Nobody waiting.</p> : (
                    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                      {c.next.map((r) => (
                        <li key={r.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ flex: 1, minWidth: 0 }}><b>#{r.tokenNumber}</b> {r.clientName} <span className="g-muted" style={{ fontSize: 13 }}>{r.checkIn === "ARRIVED" ? "· here" : r.checkIn === "ON_THE_WAY" ? "· on the way" : ""}</span></span>
                          <GlassButton disabled={!st.checkIn.enabled || r.checkIn === "ARRIVED"} onClick={() => void checkIn(c, r)} data-testid={`checkin-${r.tokenNumber}`}>{r.checkIn === "ARRIVED" ? "Here" : "Check in"}</GlassButton>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <GlassButton tone="accent" disabled={!st.callNext.enabled} title={st.callNext.reason ?? undefined} onClick={() => void act(c, c.serving ? "attend" : "next", c.serving ? { appointmentId: c.serving.id, callNext: true } : {})} data-testid={`send-in-${c.session.id}`}>Send in next</GlassButton>
                  <GlassButton disabled={!st.notPresent.enabled} title={st.notPresent.reason ?? undefined} onClick={() => c.serving && void act(c, "not_present", { appointmentId: c.serving.id })} data-testid={`not-present-${c.session.id}`}>Not present</GlassButton>
                </div>
                {!me.canControl && <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>{st.callNext.reason}</p>}
              </GlassPanel>
            );
          })}
        </div>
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
