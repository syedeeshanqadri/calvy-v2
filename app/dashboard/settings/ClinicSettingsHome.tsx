import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { SETTINGS_SECTIONS as SECTIONS } from "@/components/clinic/settingsSections";
import { GlassApp, GlassPanel } from "@/components/glass";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";

/** The Free clinic's Settings home: a plain list, one row per section. Owner only. */
export function ClinicSettingsHome({ clinicName }: { clinicName: string }) {
  return (
    <DashboardLayout title="Settings" subtitle={clinicName}>
    <GlassApp>
      <div className="l-stack" data-testid="clinic-settings-home">
        <GlassPanel className="s-list">
          {SECTIONS.map((s) => (
            <Link key={s.href} href={s.href} data-testid={`settings-${s.href.split("/").pop()}`}>
              <span style={{ flex: 1, minWidth: 0 }}><b>{s.title}</b><span>{s.hint}</span></span>
              <ChevronRight size={16} aria-hidden="true" color="#5B6B80" />
            </Link>
          ))}
        </GlassPanel>
      </div>
    </GlassApp>
    </DashboardLayout>
  );
}
