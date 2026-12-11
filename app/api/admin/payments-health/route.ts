import { safeRoute } from "@/lib/api";
import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/auth";
import { prisma } from "@/lib/prisma";
import { isFeatureEnabled } from "@/lib/flags";
import { getPaymentProvider } from "@/lib/payments";
import { calvyFeeGateway } from "@/lib/payments/calvyGateway";
import { paymentMode } from "@/lib/payments/mode";
import { PENDING_PAYMENT } from "@/lib/holds";
import { evaluatePaymentsHealth } from "@/lib/paymentsHealth";
import { paymentBaseUrl, webhookUrlForDisplay } from "@/lib/paymentUrls";

export const dynamic = "force-dynamic";

const set = (v: string | undefined) => !!v?.trim();

/**
 * Go-live check for online payments, for the super admin only. Reports whether each piece is in place.
 * Names and yes/no only: never a key, a secret or a customer detail.
 */
async function GET_handler() {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.res;

  const provider = getPaymentProvider();
  const gateway = calvyFeeGateway();
  const now = new Date();
  const [lastWebhook, lastPaid, openHolds, lapsedHolds] = await Promise.all([
    prisma.webhookEvent.findFirst({ where: { provider: gateway === "razorpay" ? "RAZORPAY" : "CASHFREE" }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true, kind: true } }),
    prisma.payment.findFirst({ where: { status: "PAID" }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    prisma.appointment.count({ where: { status: PENDING_PAYMENT, holdExpiresAt: { gt: now } } }),
    prisma.appointment.count({ where: { status: PENDING_PAYMENT, holdExpiresAt: { lte: now } } }),
  ]);

  const deployment = process.env.VERCEL_ENV === "production" ? "production" : process.env.VERCEL_ENV === "preview" ? "preview" : "development";
  const keyEnv = paymentMode(gateway === "razorpay" ? "RAZORPAY" : "CASHFREE") === "LIVE" ? "production" : "sandbox";
  const verdict = evaluatePaymentsHealth({
    flagOn: isFeatureEnabled("onlinePayments"), flagSet: set(process.env.FEATURE_ONLINE_PAYMENTS), provider: provider ? provider.name : null, gateway, keyEnv, webhookSecretSet: set(process.env.RAZORPAY_WEBHOOK_SECRET),
    appUrl: paymentBaseUrl(), cronSecretSet: set(process.env.CRON_SECRET), receiptCompanyDetailsSet: set(process.env.CALVY_LEGAL_NAME) && set(process.env.CALVY_ADDRESS), deployment,
  });
  const checks = {
    deployment,
    flagOnlinePaymentsOn: isFeatureEnabled("onlinePayments"),
    provider: provider ? provider.name : null,
    gateway,
    keyEnv,
    ...(gateway === "razorpay"
      ? { razorpayKeyIdSet: set(process.env.RAZORPAY_KEY_ID), razorpaySecretSet: set(process.env.RAZORPAY_KEY_SECRET), razorpayWebhookSecretSet: set(process.env.RAZORPAY_WEBHOOK_SECRET), webhookUrlToRegister: `${paymentBaseUrl()}/api/billing/razorpay/webhook` }
      : { cashfreeAppIdSet: set(process.env.CASHFREE_APP_ID), cashfreeSecretSet: set(process.env.CASHFREE_SECRET_KEY), webhookUrlToRegister: webhookUrlForDisplay() }),
    vercelBypassSecretSet: set(process.env.VERCEL_AUTOMATION_BYPASS_SECRET),
    cronSecretSet: set(process.env.CRON_SECRET),
    receiptCompanyDetailsSet: set(process.env.CALVY_LEGAL_NAME) && set(process.env.CALVY_ADDRESS),
    receiptGstinSet: set(process.env.CALVY_GSTIN),
  };
  return NextResponse.json({
    ready: verdict.ready, mode: verdict.mode, problems: verdict.problems, warnings: verdict.warnings, checks,
    activity: { lastWebhookAt: lastWebhook?.receivedAt ?? null, lastWebhookKind: lastWebhook?.kind ?? null, lastPaidAt: lastPaid?.updatedAt ?? null, openHolds, lapsedHoldsToSweep: lapsedHolds },
  });
}

export const GET = safeRoute(GET_handler);
