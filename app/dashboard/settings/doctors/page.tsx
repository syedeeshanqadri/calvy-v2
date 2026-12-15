import { pageAccess } from "@/lib/access";
import { loadDoctors } from "@/lib/clinicDoctors";
import { SettingsFrame } from "@/components/clinic/SettingsFrame";
import { DoctorsClient } from "./DoctorsClient";

export const dynamic = "force-dynamic";

export default async function DoctorsPage() {
  const s = await pageAccess("owner");
  return (
    <SettingsFrame title="Doctors" subtitle="Fee, sessions and tokens">
      <DoctorsClient initial={await loadDoctors(s.user.businessId)} />
    </SettingsFrame>
  );
}
