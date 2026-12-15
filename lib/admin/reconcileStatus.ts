import type { PrismaClient } from "@prisma/client";
import { mismatchesOf, type ReconcileMismatch } from "@/lib/admin/reconcileMismatches";
import { RECONCILE_JOB, RECONCILE_EVERY_MS, sumCounts, type ReconcileCounts } from "@/lib/payments/reconcile";

export interface ReconcileStatus {
  lastRunAt: Date | null;
  lastCounts: ReconcileCounts | null;
  /** The last run is older than three intervals: the cron may have stopped. */
  stale: boolean;
  /** Totals of the last 7 days. */
  week: ReconcileCounts;
  weekRuns: number;
  /** What the last 7 days had to correct (a webhook was missed or not applied), by kind; empty means all in step. */
  mismatches: ReconcileMismatch[];
}

/** The last reconciliation run and what the last week had to correct, for Admin → Payments. */
export async function loadReconcileStatus(db: PrismaClient, now = new Date()): Promise<ReconcileStatus> {
  const [last, rows] = await Promise.all([
    db.cronRun.findFirst({ where: { job: RECONCILE_JOB }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true, counts: true } }),
    db.cronRun.findMany({ where: { job: RECONCILE_JOB, finishedAt: { gte: new Date(now.getTime() - 7 * 24 * 3600_000) } }, select: { counts: true }, take: 2000 }),
  ]);
  const week = sumCounts(rows);
  return {
    lastRunAt: last?.finishedAt ?? null,
    lastCounts: last ? sumCounts([last]) : null,
    stale: !last || now.getTime() - last.finishedAt.getTime() > 3 * RECONCILE_EVERY_MS,
    week, weekRuns: rows.length, mismatches: mismatchesOf(week),
  };
}

export const DISPUTES_LIMIT = 50;
export async function loadDisputes(db: PrismaClient) {
  return db.paymentDispute.findMany({ orderBy: [{ createdAt: "desc" }], take: DISPUTES_LIMIT });
}
