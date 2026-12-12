import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ratelimit";
import { makeRazorpayClient, razorpayConfig } from "@/lib/subscriptions/razorpay";
import { reconcileIntlSubscription } from "@/lib/subscriptions/razorpayService";

export const dynamic = "force-dynamic";

const ID = /^sub_[A-Za-z0-9_]{4,40}$/;
const MAX_CHECKS = 150; // about ten minutes at one check every four seconds

/**
 * Where an owner waits while approving auto-renew on Razorpay's own page (the fallback when Razorpay's checkout window cannot open). Razorpay's hosted
 * subscription page cannot send anyone back, so THIS page stays open in the owner's tab, asks Razorpay where the mandate stands (server side, no
 * JavaScript needed: a meta refresh) and moves on to Billing by itself the moment it is authorised. Activation is still the server's own check.
 */
export default async function ApprovePage({ searchParams }: { searchParams: Promise<{ id?: string; n?: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.businessId) redirect("/login");
  const { id = "", n = "0" } = await searchParams;
  const count = Math.max(0, Math.min(MAX_CHECKS, Number.parseInt(n, 10) || 0));
  if (!ID.test(id)) redirect("/dashboard/billing");
  const where = { businessId: session.user.businessId, gateway: "RAZORPAY", OR: [{ rzpSubscriptionId: id }, { pendingMandateId: id }] };
  const owned = await prisma.subscription.findFirst({ where, select: { id: true } });
  if (!owned) redirect("/dashboard/billing");

  const limit = await rateLimit(`mandate-wait:${session.user.businessId}`, 60, 60_000);
  if (limit.ok) await reconcileIntlSubscription(id).catch(() => undefined);
  const now = await prisma.subscription.findFirst({ where, select: { state: true, rzpSubscriptionId: true, autoRenewPending: true } });
  if (now && now.state === "ACTIVE" && now.rzpSubscriptionId === id && !now.autoRenewPending) redirect("/dashboard/billing?mandate=done");

  const cfg = razorpayConfig();
  const url = cfg.ok ? (await makeRazorpayClient(cfg.config).fetchSubscription(id).catch(() => null))?.shortUrl ?? null : null;
  const again = `/dashboard/billing/approve?id=${encodeURIComponent(id)}&n=${count + 1}`;
  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, background: "#f8f7f4", fontFamily: "system-ui, sans-serif" }}>
      {count < MAX_CHECKS && <meta httpEquiv="refresh" content={`4;url=${again}`} />}
      <div data-testid="approve-wait" style={{ background: "#fff", border: "1px solid #e8e6e0", borderRadius: 24, padding: 32, maxWidth: 420, textAlign: "center" }}>
        <h1 style={{ fontSize: 18, margin: "0 0 12px" }}>Approve auto-renew on Razorpay</h1>
        <p style={{ fontSize: 14, color: "#3d3d4d" }}>Open Razorpay&apos;s page, approve the payment method (Rs 5 verification, refunded), then come back to this tab. This page moves on by itself as soon as Razorpay confirms.</p>
        {url ? <p><a data-testid="approve-open" href={url} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", background: "#0f0f1a", color: "#fff", padding: "12px 20px", borderRadius: 12, textDecoration: "none", fontWeight: 600 }}>Open Razorpay&apos;s page</a></p> : <p>We could not load Razorpay&apos;s page. <Link href="/dashboard/billing">Back to Billing</Link> and try again.</p>}
        <p style={{ fontSize: 12, color: "#6b6b80" }}>{count >= MAX_CHECKS ? "We stopped checking. " : "Checking… "}<Link href={again}>Check now</Link> · <Link href="/dashboard/billing">Back to Billing</Link></p>
      </div>
    </main>
  );
}
