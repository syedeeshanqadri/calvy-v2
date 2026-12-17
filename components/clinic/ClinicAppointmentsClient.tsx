"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarX } from "lucide-react";
import { FullScreenSheet, GlassApp, GlassPanel } from "@/components/glass";
import { DashboardLayout, HeaderSlot } from "@/components/dashboard/DashboardLayout";
import { ShareButton } from "@/components/clinic/ShareButton";
import { NotesBox } from "@/components/clinic/NotesBox";
import { Avatar, RowMenu, SearchBox, SelectFilter, Segmented, StatusBadge, telHref, useDebounced, waHref } from "@/components/clinic/listParts";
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
    <DashboardLayout title="Appointments" subtitle="Everyone booked, in one list">
    <GlassApp>
      <div className="l-stack" data-testid="clinic-appointments">
        <HeaderSlot><span className="ph-stat" data-testid="appt-summary"><b>{rows ? rows.length : "–"}</b> {RANGE_LABEL[range].toLowerCase()}</span></HeaderSlot>
        <div className="l-toolbar">
          <SearchBox value={q} onChange={setQ} placeholder="Search name, phone or token number" />
          <Segmented label="When" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
          {doctors.length > 1 && <SelectFilter label="Doctor" value={doctor} onChange={setDoctor} options={[{ value: "", label: "All doctors" }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]} />}
          <SelectFilter label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "Any status" }, ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} />
        </div>
        {error && <p role="alert" className="g-error">{error}</p>}
        <div className="l-table">
          {rows === null ? <p className="g-muted" style={{ margin: 0, padding: 24 }}>Loading…</p> : rows.length === 0 ? (
            <div className="l-empty">
              <CalendarX size={28} strokeWidth={1.5} aria-hidden="true" />
              <h3>No appointments here</h3>
              <p>Try another day, or share your booking link so patients can book.</p>
              <ShareButton variant="inline" />
            </div>
          ) : (
            <>
              <div className="l-head l-colA" aria-hidden="true"><span>Token</span><span>Patient</span><span>Doctor</span><span>When</span><span>Age / sex</span><span>Status</span></div>
              <ul className="l-body">
                {rows.map((a) => (
                  <li key={a.id}>
                    <button type="button" className="l-main l-row l-colA" onClick={() => setOpen(a)} data-testid="appt-row">
                      <span><span className="l-badge">{a.token ?? "–"}</span></span>
                      <span><span className="l-primary" style={{ display: "block" }}>{a.patient}</span><span className="l-secondary l-cell-sm">{[a.doctor, `${dayText(a.date)} ${a.time}`].filter(Boolean).join(" · ")}</span></span>
                      <span className="l-secondary l-hide">{a.doctor}</span>
                      <span className="l-hide">{dayText(a.date)} {a.time}</span>
                      <span className="l-secondary l-hide">{[a.age != null ? `${a.age} yrs` : null, a.gender].filter(Boolean).join(" · ") || "–"}</span>
                      <span><StatusBadge group={a.group} /></span>
                    </button>
                    <RowMenu label={`Actions for ${a.patient}`} onOpen={() => setOpen(a)} />
                  </li>
                ))}
              </ul>
              <p className="g-muted" style={{ margin: 0, padding: "10px 16px", fontSize: 13, borderTop: "1px solid #E6EAF0" }} data-testid="appt-count">{rows.length} {rows.length === 1 ? "appointment" : "appointments"}{capped ? " (showing the first 300)" : ""}</p>
            </>
          )}
        </div>
      </div>

      <FullScreenSheet open={!!open} title={open ? `Token ${open.token ?? ""} · ${open.patient}` : ""} onClose={() => setOpen(null)}>
        {open && (
          <div style={{ display: "grid", gap: 14, maxWidth: 960, margin: "0 auto" }} data-testid="appt-detail">
            <GlassPanel style={{ padding: 20, display: "flex", gap: 16, alignItems: "center" }}>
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
    </DashboardLayout>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><span className="g-muted">{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>;
}
