import { pageAccess, appointmentWhere, clientWhere } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { ClientDetailClient } from "./ClientDetailClient";
import { roleOf } from "@/lib/queueScope";
import { noteAccess } from "@/lib/visitNotes";
import { notesForVisits } from "@/lib/visitNotesDb";

export const dynamic = 'force-dynamic';

export default async function ClientDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await pageAccess("customers.view");

  const client = await prisma.client.findUnique({
    where: { id: params.id, businessId: session.user.businessId, ...clientWhere(session.access) },
    include: {
      appointments: {
        where: appointmentWhere(session.access),
        include: { service: true, staff: true },
        orderBy: { date: "desc" },
      },
    },
  });

  if (!client || client.businessId !== session.user.businessId) notFound();

  // Doctor notes: the doctor and the owner always; reception only when the owner allows it. The visits above are already inside this person's scope.
  const biz = await prisma.business.findUnique({ where: { id: session.user.businessId }, select: { doctorNotesForReception: true } });
  const canSeeNotes = noteAccess(roleOf(session.access), !!biz?.doctorNotesForReception).read;
  const noteById = canSeeNotes ? await notesForVisits(session.user.businessId, client.appointments.map((a) => a.id)) : {};

  const data = {
    id: client.id,
    name: client.name,
    email: client.email ?? "",
    phone: client.phone ?? "",
    notes: client.notes ?? "",
    totalAppointments: client.totalAppointments,
    totalSpent: client.totalSpent,
    lastVisit: client.lastVisit ? new Date(client.lastVisit).toISOString().split("T")[0] : null,
    createdAt: new Date(client.createdAt).toISOString().split("T")[0],
    visitNotes: client.appointments.filter((a) => noteById[a.id]).map((a) => ({ id: a.id, date: new Date(a.date).toISOString().split("T")[0], staffName: a.staff?.name ?? null, body: noteById[a.id] })),
    appointments: client.appointments.map(a => {
      let serviceName = a.service.name;
      if (a.notes?.startsWith("__services__:")) {
        const extra = a.notes.split("\n")[0].replace("__services__:", "").split("|").filter(Boolean);
        serviceName = [a.service.name, ...extra].join(" & ");
      }
      const d = new Date(a.date);
      return {
        id: a.id,
        date: d.toISOString().split("T")[0],
        time: `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`,
        serviceName,
        staffName: a.staff?.name ?? null,
        duration: a.duration,
        price: a.price,
        status: a.status,
        paymentStatus: a.paymentStatus,
        paymentMode: a.paymentMode,
      };
    }),
  };

  return <ClientDetailClient client={data} />;
}
