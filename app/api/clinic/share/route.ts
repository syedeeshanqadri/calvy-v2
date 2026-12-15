import { safeRoute } from "@/lib/api";
import { NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { publicSiteUrl } from "@/lib/siteBase";

export const dynamic = "force-dynamic";

// The clinic's public booking link for the Share button. Any signed-in team member may share it; only the owner may print the poster.
async function GET_handler() {
  const session = await accessSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await prisma.business.findUnique({ where: { id: session.user.businessId }, select: { name: true, slug: true } });
  if (!b) return NextResponse.json({ error: "Business not found" }, { status: 404 });
  const bookingUrl = `${publicSiteUrl(b.slug, process.env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io")}/book`;
  return NextResponse.json({ name: b.name, bookingUrl, canPrint: session.access.isOwner }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = safeRoute(GET_handler);
