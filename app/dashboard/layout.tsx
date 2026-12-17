import type { Metadata } from "next";
import { getSession, getBusinessCore } from "@/lib/requestCache";
import { appManifestMetadata } from "@/lib/appMetadata";
import { redirect } from "next/navigation";
import { hasSuspendedMembership, resolveAccess } from "@/lib/access";
import { ViewAsBanner } from "@/components/admin/ViewAsBanner";
import { ClinicChrome } from "@/components/dashboard/ClinicChrome";
import { ShellProvider } from "@/components/providers/ShellProvider";
import { isFreeClinicShell } from "@/lib/clinicShell";
import { AccessProvider } from "@/components/providers/AccessProvider";
import { prisma } from "@/lib/prisma";
import { getFlags } from "@/lib/flags";
import { FlagsProvider } from "@/components/providers/FlagsProvider";
import { CurrencyProvider } from "@/components/providers/CurrencyProvider";
import { BillingProvider } from "@/components/providers/BillingProvider";
import { billingNav } from "@/lib/billingAccess";
import { TermsProvider } from "@/components/providers/TermsProvider";
import { VerifyCodeStep } from "@/components/auth/VerifyCodeStep";
import Link from "next/link";
import { publicSiteStatusFor } from "@/lib/publicSiteDb";
import { UNPUBLISHED_LINE, unverifiedBannerLine } from "@/lib/publicSite";
import { SecureAccountCard } from "@/components/auth/SecureAccount";
import { NeedsJavaScript } from "@/components/NeedsJavaScript";

const SECURE_CARD_DAYS = 7;
const withinSecureWindow = (completedAt: Date) => Date.now() - completedAt.getTime() < SECURE_CARD_DAYS * 86_400_000;
export const metadata: Metadata = { ...appManifestMetadata };

export default async function DashboardRootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  let currency = "USD";
  let packId: string | undefined;
  let termsOverride: unknown;
  let bookingMode: string | undefined;
  let onboardingPending = false;
  let suspended = false;
  let completedAt: Date | null = null;
  let bizLoaded = false;
  let plan: string | null = null;
  let brand: { name: string; logoUrl: string | null; role: string } | null = null;

  const access = await resolveAccess(session);
  if (session?.user?.businessId || (access && !access.isOwner)) {
    try {
      const biz = await getBusinessCore((access?.businessId ?? session?.user?.businessId) as string);
      currency = biz?.currency ?? "USD";
      packId = biz?.packId;
      termsOverride = biz?.termsOverride;
      bookingMode = biz?.bookingMode;
      onboardingPending = !!biz && !biz.onboardingCompletedAt && !(access && !access.isOwner) && !session?.user?.viewAs;
      suspended = !!biz?.suspendedAt;
      completedAt = biz?.onboardingCompletedAt ?? null;
      bizLoaded = !!biz;
      plan = biz?.plan ?? null;
      brand = biz ? { name: biz.name, logoUrl: biz.logoUrl ?? null, role: access?.roleName ?? "Owner" } : null;
    } catch {
      // DB cold-start — fall back to USD, page will still render
    }
  } else if (session?.user?.id) {
    // No businessId in the token. This is either a fresh OAuth user who hasn't
    // finished onboarding, or a just-onboarded user whose token hasn't refreshed
    // yet — so check the DB authoritatively to avoid a redirect loop.
    const biz = await prisma.business.findUnique({
      where: { ownerId: session.user.id },
      select: { currency: true, packId: true, termsOverride: true, bookingMode: true, onboardingCompletedAt: true, suspendedAt: true, plan: true },
    });
    if (!biz) {
      // A Calvy admin whose view-as ended has no business of their own: back to the admin area, never into the sign-up wizard.
      const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { isSuperAdmin: true } });
      if (me?.isSuperAdmin) redirect("/admin");
      // A staff member of a business that was deleted (owner not verified in time): a clear screen, never the sign-up wizard.
      if (await hasSuspendedMembership(session.user.id)) redirect("/business-deleted");
    }
    if (!biz || !biz.onboardingCompletedAt) redirect("/onboarding");
    currency = biz.currency ?? "USD";
    packId = biz.packId;
    termsOverride = biz.termsOverride;
    bookingMode = biz.bookingMode;
    suspended = !!biz.suspendedAt;
    completedAt = biz.onboardingCompletedAt;
    plan = biz.plan;
  }

  // redirect() throws, so it stays outside the try/catch above. Team members never see the wizard.
  if (onboardingPending) redirect("/onboarding");

  const viewAs = session?.user?.viewAs;

  // "Secure your account" card: for 7 days after onboarding, while the email is verified and neither a password nor Google is set. Optional and dismissible.
  let secureCard = false;
  if (!viewAs && completedAt && withinSecureWindow(completedAt) && session?.user?.id && session.user.kind !== "customer" && session.user.emailVerified !== false) {
    const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { password: true, googleId: true, emailVerified: true } }).catch(() => null);
    secureCard = !!me?.emailVerified && !me.password && !me.googleId;
  }

  // "Verify your email to publish your site": shown to the owner exactly when the public site is unverified (lib/publicSite.ts, the same rule the
  // site itself uses), with the deletion countdown. The token's verified flag only saves a lookup for owners known to be verified.
  let verifyBanner: { email: string; line: string } | null = null;
  const ownBusinessId = access?.businessId ?? session?.user?.businessId;
  // "Your site goes public when you finish setup": the same rule again. Owners with setup pending are sent to the wizard above, so this is what
  // team members and a Calvy admin viewing as the business see; only the owner gets the [Finish setup] button.
  let unpublished = false;
  const maybeUnverifiedOwner = !viewAs && session?.user?.kind !== "customer" && session?.user?.emailVerified !== true && (access?.isOwner ?? true);
  if (ownBusinessId && (maybeUnverifiedOwner || (bizLoaded && !completedAt))) {
    const site = await publicSiteStatusFor(ownBusinessId).catch(() => null);
    if (maybeUnverifiedOwner && site?.state === "unverified") verifyBanner = { email: site.ownerEmail, line: unverifiedBannerLine(site.verifyBy) };
    unpublished = site?.state === "unpublished";
  }
  const isOwnerHere = !viewAs && (access?.isOwner ?? true);
  const freeClinic = bizLoaded && isFreeClinicShell({ packId, currency, bookingMode, plan });
  const billing = billingNav({ plan, isOwner: access?.isOwner ?? true, viewingAs: !!viewAs });

  return (
    <FlagsProvider flags={getFlags()}>
      <AccessProvider value={{ isOwner: access?.isOwner ?? true, permissions: access?.permissions ?? [] }}>
        <BillingProvider value={billing}>
        <CurrencyProvider currency={currency}>
          <TermsProvider packId={packId} termsOverride={termsOverride} bookingMode={bookingMode}>
          <ShellProvider freeClinic={freeClinic} brand={brand}>
            <NeedsJavaScript what="dashboard" />
            {viewAs && <ViewAsBanner mode={viewAs.mode} businessName={viewAs.businessName} expiresAt={viewAs.expiresAt} businessId={session?.user?.businessId ?? ""} />}
            {verifyBanner && <VerifyCodeStep email={verifyBanner.email} line={verifyBanner.line} />}
            {unpublished && (
              <div role="status" data-testid="unpublished-banner" className="bg-sky-50 border-b border-sky-200 text-sky-900 text-sm px-4 py-2 text-center">
                {UNPUBLISHED_LINE}.{" "}
                {isOwnerHere && <Link href="/onboarding" data-testid="finish-setup" className="font-semibold underline underline-offset-2">Finish setup</Link>}
              </div>
            )}
            {secureCard && <SecureAccountCard />}
                        {suspended && !viewAs && (
              <div role="status" className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-4 py-2 text-center">
                Your account is temporarily suspended: new bookings are paused. Existing bookings and reminders carry on. Please contact Calvy support.
              </div>
            )}
            {/* With the red banner on top, the dashboard shell fills what is left of the screen. */}
            <div className={viewAs ? "h-[calc(100dvh-2.5rem)] [&>div]:!h-full" : undefined}>{freeClinic ? <ClinicChrome>{children}</ClinicChrome> : children}</div>
          </ShellProvider>
          </TermsProvider>
        </CurrencyProvider>
        </BillingProvider>
      </AccessProvider>
    </FlagsProvider>
  );
}
