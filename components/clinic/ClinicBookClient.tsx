"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GlassApp, GlassButton, GlassPanel, ClinicIllustration } from "@/components/glass";
import { bookingDays, dayLabel, directionsHref, previewToken, rupees, tokenMessage, tokensLabel, whatsAppLink } from "@/lib/clinicBook";
import { launchCheckout } from "@/lib/payments/launchCheckout";
import type { FollowUpOffer } from "@/lib/followUp";

export interface BookDoctor { id: string; name: string; specialty: string; photoUrl: string; fee: number; serviceId: string; chargeMinor: number }
export interface BookClinic { slug: string; name: string; logoUrl: string | null; phone: string; address: string; mapsUrl: string | null; maxAdvanceDays: number; timezone: string; today: string; emailRequired: boolean }
type Option = { id: string; name: string; staffId: string | null; startTime: string; endTime: string; left: number; capacity?: number; minutesPerToken?: number; onLeave?: boolean };
type Token = { number: number; estimatedTime: string | null; dateLabel: string; staffName: string | null; trackUrl: string | null };

const GENDERS = [{ v: "female", l: "Female" }, { v: "male", l: "Male" }, { v: "other", l: "Other" }] as const;

/** The patient's booking flow for a clinic: doctor, day and session, details, the Rs 10 confirmation, then the token. One question per screen. */
export function ClinicBookClient({ clinic, doctors, followUp }: { clinic: BookClinic; doctors: BookDoctor[]; followUp: FollowUpOffer | null }) {
  const followDoctor = followUp ? doctors.find((d) => d.id === followUp.staffId) ?? null : null;
  const [doctor, setDoctor] = useState<BookDoctor | null>(followDoctor);
  const [date, setDate] = useState(clinic.today);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [next, setNext] = useState<{ date: string; sessionName: string } | null>(null);
  const [session, setSession] = useState<Option | null>(null);
  const [form, setForm] = useState({ name: followUp?.patientName ?? "", phone: "", email: followUp?.email ?? "", age: "", gender: "" });
  const [code, setCode] = useState("");
  const [codeOpen, setCodeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Token | null>(null);

  const days = useMemo(() => bookingDays(clinic.today, 14, clinic.maxAdvanceDays).filter((d) => !followUp || d <= followUp.until), [clinic.today, clinic.maxAdvanceDays, followUp]);
  const [go, setGo] = useState(false);
  const step = done ? 4 : session && go ? 3 : doctor ? 2 : 1;

  const load = useCallback(async (d: BookDoctor, day: string) => {
    setOptions(null); setNext(null); setSession(null); setGo(false);
    try {
      const r = await fetch(`/api/token-availability?slug=${encodeURIComponent(clinic.slug)}&date=${day}&serviceIds=${d.serviceId}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setOptions([]); setError(String(j.error ?? "Could not load the sessions.")); return; }
      setError("");
      setOptions(((j.sessions ?? []) as Option[]).filter((s) => s.staffId === d.id));
      setNext(j.nextAvailable ?? null);
    } catch { setOptions([]); setError("No connection. Please try again."); }
  }, [clinic.slug]);
  useEffect(() => { if (doctor) void load(doctor, date); }, [doctor, date, load]);

  const fee = followUp && doctor && followUp.staffId === doctor.id ? 0 : doctor?.chargeMinor ?? 0;
  const phoneOk = /^(\+?91)?[\s-]?[6-9]\d{4}[\s-]?\d{5}$/.test(form.phone.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!doctor || !session) return;
    if (!phoneOk) { setError("Enter a valid 10-digit mobile number."); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/bookings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessSlug: clinic.slug, serviceIds: [doctor.serviceId], staffId: doctor.id, tokenSessionId: session.id, date,
          clientName: form.name.trim(), clientEmail: form.email.trim(), clientPhone: form.phone.trim(),
          ...(form.age || form.gender ? { patientName: form.name.trim(), ...(form.age ? { patientAge: Number(form.age) } : {}), ...(form.gender ? { patientGender: form.gender } : {}) } : {}),
          ...(code.trim() ? { couponCode: code.trim() } : {}),
          ...(followUp && followUp.staffId === doctor.id ? { followUpTicket: followUp.ticket } : {}),
        }),
      });
      const data = await res.json().catch(() => ({} as Record<string, never>));
      if (!res.ok) { setError(String((data as { error?: string }).error ?? `We could not complete this booking (error ${res.status}). Please try again.`)); return; }
      const d = data as { checkout?: Parameters<typeof launchCheckout>[0]; token?: Token };
      if (d.checkout) {
        try { await launchCheckout(d.checkout); } catch { setError("We could not open the payment page. Your token is held for a few minutes; press Pay again."); }
        return;
      }
      if (d.token) setDone(d.token);
    } catch { setError("No connection. Please try again."); } finally { setBusy(false); }
  }

  const back = () => { setError(""); setGo(false); };
  const directions = directionsHref({ mapsUrl: clinic.mapsUrl, address: clinic.address, name: clinic.name });

  return (
    <GlassApp className="pt p-4 sm:p-8">
      <div style={{ maxWidth: 520, margin: "0 auto", display: "grid", gap: 14, position: "relative" }} data-testid="clinic-book" data-step={step}>
        <header style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {clinic.logoUrl /* eslint-disable-next-line @next/next/no-img-element */ ? <img src={clinic.logoUrl} alt="" width={44} height={44} style={{ borderRadius: 14, objectFit: "cover" }} /> : <span aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 14, background: "#123C8C", display: "grid", placeItems: "center" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg></span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="g-display" style={{ margin: 0, fontSize: 21 }}>{clinic.name}</h1>
            <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>{done ? "Your token" : clinic.address || "Book a token"}</p>
          </div>
        </header>

        {followUp && !done && <p role="status" className="g-panel" style={{ padding: 14, margin: 0 }}>Your free follow-up is open until <b>{followUp.untilLabel}</b>. It costs nothing.</p>}

        {step <= 2 && (
          <>
            <div className="b-label">1 · CHOOSE DOCTOR</div>
            {doctors.length === 0 && <GlassPanel style={{ padding: 20 }}><p className="g-muted" style={{ margin: 0 }}>This clinic has not opened bookings yet.</p></GlassPanel>}
            <section aria-label="Choose a doctor" style={{ display: "grid", gap: 12 }}>
              {doctors.filter((d, i, all) => all.findIndex((x) => x.id === d.id) === i).filter((d) => !followDoctor || d.id === followDoctor.id).map((d, i) => {
                const on = doctor?.id === d.id;
                return (
                  <button key={d.id} type="button" className={`g-panel b-doc${on ? " b-on" : ""}`} aria-pressed={on} onClick={() => { setDoctor(d); setError(""); }} data-testid="pick-doctor">
                    {d.photoUrl /* eslint-disable-next-line @next/next/no-img-element */ ? <img src={d.photoUrl} alt="" width={52} height={52} className="b-ph" /> : <span aria-hidden="true" className="b-ph" style={{ background: ["#CFE6EC", "#FCE3A6", "#DCE5FA"][i % 3] }}>{d.name.replace(/^Dr\.?\s*/i, "").charAt(0).toUpperCase()}</span>}
                    <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                      <b style={{ display: "block", fontSize: 16 }}>{d.name}</b>
                      <span className="g-muted" style={{ fontSize: 13 }}>{d.specialty} · Fee ₹{d.fee} at clinic</span>
                    </span>
                    {on && <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#123C8C" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Selected"><path d="M5 12l5 5 9-10" /></svg>}
                  </button>
                );
              })}
            </section>
          </>
        )}

        {step === 2 && doctor && (
          <section aria-label="Choose a day and session" style={{ display: "grid", gap: 14 }}>
            <div className="b-label" style={{ marginTop: 4 }}>2 · DAY AND SESSION</div>
            <div role="group" aria-label="Day" className="b-days">
              {days.map((d) => { const l = dayLabel(d, clinic.today); return (
                <button key={d} type="button" className={`b-day${d === date ? " b-on" : ""}`} aria-pressed={d === date} onClick={() => setDate(d)}>
                  <span style={{ fontSize: 14, fontWeight: 700 }}>{l.top}</span><span style={{ fontSize: 12, fontWeight: 500 }}>{l.bottom}</span>
                </button>
              ); })}
            </div>
            {options === null ? <p className="g-muted">Loading sessions…</p> : options.length === 0 ? (
              <GlassPanel style={{ padding: 20 }}>
                <p style={{ margin: 0 }}>No sessions on this day.</p>
                {next && <p className="g-muted" style={{ margin: "6px 0 0" }}>Next opening: {next.date} ({next.sessionName}).</p>}
              </GlassPanel>
            ) : (
              <div className="b-sessions">
                {options.map((s) => {
                  const full = s.left <= 0;
                  const on = session?.id === s.id;
                  return (
                    <button key={s.id} type="button" disabled={full} aria-pressed={on} className={`g-panel b-sess${on ? " b-sel" : ""}`} onClick={() => { setError(""); setSession(s); }} data-testid="pick-session">
                      <b style={{ display: "block" }}>{s.name}</b>
                      <span className="g-muted" style={{ display: "block", fontSize: 13 }}>{s.startTime} – {s.endTime}</span>
                      <span style={{ display: "block", fontSize: 13, fontWeight: 700, marginTop: 4, color: full ? "#8A2C0D" : "#0A5C58" }}>{tokensLabel(s)}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {session && (() => { const t = previewToken(session); return t ? (
              <div className="b-token" data-testid="token-preview">
                <div style={{ textAlign: "center" }}><div style={{ fontSize: 11, color: "#BFD6FF", fontWeight: 700 }}>YOUR TOKEN</div><div className="g-display" style={{ fontSize: 40, fontWeight: 600, lineHeight: 1 }}>{t.number}</div></div>
                <div style={{ fontSize: 14, lineHeight: 1.4 }}>Estimated time<br /><span style={{ fontSize: 20, fontWeight: 700 }}>around {t.time}</span></div>
              </div>
            ) : null; })()}
            {error && <p role="alert" className="g-error">{error}</p>}
            <button type="button" className="b-cta" disabled={!session} onClick={() => { setError(""); setGo(true); }} data-testid="book-continue">Continue · your details</button>
            <p className="g-muted" style={{ fontSize: 12, textAlign: "center", margin: 0 }}>Next: name, phone, age · {fee > 0 ? `confirm with a small UPI fee` : "no fee to confirm"}</p>
          </section>
        )}

        {step === 3 && doctor && session && (
          <form onSubmit={submit} aria-label="Your details" style={{ display: "grid", gap: 14 }}>
            <GlassButton onClick={back} style={{ justifySelf: "start" }}>← {session.name}</GlassButton>
            <GlassPanel style={{ padding: 16 }}><b>{doctor.name}</b><span className="g-muted"> · {dayLabel(date, clinic.today).top} {dayLabel(date, clinic.today).bottom} · {session.name}</span></GlassPanel>
            <h2 className="g-display" style={{ margin: 0, fontSize: 20 }}>Patient details</h2>
            <label className="g-field">Patient name<input className="g-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} autoComplete="name" /></label>
            <label className="g-field">Mobile number<input className="g-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required inputMode="tel" autoComplete="tel" placeholder="98765 43210" /></label>
            <label className="g-field">Email{clinic.emailRequired ? "" : " (optional)"}<input className="g-input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required={clinic.emailRequired} autoComplete="email" /><span className="g-muted" style={{ fontWeight: 400, fontSize: 13 }}>Your booking confirmation and token link are sent here.</span></label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12 }}>
              <label className="g-field">Age (optional)<input className="g-input" type="number" inputMode="numeric" min={0} max={120} value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} /></label>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="g-field" style={{ marginBottom: 6 }}>Sex (optional)</legend>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{GENDERS.map((g) => <button key={g.v} type="button" className="g-chip" aria-pressed={form.gender === g.v} onClick={() => setForm({ ...form, gender: form.gender === g.v ? "" : g.v })}>{g.l}</button>)}</div>
              </fieldset>
            </div>
            {fee > 0 && !codeOpen && <button type="button" className="g-chip" style={{ justifySelf: "start" }} onClick={() => setCodeOpen(true)}>Have a code?</button>}
            {fee > 0 && codeOpen && <label className="g-field">Discount code<input className="g-input" value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} autoCapitalize="characters" /></label>}
            <GlassPanel style={{ padding: 16 }}>
              {fee > 0
                ? <p style={{ margin: 0 }}>A <b>{rupees(fee)}</b> confirmation fee holds your token. You pay the doctor&apos;s fee (₹{doctor.fee}) at the clinic.</p>
                : <p style={{ margin: 0 }}>No confirmation fee. You pay the doctor&apos;s fee at the clinic{followUp ? " unless this is your free follow-up" : ""}.</p>}
            </GlassPanel>
            {error && <p role="alert" className="g-error">{error}</p>}
            <button type="submit" className="b-cta" disabled={busy} data-testid="book-submit">{busy ? "Please wait…" : fee > 0 ? `Confirm & pay ${rupees(fee)}` : "Confirm · get my token"}</button>
          </form>
        )}

        {done && (
          <section aria-label="Your token" style={{ display: "grid", gap: 14 }} data-testid="book-done">
            <GlassPanel dark style={{ padding: 28, textAlign: "center" }}>
              <p style={{ margin: 0, opacity: 0.85 }}>You are booked</p>
              <p className="g-display" style={{ margin: "6px 0", fontSize: 64, fontWeight: 600, lineHeight: 1 }} data-testid="token-number">#{done.number}</p>
              <p style={{ margin: 0 }}>{done.staffName ?? doctor?.name} · {done.dateLabel}</p>
              {done.estimatedTime && <p style={{ margin: "4px 0 0" }}>Around <b>{done.estimatedTime}</b></p>}
            </GlassPanel>
            {done.trackUrl && <a className="g-btn g-btn-primary" style={{ textDecoration: "none" }} href={done.trackUrl} data-testid="track-link">See my place in the queue</a>}
            <a className="g-btn g-btn-accent" style={{ textDecoration: "none" }} target="_blank" rel="noopener noreferrer" data-testid="send-whatsapp"
              href={whatsAppLink(tokenMessage({ clinic: clinic.name, token: done.number, doctor: done.staffName ?? doctor?.name, dateLabel: done.dateLabel, eta: done.estimatedTime, trackUrl: done.trackUrl }), form.phone, clinic.timezone)}>Send to my WhatsApp</a>
            {directions && <a className="g-btn" style={{ textDecoration: "none" }} href={directions} target="_blank" rel="noopener noreferrer">Directions</a>}
            <p className="g-muted" style={{ textAlign: "center", margin: 0, fontSize: 14 }}>Keep the link: it shows who is being seen now and about how long you will wait.</p>
          </section>
        )}
      </div>
    </GlassApp>
  );
}
