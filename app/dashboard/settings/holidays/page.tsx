import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { SettingsFrame } from "@/components/clinic/SettingsFrame";
import { HolidaysClient } from "./HolidaysClient";

export const dynamic = "force-dynamic";

export default async function HolidaysPage() {
  const s = await pageAccess("owner");
  const [staff, biz] = await Promise.all([
    prisma.staff.findMany({ where: { businessId: s.user.businessId, isActive: true }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
    prisma.business.findUniqueOrThrow({ where: { id: s.user.businessId }, select: { timezone: true } }),
  ]);
  return (
    <SettingsFrame title="Holidays and leave" subtitle="Patients cannot book these days">
      <HolidaysClient doctors={staff} today={utcToZoned(new Date(), safeTimeZone(biz.timezone)).date} />
    </SettingsFrame>
  );
}
