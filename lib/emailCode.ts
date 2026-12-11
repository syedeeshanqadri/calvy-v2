// The 6-digit email code for a fallback sign-up (lib/botCheck.ts): create, send, check. Only an HMAC of the code is stored; 15 minutes; 5 wrong tries
// burn it (a new code replaces it); the send is rate limited by the route.
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export const CODE_TTL_MS = 15 * 60_000;
export const CODE_MAX_ATTEMPTS = 5;

export const generateCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const codeIsWellFormed = (v: unknown): v is string => typeof v === "string" && /^\d{6}$/.test(v);

export function hashCode(userId: string, code: string, secret = process.env.NEXTAUTH_SECRET ?? ""): string {
  return createHmac("sha256", secret).update(`email-code|${userId}|${code}`).digest("hex");
}

/** Replace this user's code with a fresh one; returns the plain code (for the email) and the row id. `ttlMs` is longer only for the emailed verification reminders. */
export async function issueCode(db: Db, userId: string, now = new Date(), ttlMs = CODE_TTL_MS): Promise<{ code: string; id: string }> {
  const code = generateCode();
  const data = { codeHash: hashCode(userId, code), expiresAt: new Date(now.getTime() + ttlMs), attempts: 0, createdAt: now };
  const row = await db.emailVerifyCode.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return { code, id: row.id + ":" + now.getTime() };
}

export type CodeVerdict = "ok" | "wrong" | "expired" | "locked" | "none";

/** The same code for a customer (booking a returning-only service). */
export async function issueCustomerCode(db: Db, customerId: string, now = new Date()): Promise<{ code: string; id: string }> {
  const code = generateCode();
  const data = { codeHash: hashCode(customerId, code), expiresAt: new Date(now.getTime() + CODE_TTL_MS), attempts: 0, createdAt: now };
  const row = await db.emailVerifyCode.upsert({ where: { customerId }, create: { customerId, ...data }, update: data });
  return { code, id: row.id + ":" + now.getTime() };
}

/**
 * Check a customer's typed code; on success the code is used up and the email is verified. An account that was never verified may have had a
 * password set by someone else who typed this address, so that password is dropped (the mailbox owner can set one with "Forgot password").
 */
export async function consumeCustomerCode(db: PrismaClient, customerId: string, typed: string, now = new Date()): Promise<CodeVerdict> {
  const row = await db.emailVerifyCode.findUnique({ where: { customerId } });
  const verdict = judge(row, customerId, typed, now);
  if (verdict === "wrong") await db.emailVerifyCode.update({ where: { customerId }, data: { attempts: { increment: 1 } } });
  if (verdict !== "ok") return verdict;
  await db.$transaction([
    db.customer.updateMany({ where: { id: customerId, emailVerified: null }, data: { emailVerified: now, password: null, passwordChangedAt: now } }),
    db.emailVerifyCode.deleteMany({ where: { customerId } }),
  ]);
  return "ok";
}

function judge(row: { expiresAt: Date; attempts: number; codeHash: string } | null, ownerId: string, typed: string, now: Date): CodeVerdict {
  if (!row) return "none";
  if (row.expiresAt.getTime() < now.getTime()) return "expired";
  if (row.attempts >= CODE_MAX_ATTEMPTS) return "locked";
  const a = Buffer.from(hashCode(ownerId, typed), "hex");
  const b = Buffer.from(row.codeHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "wrong";
}

/** Check a typed code. On success the row is deleted and the user's email is marked verified (one transaction). */
export async function consumeCode(db: PrismaClient, userId: string, typed: string, now = new Date()): Promise<CodeVerdict> {
  const row = await db.emailVerifyCode.findUnique({ where: { userId } });
  const verdict = judge(row, userId, typed, now);
  if (verdict === "wrong") await db.emailVerifyCode.update({ where: { userId }, data: { attempts: { increment: 1 } } });
  if (verdict !== "ok") return verdict;
  await db.$transaction([
    db.user.updateMany({ where: { id: userId, emailVerified: null }, data: { emailVerified: now } }),
    db.emailVerifyCode.deleteMany({ where: { userId } }),
  ]);
  return "ok";
}
