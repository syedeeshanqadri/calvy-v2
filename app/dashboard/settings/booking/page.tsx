import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { SettingsFrame } from "@/components/clinic/SettingsFrame";
import { BookingRulesForm } from "./BookingRulesForm";

export const dynamic = "force-dynamic";

export default async function BookingRulesPage() {
  const s = await pageAccess("owner");
  const [b, closes] = await Promise.all([
    prisma.business.findUniqueOrThrow({ where: { id: s.user.businessId }, select: { maxAdvanceDays: true } }),
    prisma.tokenSession.findFirst({ where: { businessId: s.user.businessId, isActive: true }, select: { bookingClosesMin: true } }),
  ]);
  return (
    <SettingsFrame title="Booking rules" subtitle="When patients can book">
      <BookingRulesForm initial={{ maxAdvanceDays: b.maxAdvanceDays, bookingClosesMin: closes?.bookingClosesMin ?? null }} />
    </SettingsFrame>
  );
}
