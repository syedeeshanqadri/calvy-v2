import { safeRoute } from "@/lib/api";
import { cronGate } from "@/lib/cronAuth";
import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { expirePlanOverrides } from "@/lib/planOverride";
import { prisma } from "@/lib/prisma";
import { releaseExpiredHolds } from "@/lib/onlinePayment";
import { runOutbox } from "@/lib/notifications/process";
import { enqueueDueReminders } from "@/lib/notifications/reminders";
import { enqueueDailySummaries } from "@/lib/notifications/summary";
import { runWhatsAppHealth } from "@/lib/whatsapp/health";
import { queueOnboardingReminders } from "@/lib/onboardingReminders";
import { runVerifyExpiry } from "@/lib/verifyExpiry";
import { cronCounts, NOTIFICATIONS_JOB, recordCronRun } from "@/lib/cronHeartbeat";
import { processDueSubscriptions } from "@/lib/subscriptions/service";
import { processRazorpayDue } from "@/lib/subscriptions/razorpayService";
import { runReconciliation } from "@/lib/payments/reconcile";
import { defaultReconcileDeps } from "@/lib/payments/reconcileDeps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One step failing (a bad row, a DB blip) must not stop the others; -1 in the reply marks it. */
const step = (name: string, run: () => Promise<number>) =>
  run().catch((err) => {
    logger.error(`[Cron] ${name} failed`, { err });
    return -1;
  });

// Called every 2 minutes by cron-job.org, daily by Vercel as a backstop (docs/notifications-setup.md).
// Order: expire unpaid holds (so they get no reminder), queue due reminders and morning summaries, then send.
async function GET_handler(req: NextRequest) {
  const gate = cronGate(req);
  if (gate) return gate;
  const startedAt = new Date();
  const expiredHolds = await step("hold sweep", () => releaseExpiredHolds());
  const expiredOverrides = await step("plan overrides", () => expirePlanOverrides(prisma));
  const subscriptions = await processDueSubscriptions().catch((err) => { logger.error("[Cron] subscriptions failed", { err }); return null; });
  const razorpay = await processRazorpayDue().catch((err) => { logger.error("[Cron] razorpay billing failed", { err }); return null; });
  // Every 15 minutes (it decides itself when it is due), production cron only: payments and plan subscriptions whose webhook was lost.
  const reconcile = process.env.NODE_ENV !== "production" ? null : await runReconciliation(prisma, defaultReconcileDeps).catch((err) => { logger.error("[Cron] reconciliation failed", { err }); return null; });
  const remindersQueued = await step("reminder sweep", () => enqueueDueReminders());
  const summariesQueued = await step("daily summaries", () => enqueueDailySummaries());
  const whatsappChecked = await step("whatsapp health", () => runWhatsAppHealth());
  // Before the onboarding reminders: on a day both are due, the verification reminder goes out (one owner email a day). Production only.
  const verifyExpiry = await runVerifyExpiry(prisma).catch((err) => { logger.error("[Cron] verify expiry failed", { err }); return null; });
  const onboardingReminders = await step("onboarding reminders", async () => (await queueOnboardingReminders(prisma)).queued);
  const reply = { ok: true, expiredHolds, expiredOverrides, subscriptions, razorpay, reconcile, remindersQueued, summariesQueued, whatsappChecked, verifyExpiry, onboardingReminders, ...(await runOutbox()) };
  // The heartbeat (lib/cronHeartbeat.ts): /api/health, Admin → Overview and the stale-cron watchdog read it. A failure to record never fails the run.
  await recordCronRun(prisma, NOTIFICATIONS_JOB, startedAt, cronCounts(reply)).catch((err) => logger.error("[Cron] heartbeat not recorded", { err }));
  return NextResponse.json(reply);
}

export const GET = safeRoute(GET_handler);
