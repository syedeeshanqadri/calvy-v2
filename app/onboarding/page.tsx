import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { wizardOwner } from "@/lib/onboardingAuth";
import { loadWizardState } from "@/lib/onboardingDb";
import { prisma } from "@/lib/prisma";
import { upsertSignupLead } from "@/lib/leads";
import { isFeatureEnabled } from "@/lib/flags";
import { intlBillingEnabled, indiaPlansReady } from "@/lib/subscriptions/razorpayService";
import OnboardingClient from "./OnboardingClient";
import { NeedsJavaScript } from "@/components/NeedsJavaScript";
import { getSubsClient } from "@/lib/subscriptions/cashfree";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  // Team members (and anyone who is not a business owner) skip the wizard and land in the dashboard.
  const owner = await wizardOwner();
  if (!owner) redirect("/dashboard");

  const state = await loadWizardState(owner.business.id);
  // "Back to plans" from the final checkout step: an owner who finished onboarding but has no paid plan yet may reopen the plan step (nothing else is reopened).
  const reopenPlan = (await searchParams).step === "plan" && state.completed && !["professional", "business"].includes(owner.business.plan ?? "");
  if (state.completed && !reopenPlan) redirect("/dashboard");

  // Every owner who reaches onboarding is a lead (an email sign-up already is; a Google sign-up becomes one here), so an abandoned wizard is followed up.
  await upsertSignupLead(prisma, owner.user, { step: state.step }).catch(() => undefined);

  const u = await prisma.user.findUnique({ where: { id: owner.user.id }, select: { emailVerified: true } });
  return <><NeedsJavaScript what="set-up wizard" /><OnboardingClient initial={state} ownerName={owner.user.name} plans={{ email: owner.user.email, emailVerified: !!u?.emailVerified, paymentsOn: isFeatureEnabled("onlinePayments"), intlOn: intlBillingEnabled(), indiaOn: indiaPlansReady(getSubsClient) }} /></>;
}
