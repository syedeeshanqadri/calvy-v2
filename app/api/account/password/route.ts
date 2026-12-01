import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ratelimit";
import { parseBody } from "@/lib/validation/common";
import { rotateSessionCookie } from "@/lib/sessionRotate";
import { unverifiedResponse } from "@/lib/verification";

export const dynamic = "force-dynamic";

const schema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters.").refine((p) => Buffer.byteLength(p, "utf8") <= 72, "Password must be at most 72 bytes."),
});

/**
 * "Secure your account" -> Set a password, inline: for a signed-in owner whose email is ALREADY verified (by the 6-digit code, a link or Google) and who has
 * no password yet. No email link: the verified session is the proof. A ticket session is rotated into a normal one so setting the password does not sign
 * the owner out of the page they are on. Changing an existing password stays on the reset flow.
 */
async function POST_handler(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const uid = session?.user?.id;
  if (!uid || session.user.kind === "customer") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rl = await rateLimit(`set-password:${uid}`, 5, 15 * 60_000);
  if (!rl.ok) return NextResponse.json({ error: "Too many tries. Please wait a few minutes." }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;

  const user = await prisma.user.findUnique({ where: { id: uid }, select: { password: true, emailVerified: true } });
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.emailVerified) return unverifiedResponse("email");
  if (user.password) return NextResponse.json({ error: "This account already has a password. Use Forgot password to change it.", code: "PASSWORD_ALREADY_SET" }, { status: 409 });

  const hashed = await bcrypt.hash(parsed.data.password, 12);
  // Only while there is still no password (a concurrent second request cannot overwrite the first).
  const done = await prisma.user.updateMany({ where: { id: uid, password: null }, data: { password: hashed, passwordChangedAt: new Date() } });
  if (done.count !== 1) return NextResponse.json({ error: "This account already has a password.", code: "PASSWORD_ALREADY_SET" }, { status: 409 });

  const res = NextResponse.json({ ok: true });
  await rotateSessionCookie(req, res, uid);
  return res;
}

export const POST = safeRoute(POST_handler);
