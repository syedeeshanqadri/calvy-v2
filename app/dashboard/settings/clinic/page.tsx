import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { SettingsFrame } from "@/components/clinic/SettingsFrame";
import { ClinicForm } from "./ClinicForm";

export const dynamic = "force-dynamic";

export default async function ClinicSettingsPage() {
  const s = await pageAccess("owner");
  const b = await prisma.business.findUniqueOrThrow({ where: { id: s.user.businessId }, select: { name: true, address: true, phone: true, mapsUrl: true, logoUrl: true } });
  return (
    <SettingsFrame title="Clinic" subtitle="What patients see">
      <ClinicForm initial={{ name: b.name, address: b.address ?? "", phone: b.phone ?? "", mapsUrl: b.mapsUrl ?? "", logoUrl: b.logoUrl ?? "" }} />
    </SettingsFrame>
  );
}
