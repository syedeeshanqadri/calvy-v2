import { redirect } from "next/navigation";
import Link from "next/link";
import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { whatsappOffered } from "@/lib/whatsapp/consent";
import { QueueClient } from "./QueueClient";
import { ClinicQueueClient } from "./ClinicQueueClient";

export const dynamic = "force-dynamic";

export default async function QueuePage() {
  const session = await pageAccess("queue.control");

  const [business, services] = await Promise.all([
    prisma.business.findUnique({ where: { id: session.user.businessId }, select: { bookingMode: true, timezone: true, packId: true, name: true, logoUrl: true } }),
    prisma.service.findMany({ where: { businessId: session.user.businessId, isActive: true }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!business) redirect("/login");

  if (business.bookingMode !== "TOKEN") {
    return (
      <DashboardLayout title="Queue" subtitle="Reception queue for token bookings">
        <div className="max-w-md bg-white rounded-2xl border border-[#e8e6e0] p-6 space-y-3">
          <p className="font-semibold">The queue is for businesses that book by token.</p>
          <p className="text-sm text-[#6b6b80]">Switch booking mode to Tokens in Settings to use it.</p>
          <Link href="/dashboard/settings" className="bg-[#0f0f1a] text-white text-sm font-semibold px-4 min-h-11 inline-flex items-center rounded-xl">Open settings</Link>
        </div>
      </DashboardLayout>
    );
  }

  const today = utcToZoned(new Date(), safeTimeZone(business.timezone)).date;
  // Clinics get the glass queue screen; every other token business keeps the original screen.
  if (business.packId === "CLINIC") {
    // The welcome photo: a doctor's own, otherwise the clinic's logo.
    const own = session.access.staffId ? await prisma.staff.findFirst({ where: { id: session.access.staffId, businessId: session.user.businessId }, select: { photoUrl: true } }) : null;
    return (
      <DashboardLayout title="Queue" subtitle="Today's patients">
        <ClinicQueueClient today={today} viewerName={session.user.name ?? ""} viewerPhoto={own?.photoUrl ?? business.logoUrl ?? null} services={services} clinicName={business.name} />
      </DashboardLayout>
    );
  }
  return (
    <DashboardLayout title="Queue" subtitle="Call the next token, handle no-shows, add walk-ins">
      <QueueClient today={today} services={services} whatsappOffered={await whatsappOffered(session.user.businessId)} />
    </DashboardLayout>
  );
}
