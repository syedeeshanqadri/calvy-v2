import Link from "next/link";
import type { ReactNode } from "react";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { GlassApp } from "@/components/glass";

/** The frame of every Free-clinic settings screen: dashboard header, a glass page, a big Back link. Owner-only pages call pageAccess("owner") first. */
export function SettingsFrame({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <DashboardLayout title={title} subtitle={subtitle}>
      <GlassApp className="rounded-3xl p-4 sm:p-6">
        <div style={{ display: "grid", gap: 16, maxWidth: 720 }}>
          <Link href="/dashboard/settings" className="g-btn" style={{ justifySelf: "start", textDecoration: "none" }}>← Settings</Link>
          {children}
        </div>
      </GlassApp>
    </DashboardLayout>
  );
}
