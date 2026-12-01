import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { wizardOwner } from "@/lib/onboardingAuth";
import { prisma } from "@/lib/prisma";
import { normalizePlanId } from "@/lib/plans";
import { planName } from "@/lib/planCopy";
import { markLeadPaid } from "@/lib/leads";
import LiveScreen from "./LiveScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "You're live · Calvy", robots: { index: false } };

/** "You're live": the last screen of onboarding for everyone (Free, paid, or Free after a payment that did not go through). */
export default async function OnboardingLivePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");
  const owner = await wizardOwner();
  if (!owner) redirect("/dashboard");
  const b = await prisma.business.findUnique({ where: { id: owner.business.id }, select: { name: true, slug: true, plan: true, onboardingCompletedAt: true } });
  if (!b?.onboardingCompletedAt) redirect("/onboarding");
  // The plan state is read here, never taken from the URL: a paid plan that is active is "Pro active", and the lead's outcome follows it.
  const plan = normalizePlanId(b.plan);
  const paid = plan === "professional" || plan === "business";
  if (paid) await markLeadPaid(prisma, owner.user.id, plan).catch(() => undefined);
  // "Secure your account" is offered only while neither a password nor Google is set (and the email is verified, which is what makes the inline password safe).
  const u = await prisma.user.findUnique({ where: { id: owner.user.id }, select: { password: true, googleId: true, emailVerified: true } });
  const secure = !!u?.emailVerified && !u.password && !u.googleId;
  return <LiveScreen name={b.name} slug={b.slug} paidPlanName={paid ? planName(plan) : null} secure={secure} />;
}
