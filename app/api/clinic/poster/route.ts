import { safeRoute } from "@/lib/api";
import { NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { publicSiteUrl } from "@/lib/siteBase";
import { buildPoster } from "@/lib/clinicPoster";
import { posterLogoAllowed } from "@/lib/clinicShare";

export const dynamic = "force-dynamic";

async function logoFor(url: string | null) {
  if (!posterLogoAllowed(url)) return null;
  try {
    const res = await fetch(url!, { signal: AbortSignal.timeout(3000) });
    const type = res.headers.get("content-type") ?? "";
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!res.ok || bytes.length > 2_000_000) return null;
    return type.includes("png") ? { bytes, type: "png" as const } : type.includes("jpeg") || type.includes("jpg") ? { bytes, type: "jpg" as const } : null;
  } catch {
    return null;
  }
}

// The A4 QR poster for the waiting room. Owner only.
async function GET_handler() {
  const session = await accessSession("owner");
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await prisma.business.findUnique({ where: { id: session.user.businessId }, select: { name: true, slug: true, logoUrl: true } });
  if (!b) return NextResponse.json({ error: "Business not found" }, { status: 404 });
  const bookingUrl = `${publicSiteUrl(b.slug, process.env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io")}/book`;
  const pdf = await buildPoster({ clinicName: b.name, bookingUrl, logo: await logoFor(b.logoUrl) });
  return new NextResponse(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${b.slug}-qr-poster.pdf"`, "Cache-Control": "private, no-store" },
  });
}

export const GET = safeRoute(GET_handler);
