import { pageAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { SettingsFrame } from "@/components/clinic/SettingsFrame";
import { QueueControlForm } from "./QueueControlForm";

export const dynamic = "force-dynamic";

export default async function QueueControlPage() {
  const s = await pageAccess("owner");
  const b = await prisma.business.findUniqueOrThrow({ where: { id: s.user.businessId }, select: { queueControl: true, doctorNotesForReception: true } });
  return (
    <SettingsFrame title="Queue control" subtitle="Who runs the queue">
      <QueueControlForm initial={{ queueControl: b.queueControl, doctorNotesForReception: b.doctorNotesForReception }} />
    </SettingsFrame>
  );
}
