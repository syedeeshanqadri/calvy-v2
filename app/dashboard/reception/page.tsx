import { redirect } from "next/navigation";
import Link from "next/link";
import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { ReceptionClient } from "./ReceptionClient";

export const dynamic = "force-dynamic";

// Reception home: every doctor's cabin and next three on one screen. Same permission as the queue.
export default async function ReceptionPage() {
  const session = await pageAccess("queue.control");
  const [business, services] = await Promise.all([
    prisma.business.findUnique({ where: { id: session.user.businessId }, select: { bookingMode: true, timezone: true, packId: true, name: true, logoUrl: true } }),
    prisma.service.findMany({ where: { businessId: session.user.businessId, isActive: true }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!business) redirect("/login");
  if (business.bookingMode !== "TOKEN") {
    return (
      <DashboardLayout title="Reception" subtitle="Doctors and their queues">
        <div className="max-w-md bg-white rounded-2xl border border-[#e8e6e0] p-6 space-y-3">
          <p className="font-semibold">Reception is for clinics that book by token.</p>
          <Link href="/dashboard/settings" className="bg-[#0f0f1a] text-white text-sm font-semibold px-4 min-h-11 inline-flex items-center rounded-xl">Open settings</Link>
        </div>
      </DashboardLayout>
    );
  }
  const today = utcToZoned(new Date(), safeTimeZone(business.timezone)).date;
  return (
    <DashboardLayout title="Reception" subtitle="Every doctor's queue at a glance">
      <ReceptionClient today={today} services={services} clinicName={business.name} viewerName={session.user.name ?? ""} viewerPhoto={business.logoUrl ?? null} />
    </DashboardLayout>
  );
}
