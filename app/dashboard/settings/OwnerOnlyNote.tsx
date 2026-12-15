import Link from "next/link";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { GlassApp, GlassPanel } from "@/components/glass";

/** Settings for a doctor or reception login: nothing to change here, a clear way back. */
export function OwnerOnlyNote() {
  return (
    <DashboardLayout title="Settings" subtitle="Clinic settings">
      <GlassApp className="rounded-3xl p-4 sm:p-6">
        <GlassPanel large style={{ padding: 24, maxWidth: 520, display: "grid", gap: 12 }}>
          <h1 className="g-display" style={{ margin: 0, fontSize: 22 }}>Only the owner changes settings</h1>
          <p className="g-muted" style={{ margin: 0 }}>Ask the clinic owner to change doctors, sessions or holidays.</p>
          <Link href="/dashboard/queue" className="g-btn g-btn-primary" style={{ textDecoration: "none", justifySelf: "start" }}>Back to the queue</Link>
        </GlassPanel>
      </GlassApp>
    </DashboardLayout>
  );
}
