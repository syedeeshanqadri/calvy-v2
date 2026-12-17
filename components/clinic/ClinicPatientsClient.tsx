"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { UserRound } from "lucide-react";
import { FullScreenSheet, GlassApp, GlassPanel } from "@/components/glass";
import { DashboardLayout, HeaderSlot } from "@/components/dashboard/DashboardLayout";
import { ShareButton } from "@/components/clinic/ShareButton";
import { Avatar, RowMenu, SearchBox, StatusBadge, telHref, useDebounced, waHref } from "@/components/clinic/listParts";
import type { ClinicPatientRow, StatusGroup } from "@/lib/clinicLists";

type Visit = { id: string; date: string; time: string; token: number | null; doctor: string | null; service: string; group: StatusGroup; fee: number; forName: string | null; age: number | null; gender: string | null; note: string | null };
type Detail = { patient: { id: string; name: string; phone: string; email: string }; notes: { canRead: boolean }; visits: Visit[] };
const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The Patients tab: a searchable list; a tap opens the patient full screen with contact buttons, every visit and the doctor's notes. */
export function ClinicPatientsClient() {
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [rows, setRows] = useState<ClinicPatientRow[] | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadingId, setLoadingId] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/clinic/patients${dq.trim() ? `?q=${encodeURIComponent(dq.trim())}` : ""}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(String(d.error ?? "Could not load patients.")); setRows([]); return; }
      setError(""); setRows(d.patients);
    } catch { setError("No connection. Please try again."); }
  }, [dq]);
  useEffect(() => { setRows(null); void load(); }, [load]);

  async function openPatient(id: string) {
    setLoadingId(id); setError("");
    const r = await fetch(`/api/clinic/patients/${id}`, { cache: "no-store" });
    setLoadingId("");
    if (!r.ok) { setError("Could not open this patient."); return; }
    setDetail(await r.json());
  }

  return (
    <DashboardLayout title="Patients" subtitle="Everyone who has booked with you">
    <GlassApp>
      <div className="l-stack" data-testid="clinic-patients">
        <HeaderSlot><span className="ph-stat"><b>{rows ? rows.length : "–"}</b> {dq.trim() ? "matching" : "patients"}</span></HeaderSlot>
        <div className="l-toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search name, phone or email" /></div>
        {error && <p role="alert" className="g-error">{error}</p>}
        <div className="l-table">
          {rows === null ? <p className="g-muted" style={{ margin: 0, padding: 24 }}>Loading…</p> : rows.length === 0 ? (
            <div className="l-empty">
              <UserRound size={28} strokeWidth={1.5} aria-hidden="true" />
              <h3>{dq.trim() ? "No patient matches that" : "No patients yet"}</h3>
              <p>{dq.trim() ? "Check the spelling or search by phone." : "Patients appear here after their first booking."}</p>
              {!dq.trim() && <ShareButton variant="inline" />}
            </div>
          ) : (
            <>
              <div className="l-head l-colP" aria-hidden="true"><span>Patient</span><span>Phone</span><span>Email</span><span>Visits</span></div>
              <ul className="l-body">
                {rows.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="l-main l-row l-colP" onClick={() => void openPatient(p.id)} disabled={loadingId === p.id} data-testid="patient-row">
                      <span style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}><Avatar name={p.name} size={32} /><span className="l-primary">{p.name}</span></span>
                      <span className="l-secondary">{p.phone || "–"}</span>
                      <span className="l-secondary l-hide">{p.email || "–"}</span>
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>{p.visits} {p.visits === 1 ? "visit" : "visits"}</span>
                    </button>
                    <RowMenu label={`Actions for ${p.name}`} onOpen={() => void openPatient(p.id)} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      <FullScreenSheet open={!!detail} title={detail?.patient.name ?? ""} onClose={() => setDetail(null)}>
        {detail && (
          <div style={{ display: "grid", gap: 14, maxWidth: 960, margin: "0 auto" }} data-testid="patient-detail">
            <GlassPanel style={{ padding: 20, display: "flex", gap: 16, alignItems: "center" }}>
              <Avatar name={detail.patient.name} size={64} />
              <div style={{ minWidth: 0 }}>
                <h3 className="g-display" style={{ margin: 0, fontSize: 22 }}>{detail.patient.name}</h3>
                <p className="g-muted" style={{ margin: "2px 0 0", overflowWrap: "anywhere" }}>{[detail.patient.phone, detail.patient.email].filter(Boolean).join(" · ") || "No contact details"}</p>
              </div>
            </GlassPanel>
            <div style={{ display: "grid", gap: 10 }}>
              {detail.patient.phone && <a className="g-btn g-btn-primary" style={{ textDecoration: "none" }} href={telHref(detail.patient.phone)}>Call</a>}
              {detail.patient.phone && <a className="g-btn g-btn-accent" style={{ textDecoration: "none" }} href={waHref(detail.patient.phone)} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
            </div>
            <h3 className="g-display" style={{ margin: "6px 0 0", fontSize: 18 }}>Visits ({detail.visits.length})</h3>
            {detail.visits.length === 0 && <p className="g-muted">No visits you can see.</p>}
            {detail.visits.map((v) => (
              <GlassPanel key={v.id} style={{ padding: 16, display: "grid", gap: 8 }} data-testid="visit-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                  <b style={{ fontSize: 17 }}>{dayText(v.date)} · {v.time}</b><StatusBadge group={v.group} />
                </div>
                <span className="g-muted">{[v.doctor, v.token != null ? `Token #${v.token}` : null, v.forName ? `for ${v.forName}` : null].filter(Boolean).join(" · ")}</span>
                {detail.notes.canRead && v.note && <p style={{ margin: 0, whiteSpace: "pre-wrap", background: "rgba(255,255,255,.6)", borderRadius: 12, padding: 12 }} data-testid="visit-note"><b>Doctor note: </b>{v.note}</p>}
              </GlassPanel>
            ))}
            <Link className="g-btn" style={{ textDecoration: "none" }} href={`/dashboard/clients/${detail.patient.id}`}>Open the full record</Link>
          </div>
        )}
      </FullScreenSheet>
    </GlassApp>
    </DashboardLayout>
  );
}
