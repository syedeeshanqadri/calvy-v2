import { requireAdminPage } from "@/lib/admin/auth";
import { prisma } from "@/lib/prisma";
import { CrmBoard } from "./CrmBoard";

export const dynamic = "force-dynamic";
export const metadata = { title: "CRM · Calvy", robots: { index: false } };

export default async function CrmPage() {
  await requireAdminPage();

  const leads = await prisma.lead.findMany({ orderBy: { createdAt: "desc" } });
  // Sign-ups that took the bot-check fallback (Turnstile blocked in their browser): how many, and how many are still waiting to verify their email.
  const [fallbackTotal, fallbackWaiting] = await Promise.all([
    prisma.user.count({ where: { botCheck: "fallback" } }),
    prisma.user.count({ where: { botCheck: "fallback", emailVerified: null } }),
  ]);

  return (
    <>
      <div data-testid="fallback-signups" className="mx-auto max-w-7xl px-4 pt-4 text-sm text-[#6b6b80]">
        Fallback sign-ups (Turnstile blocked in the browser): <strong className="text-[#0f0f1a]">{fallbackTotal}</strong>, still waiting to verify their email: <strong className="text-[#0f0f1a]">{fallbackWaiting}</strong>
      </div>
      <CrmBoard initialLeads={leads.map(l => ({ ...l, createdAt: l.createdAt.toISOString(), updatedAt: undefined, lastActivityAt: l.lastActivityAt?.toISOString() ?? null, lastReminderAt: l.lastReminderAt?.toISOString() ?? null, unsubscribedAt: l.unsubscribedAt?.toISOString() ?? null, convertedAt: l.convertedAt?.toISOString() ?? null }))} />
    </>
  );
}
