import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { OriginalSettings } from "./originalSettings";
import { ClinicSettingsHome } from "./ClinicSettingsHome";
import { OwnerOnlyNote } from "./OwnerOnlyNote";
import { resolveAccess } from "@/lib/access";
import { isFreeClinicShell } from "@/lib/clinicShell";

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.businessId) redirect("/login");

  // The Free clinic's Settings: one list of every setting (owner only; the others see a short note).
  const core = await prisma.business.findUnique({ where: { id: session.user.businessId }, select: { name: true, packId: true, currency: true, bookingMode: true, plan: true } });
  if (core && isFreeClinicShell(core)) {
    const access = await resolveAccess(session);
    return access?.isOwner ? <ClinicSettingsHome clinicName={core.name} /> : <OwnerOnlyNote />;
  }
  return <OriginalSettings session={session as never} />;
}
