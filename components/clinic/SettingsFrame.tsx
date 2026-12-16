import Link from "next/link";
import type { ReactNode } from "react";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { GlassApp } from "@/components/glass";
import { SettingsNav } from "./SettingsNav";

/** The frame of every Free-clinic settings screen: dashboard header, a glass page, the section list on wide screens, a big Back link on phones. Owner-only pages call pageAccess("owner") first. */
export function SettingsFrame({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <DashboardLayout title={title} subtitle={subtitle}>
      <GlassApp className="rounded-3xl p-4 sm:p-6">
        <div className="g-settings">
          <SettingsNav />
          <div className="g-setmain">
            <Link href="/dashboard/settings" className="g-btn g-setback" style={{ justifySelf: "start", textDecoration: "none" }}>← Settings</Link>
            {children}
          </div>
        </div>
      </GlassApp>
    </DashboardLayout>
  );
}
