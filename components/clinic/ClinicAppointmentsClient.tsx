"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { FullScreenSheet, GlassApp, GlassPanel } from "@/components/glass";
import { NotesBox } from "@/components/clinic/NotesBox";
import { Avatar, Chips, SearchBox, StatusBadge, telHref, useDebounced, waHref } from "@/components/clinic/listParts";
import { RANGES, RANGE_LABEL, STATUS_LABEL, type ClinicAppointmentRow, type Range, type StatusGroup } from "@/lib/clinicLists";

const STATUSES: StatusGroup[] = ["waiting", "upcoming", "seen", "missed", "cancelled"];
const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The Appointments tab: big readable visit cards with filters and search; a tap opens the visit full screen. */
export function ClinicAppointmentsClient({ doctors }: { doctors: { id: string; name: string }[] }) {
  const [range, setRange] = useState<Range>("today");
  const [doctor, setDoctor] = useState("");
  const [status, setStatus] = useState<"" | StatusGroup>("");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [rows, setRows] = useState<ClinicAppointmentRow[] | null>(null);
  const [capped, setCapped] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<ClinicAppointmentRow | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ range }); if (doctor) p.set("doctor", doctor); if (status) p.set("status", status); if (dq.trim()) p.set("q", dq.trim());
    try {
      const r = await fetch(`/api/clinic/appointments?${p}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(String(d.error ?? "Could not load appointments.")); setRows([]); return; }
      setError(""); setRows(d.appointments); setCapped(!!d.capped);
    } catch { setError("No connection. Trying again soon."); }
  }, [range, doctor, status, dq]);
  useEffect(() => { setRows(null); void load(); }, [load]);
  useEffect(() => { const t = setInterval(() => void load(), 20_000); return () => clearInterval(t); }, [load]);

  return (
    <GlassApp className="rounded-3xl p-4 sm:p-6">
      <div style={{ display: "grid", gap: 14 }} data-testid="clinic-appointments">
        <section className="g-panel g-panel-lg l-head">
          <div style={{ flex: "1 1 240px", minWidth: 0 }}>
            <div className="g-muted" style={{ fontSize: 14, fontWeight: 500 }}>Everyone booked, in one list</div>
            <h1 className="g-display" style={{ margin: "2px 0 0", fontSize: 34, letterSpacing: "-0.02em" }}>Appointments</h1>
          </div>
          <div className="l-dark" data-testid="appt-summary"><span className="l-cap">{RANGE_LABEL[range].toUpperCase()}</span><span className="g-display l-big">{rows ? rows.length : "–"}</span></div>
        </section>
        <div className="g-bar">
        <SearchBox value={q} onChange={setQ} placeholder="Search name, phone or token number" />
        <Chips label="When" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
        {doctors.length > 1 && <Chips label="Doctor" value={doctor} onChange={setDoctor} options={[{ value: "", label: "All doctors" }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]} />}
        <Chips label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "Any status" }, ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} />
        </div>
        {error && <p role="alert" className="g-error">{error}</p>}
        {rows === null ? <p className="g-muted">Loading…</p> : rows.length === 0 ? (
          <GlassPanel style={{ padding: 24, textAlign: "center" }}><p style={{ margin: 0, fontSize: 18 }}>No appointments here.</p><p className="g-muted" style={{ margin: "4px 0 0" }}>Try another day or clear the search.</p></GlassPanel>
        ) : (
          <>
            <p className="g-muted" style={{ margin: 0 }} data-testid="appt-count">{rows.length} {rows.length === 1 ? "appointment" : "appointments"}{capped ? " (showing the first 300)" : ""}</p>
            <div className="g-thead g-arow" aria-hidden="true"><span>Token</span><span>Patient</span><span>Doctor</span><span>When</span><span>Age / sex</span><span>Status</span></div>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {rows.map((a) => (
                <li key={a.id}>
                  <button type="button" className="g-panel g-row g-arow" style={{ border: "none", width: "100%", textAlign: "left", cursor: "pointer" }} onClick={() => setOpen(a)} data-testid="appt-row">
                    <span style={{ minWidth: 52, textAlign: "center" }}><b className="g-display" style={{ fontSize: 26, display: "block", lineHeight: 1 }}>{a.token ?? "–"}</b><span className="g-muted" style={{ fontSize: 11 }}>token</span></span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b style={{ display: "block", fontSize: 18, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.patient}</b>
                      <span className="g-muted g-sub" style={{ fontSize: 14 }}>{[a.doctor, `${dayText(a.date)} ${a.time}`, a.age != null ? `${a.age} yrs` : null, a.gender].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="g-col g-muted">{a.doctor}</span>
                    <span className="g-col">{dayText(a.date)} {a.time}</span>
                    <span className="g-col g-muted">{[a.age != null ? `${a.age} yrs` : null, a.gender].filter(Boolean).join(" · ") || "–"}</span>
                    <StatusBadge group={a.group} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <FullScreenSheet open={!!open} title={open ? `Token ${open.token ?? ""} · ${open.patient}` : ""} onClose={() => setOpen(null)}>
        {open && (
          <div style={{ display: "grid", gap: 14, maxWidth: 960, margin: "0 auto" }} data-testid="appt-detail">
            <GlassPanel large style={{ padding: 20, display: "flex", gap: 16, alignItems: "center" }}>
              <Avatar name={open.patient} size={64} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <h3 className="g-display" style={{ margin: 0, fontSize: 22 }}>{open.patient}</h3>
                <p className="g-muted" style={{ margin: "2px 0 0" }}>{[open.age != null ? `${open.age} yrs` : null, open.gender].filter(Boolean).join(" · ") || "Age and sex not given"}</p>
              </div>
              <StatusBadge group={open.group} />
            </GlassPanel>
            <GlassPanel style={{ padding: 20, display: "grid", gap: 10 }}>
              <Line k="Doctor" v={open.doctor ?? "-"} /><Line k="Day" v={`${dayText(open.date)} · ${open.time}`} /><Line k="Token" v={open.token != null ? `#${open.token}` : "-"} />
              <Line k="Service" v={open.service + (open.followUp ? " (follow-up)" : "") + (open.online ? " · online" : "")} />
              <Line k="Doctor's fee" v={open.followUp ? "Free follow-up" : `₹${open.fee} at the clinic`} /><Line k="Confirmation fee" v={open.paid ? "Paid" : "Not paid"} />
              <Line k="Phone" v={open.phone || "-"} />
            </GlassPanel>
            <div style={{ display: "grid", gap: 10 }}>
              {open.phone && <a className="g-btn g-btn-primary" style={{ textDecoration: "none" }} href={telHref(open.phone)}>Call {open.patient.split(" ")[0]}</a>}
              {open.phone && <a className="g-btn g-btn-accent" style={{ textDecoration: "none" }} href={waHref(open.phone)} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
              <Link className="g-btn" style={{ textDecoration: "none" }} href={`/dashboard/clients/${open.clientId}`}>Open patient history</Link>
              <Link className="g-btn" style={{ textDecoration: "none" }} href="/dashboard/queue">Open the queue</Link>
            </div>
            <NotesBox appointmentId={open.id} />
          </div>
        )}
      </FullScreenSheet>
    </GlassApp>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><span className="g-muted">{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>;
}
