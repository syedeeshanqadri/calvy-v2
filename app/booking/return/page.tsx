import type { Metadata } from "next";
import { headers } from "next/headers";
import { Check, Clock, X } from "lucide-react";
import { loadReturn, ORDER_ID } from "@/lib/bookingReturn";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { logger } from "@/lib/logger";
import { CreateAccountOffer } from "@/components/booking/CreateAccountOffer";
import { AccountOffer, BookAnother, Enhancement, ForRow } from "@/components/booking/ReturnExtras";

// Where the customer lands after paying. Rendered on the SERVER, complete without any JavaScript: a browser that blocks scripts once showed this
// as a blank page. While the payment is still unconfirmed, a plain meta refresh asks again (no polling script).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };

const REFRESH_SECONDS = 3;
const MAX_REFRESHES = 10; // about 30 seconds, then the customer is asked to check their email

type Search = { order_id?: string | string[]; n?: string | string[] };

async function look(orderId: string): Promise<Awaited<ReturnType<typeof loadReturn>> | "unknown-yet"> {
  const limit = await rateLimit(`payment-status:${clientIp(new Request("http://page", { headers: await headers() }))}`, 30, 60_000);
  if (!limit.ok) return "unknown-yet";
  try {
    return await loadReturn(orderId);
  } catch (err) {
    // The customer has just paid: never an error page here, ask again instead.
    logger.error("[pay] return page could not read the order", { err, orderId });
    return "unknown-yet";
  }
}

export default async function BookingReturnPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const orderId = typeof sp.order_id === "string" ? sp.order_id : "";
  const asked = Math.min(MAX_REFRESHES, Math.max(0, Math.floor(Number(sp.n)) || 0));
  const found = ORDER_ID.test(orderId) ? await look(orderId) : null;

  if (found === null) {
    return (
      <Card>
        <Icon tone="red"><X size={28} /></Icon>
        <Title>Booking not found</Title>
        <p className="text-[#6b6b80]">{orderId ? "We couldn't find this booking." : "This link is missing its order number."}</p>
      </Card>
    );
  }

  const here = `/booking/return?order_id=${encodeURIComponent(orderId)}`;
  const b = found === "unknown-yet" ? null : found.booking;
  const view = found === "unknown-yet" ? "pending" : found.view;

  if (view === "pending") {
    const waiting = asked < MAX_REFRESHES;
    return (
      <Card>
        {waiting && <meta httpEquiv="refresh" content={`${REFRESH_SECONDS};url=${here}&n=${asked + 1}`} />}
        <Icon tone="amber"><Clock size={28} /></Icon>
        <Title>{waiting ? "Confirming your payment…" : "Still waiting for the payment"}</Title>
        <p className="text-[#6b6b80]">
          {waiting
            ? "This usually takes a few seconds. This page updates by itself."
            : "If you paid, you will get a confirmation email shortly. If the payment does not go through, any amount taken is refunded automatically."}
        </p>
        <a href={here} className="mt-5 inline-block text-sm underline">Check again</a>
        {b && <BackLink booking={b} />}
      </Card>
    );
  }

  if (view !== "confirmed") {
    return (
      <Card>
        <Icon tone="red"><X size={28} /></Icon>
        <Title>{view === "refunded" ? "Payment refunded" : view === "expired" ? "Booking time ran out" : "Payment didn't go through"}</Title>
        <p className="text-[#6b6b80] mb-6">
          {view === "refunded"
            ? "Your booking time ran out before the payment completed, so the full amount is being refunded to you."
            : view === "expired"
              ? "The slot was held for a short time and has been released. Please book again."
              : "No booking was made. You can try again."}
        </p>
        <a href={`${b!.siteUrl}/book`} className="inline-block bg-[#0f0f1a] text-white font-semibold px-6 py-3 rounded-xl text-sm">Book again</a>
        <BackLink booking={b!} />
      </Card>
    );
  }

  const booking = b!;
  const bookAgain = <a href={`${booking.siteUrl}/book`} className="block rounded-xl border border-[#e8e6e0] px-4 py-3 text-sm font-medium text-center hover:bg-[#f8f7f4]">Book another appointment</a>;
  return (
    <Card>
      <Icon tone="green"><Check size={28} /></Icon>
      <Title>You&apos;re booked!</Title>
      <p className="text-[#6b6b80] mb-6">Payment received. A confirmation has been sent to your email.</p>
      <div className="bg-[#f8f7f4] rounded-2xl p-5 text-left space-y-2.5 text-sm">
        <Row label="Business" value={booking.businessName} />
        <Enhancement fallback={null}><ForRow slug={booking.businessSlug} orderId={orderId} /></Enhancement>
        <Row label="Service" value={booking.serviceName} />
        {booking.staffName && <Row label="With" value={booking.staffName} />}
        <Row label="Date" value={booking.date} />
        {booking.token ? (
          <>
            <Row label="Token" value={`#${booking.token.number}`} strong />
            <Row label="Estimated time" value={booking.time} />
            <Row label="Session" value={booking.token.sessionName} />
            {booking.token.trackUrl && (
              <a href={booking.token.trackUrl} className="block text-center bg-[#0f0f1a] text-white font-semibold rounded-xl px-4 py-3 mt-2">Track your place in line</a>
            )}
          </>
        ) : (
          <Row label="Time" value={booking.time} />
        )}
      </div>
      <BackLink booking={booking} primary />
      <div className="mt-5">
        <Enhancement fallback={<CreateAccountOffer email="" />}><AccountOffer slug={booking.businessSlug} /></Enhancement>
      </div>
      <div className="mt-5 text-left">
        <Enhancement fallback={bookAgain}><BookAnother slug={booking.businessSlug} orderId={orderId}>{bookAgain}</BookAnother></Enhancement>
      </div>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f8f7f4] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 sm:p-10 max-w-md w-full text-center shadow-xl border border-[#e8e6e0]">{children}</div>
    </div>
  );
}

const Title = ({ children }: { children: React.ReactNode }) => <h1 className="font-syne font-bold text-2xl mb-2">{children}</h1>;

function BackLink({ booking, primary }: { booking: { siteUrl: string; businessName: string }; primary?: boolean }) {
  return (
    <a href={booking.siteUrl} data-testid="back-to-business" className={primary ? "mt-5 block rounded-xl bg-[#0f0f1a] text-white px-4 py-3 text-sm font-semibold text-center" : "mt-4 block text-sm underline"}>
      Back to {booking.businessName}
    </a>
  );
}

function Icon({ tone, children }: { tone: "green" | "amber" | "red"; children: React.ReactNode }) {
  const cls = { green: "bg-green-50 text-green-600", amber: "bg-amber-50 text-amber-600", red: "bg-red-50 text-red-600" }[tone];
  return <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6 ${cls}`}>{children}</div>;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-[#6b6b80]">{label}</span>
      <span className={strong ? "font-bold text-lg" : "font-medium text-right"}>{value}</span>
    </div>
  );
}
