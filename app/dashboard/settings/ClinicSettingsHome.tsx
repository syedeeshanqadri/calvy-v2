import Link from "next/link";
import { ClinicIllustration, GlassApp, GlassPanel } from "@/components/glass";

const SECTIONS = [
  { href: "/dashboard/settings/clinic", title: "Clinic", hint: "Name, address, phone, map link and logo" },
  { href: "/dashboard/settings/doctors", title: "Doctors", hint: "Photo, specialty, fee, weekly sessions, tokens" },
  { href: "/dashboard/settings/booking", title: "Booking rules", hint: "How far ahead, and when booking closes" },
  { href: "/dashboard/settings/holidays", title: "Holidays and leave", hint: "A doctor's leave or the whole clinic closed" },
  { href: "/dashboard/settings/team", title: "Team", hint: "Doctor and reception logins" },
  { href: "/dashboard/settings/queue-control", title: "Queue control", hint: "Who runs the queue, and doctor notes for reception" },
  { href: "/dashboard/billing", title: "Plan and billing", hint: "Your plan, invoices and Premium" },
] as const;

/** The Free clinic's Settings tab: big tiles, each opening one full screen. Owner only. */
export function ClinicSettingsHome({ clinicName }: { clinicName: string }) {
  return (
    <GlassApp className="rounded-3xl p-4 sm:p-6">
      <div style={{ display: "grid", gap: 16, maxWidth: 720 }} data-testid="clinic-settings-home">
        <GlassPanel large style={{ padding: 20, display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="g-display" style={{ margin: 0, fontSize: 24 }}>Settings</h1>
            <p className="g-muted" style={{ margin: "4px 0 0" }}>{clinicName}</p>
          </div>
          <ClinicIllustration name="clinic" size={96} />
        </GlassPanel>
        {SECTIONS.map((s) => (
          <Link key={s.href} href={s.href} className="g-panel g-row" data-testid={`settings-${s.href.split("/").pop()}`}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: "block", fontSize: 18 }}>{s.title}</b>
              <span className="g-muted" style={{ fontSize: 14 }}>{s.hint}</span>
            </span>
            <span aria-hidden="true" style={{ fontSize: 22 }}>›</span>
          </Link>
        ))}
      </div>
    </GlassApp>
  );
}
