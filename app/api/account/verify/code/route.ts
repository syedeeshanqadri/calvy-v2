import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ratelimit";
import { notify } from "@/lib/notifications/enqueue";
import { ownerVerifyCodeEmail } from "@/lib/notifications/events";
import { issueCode, consumeCode, codeIsWellFormed } from "@/lib/emailCode";
import { logger } from "@/lib/logger";
import { testTokenHookEnabled } from "@/lib/auth-http";
import { announceSiteLiveIfReady } from "@/lib/siteLiveEmail";
import { parseBody } from "@/lib/validation/common";

export const dynamic = "force-dynamic";

async function owner() {
  const session = await getServerSession(authOptions);
  const uid = session?.user?.id;
  if (!uid || session.user.kind === "customer") return null;
  return prisma.user.findUnique({ where: { id: uid }, select: { id: true, name: true, email: true, emailVerified: true } });
}

/** Send a fresh 6-digit code to the signed-in owner's email (replaces the previous one). */
async function POST_handler() {
  const user = await owner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.emailVerified) return NextResponse.json({ ok: true, alreadyVerified: true });
  const rl = await rateLimit(`verify-code-send:${user.id}`, 3, 15 * 60_000);
  if (!rl.ok) return NextResponse.json({ error: "Please wait a few minutes before asking for another code." }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  const { code, id } = await issueCode(prisma, user.id);
  try {
    await notify(ownerVerifyCodeEmail({ userId: user.id, to: user.email, name: user.name, code, codeId: id }));
  } catch (err) {
    logger.error("[verify] code email not queued", { err });
    return NextResponse.json({ error: "Could not send the email. Try again." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ...(testTokenHookEnabled() ? { devCode: code } : {}) });
}

const MESSAGES = {
  wrong: "That code is not right. Check the email and try again.",
  expired: "That code has expired. Send a new one.",
  locked: "Too many wrong tries. Send a new code.",
  none: "Send a code to your email first.",
} as const;

/** Check the typed code; on success the email is verified and the site goes live. */
async function PUT_handler(req: NextRequest) {
  const user = await owner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.emailVerified) return NextResponse.json({ ok: true, alreadyVerified: true });
  const rl = await rateLimit(`verify-code-check:${user.id}`, 10, 15 * 60_000);
  if (!rl.ok) return NextResponse.json({ error: "Too many tries. Please wait a few minutes." }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  const parsed = await parseBody(req, z.object({ code: z.string().refine(codeIsWellFormed, "Enter the 6 digits from the email.") }));
  if (!parsed.ok) return parsed.res;
  const verdict = await consumeCode(prisma, user.id, parsed.data.code);
  if (verdict !== "ok") return NextResponse.json({ error: MESSAGES[verdict], code: `code-${verdict}` }, { status: 400 });
  await announceSiteLiveIfReady({ userId: user.id }); // a held site goes public now
  return NextResponse.json({ ok: true });
}

export const POST = safeRoute(POST_handler);
export const PUT = safeRoute(PUT_handler);
