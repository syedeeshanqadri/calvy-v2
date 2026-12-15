import { whatsappOffered } from "@/lib/whatsapp/consent";
import { PUBLIC_SITE_SELECT, visitorOutcome } from "@/lib/publicSite";
import { CANONICAL_ROOT_DOMAIN } from "@/lib/site";
import { Unavailable } from "@/components/site/Unavailable";
import { notFound } from "next/navigation";
import { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getPayConfig } from "@/lib/onlinePayment";
import { contactRequirements } from "@/lib/patients";
import { parseSocialLinks, safeReviewLink } from "@/lib/brandLinks";
import { followUpFromQuery } from "@/lib/followUpDb";
import { oauthEnabled } from "@/lib/auth";
import { publicOffers } from "@/lib/offers/service";
import { allowsMultiService } from "@/lib/bookingRules";
import { unlockedServiceIds } from "@/lib/bookingRulesDb";
import { verifiedEmailFor } from "@/lib/verifiedLimits";
import { readDeviceTicket } from "@/lib/verifiedDevice";
import { getBusinessFeatures } from "@/lib/getFeatures";
import { BookingClient } from "@/components/booking/BookingClient";
import { ClinicBookClient } from "@/components/clinic/ClinicBookClient";
import { chargeFor } from "@/lib/onlinePayment";
import { safeTimeZone, utcToZoned } from "@/lib/time";
import { headers } from "next/headers";
import { publicSiteUrl, siteBase, usesTenantSubdomains } from "@/lib/siteBase";
import { showCalvyBadge } from "@/lib/calvyBadge";
import { calvyBadgeUrl } from "@/lib/calvyBadgeUrl";
import { siteFontClasses } from "@/app/[slug]/fonts";

export const dynamic = "force-dynamic";

async function getBusiness(slug: string) {
  return prisma.business.findUnique({
    where: { slug },
    include: {
      owner: PUBLIC_SITE_SELECT.owner, // for visitorOutcome (lib/publicSite.ts)
      services: { where: { isActive: true }, orderBy: { createdAt: "asc" } },
      staff: { where: { isActive: true }, orderBy: { createdAt: "asc" }, include: { services: { select: { serviceId: true } } } },
    },
  });
}

export async function generateMetadata(props: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const params = await props.params;
  const business = await getBusiness(params.slug);
  if (!business) return { title: "Not Found" };
  return {
    ...(business.logoUrl ? { icons: { icon: business.logoUrl } } : {}),
    title: `Book an appointment — ${business.name}`,
    alternates: { canonical: `${publicSiteUrl(business.slug, CANONICAL_ROOT_DOMAIN)}/book` }, // the subdomain is the only public address
    description: `Book your appointment with ${business.name} online. Choose your service, pick a time, and confirm instantly.`,
  };
}

export default async function BookNowPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await props.params;
  const host = (await headers()).get("host");
  const business = await getBusiness(params.slug);
  if (!business) notFound();
  if (visitorOutcome(business) === "unavailable") return <Unavailable name={business.name} />;

  const root = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io";
  const query = await props.searchParams;
  const multiService = allowsMultiService(business);
  // Returning customers only: what a browser that already proved its email (signed link or remembered device) may book.
  let member: { email: string; unlocked: string[] } | null = null;
  if (business.services.some((s) => s.returningOnly)) {
    const email = await verifiedEmailFor(prisma, [typeof query.vt === "string" ? query.vt : null, await readDeviceTicket()]);
    if (email) member = { email, unlocked: await unlockedServiceIds(prisma, business.id, email, business.services) };
  }
  const data = {
    multiService,
    member,
    slug: business.slug,
    name: business.name,
    primaryColor: business.primaryColor,
    showCalvyBadge: await showCalvyBadge(business.id, business.websiteJson),
    calvyHref: calvyBadgeUrl(business.slug),
    logoUrl: business.logoUrl,
    socialLinks: parseSocialLinks(business.socialLinks),
    googleReviewUrl: safeReviewLink(business.googleReviewUrl),
    businessType: business.businessType,
    packId: business.packId,
    bookingMode: business.bookingMode,
    phoneRequired: contactRequirements(business.currency).phone,
    whatsappOffered: await whatsappOffered(business.id),
    payConfig: await getPayConfig(business),
    offers: await publicOffers(prisma, business.id, (await getBusinessFeatures(business.id)).offers, { hideBundles: !multiService }),
    memberGoogleHref: oauthEnabled.google ? `${usesTenantSubdomains(root) ? `https://${root}` : ""}/account/member?business=${encodeURIComponent(business.slug)}` : null,
    termsOverride: business.termsOverride,
    description: business.description ?? "",
    phone: business.phone ?? "",
    address: business.address ?? "",
    website: business.website ?? "",
    currency: business.currency ?? "USD",
    paymentMode: (business as { paymentMode?: string }).paymentMode ?? "prepaid",
    services: business.services.map(s => ({
      id: s.id, name: s.name, description: s.description,
      duration: s.duration, price: s.price, color: s.color,
      capacity: (s as { capacity?: number }).capacity ?? 1,
      mode: s.mode,
      returningOnly: s.returningOnly,
      exclusive: s.exclusive,
    })),
    staff: business.staff.map(s => ({
      id: s.id, name: s.name, role: s.role, color: s.color,
      serviceIds: s.services.map(l => l.serviceId),
    })),
  };

  const homeHref = siteBase(host, business.slug, process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "calvy.io") || "/";
  const simpleHref = `${homeHref === "/" ? "" : homeHref}/book/simple`;
  const simple = (
    <>
      {/* Scripts off: go straight to the simple form (it works with plain forms). Scripts on: a quiet link for anyone whose page does not respond. */}
      <noscript><meta httpEquiv="refresh" content={`0; url=${simpleHref}`} /><p style={{ textAlign: "center", padding: 16 }}><a href={simpleHref}>Continue with the simple booking form</a></p></noscript>
      <p style={{ textAlign: "center", fontSize: 13, padding: "8px 16px" }}><a href={simpleHref} data-testid="simple-booking-link" style={{ color: "#6b6b80" }}>Having trouble? Use the simple booking form</a></p>
    </>
  );
  // A clinic that books by token gets the patient flow in the glass design (doctor, day and session, details, the Rs 10, the token).
  if (business.packId === "CLINIC" && business.bookingMode === "TOKEN") {
    const withSessions = new Set((await prisma.tokenSession.findMany({ where: { businessId: business.id, isActive: true, staffId: { not: null } }, select: { staffId: true } })).map((x) => x.staffId));
    const doctors = business.staff
      .filter((s) => withSessions.has(s.id))
      .map((s) => ({ s, svc: business.services.find((v) => s.services.some((l) => l.serviceId === v.id)) }))
      .filter((x): x is { s: (typeof business.staff)[number]; svc: (typeof business.services)[number] } => !!x.svc)
      .map(({ s, svc }) => ({
        id: s.id, name: s.name, specialty: s.specialisation || s.role, photoUrl: s.photoUrl ?? "", fee: svc.price, serviceId: svc.id,
        chargeMinor: chargeFor(data.payConfig, [{ serviceId: svc.id, price: svc.price }]).chargeMinor,
      }));
    const tz = safeTimeZone(business.timezone);
    return (
      <>
        {simple}
        <ClinicBookClient
          followUp={await followUpFromQuery(query.followUp, business)}
          doctors={doctors}
          clinic={{
            slug: business.slug, name: business.name, logoUrl: business.logoUrl, phone: business.phone ?? "", address: business.address ?? "", mapsUrl: business.mapsUrl,
            maxAdvanceDays: business.maxAdvanceDays, timezone: tz, today: utcToZoned(new Date(), tz).date, emailRequired: true,
          }}
        />
      </>
    );
  }
  return <>{simple}<BookingClient followUp={await followUpFromQuery(query.followUp, business)} business={data} fontClasses={await siteFontClasses(business.packId)} homeHref={homeHref} /></>;
}
