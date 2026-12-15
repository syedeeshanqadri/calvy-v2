import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { checkImageUpload, MAX_UPLOAD_BYTES, TENANT_UPLOAD_MAX_BYTES, TENANT_UPLOAD_MAX_FILES } from "@/lib/validation/upload";
import { rateLimit } from "@/lib/ratelimit";
import { getStorage } from "@/lib/storage";
import { processSitePhoto } from "@/lib/photo";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * A doctor photo or the clinic logo, uploaded by the owner. Unlike /api/upload this is not behind the paid "image upload" flag: a Free clinic
 * needs a face on its doctors. Same size check, re-encode (WebP, metadata dropped), per-business quota and storage as /api/upload.
 */
async function POST_handler(req: NextRequest) {
  const s = await accessSession("owner");
  const businessId = s?.user?.businessId;
  if (!businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rl = await rateLimit(`clinic-photo:${businessId}`, 10, 60_000);
  if (!rl.ok) return NextResponse.json({ error: "Too many uploads. Please try again shortly." }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 64 * 1024) return NextResponse.json({ error: "File too large (max 5 MB)" }, { status: 413 });
  try {
    const form = await req.formData();
    const file = form.get("file");
    const check = await checkImageUpload(file instanceof File ? file : null);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
    const photo = await processSitePhoto(new Uint8Array(await (file as File).arrayBuffer()), "about");
    if (!photo.ok) return NextResponse.json({ error: photo.error }, { status: 400 });
    const storage = (() => { try { return getStorage(); } catch { return null; } })();
    if (!storage) return NextResponse.json({ error: "Image upload is not available right now." }, { status: 503 });
    const prefix = `website/${businessId}/`;
    const used = await storage.usage(prefix, TENANT_UPLOAD_MAX_FILES + 1);
    if (used.files >= TENANT_UPLOAD_MAX_FILES || used.bytes + photo.webp.length > TENANT_UPLOAD_MAX_BYTES) return NextResponse.json({ error: "Upload limit reached. Delete unused images or contact support." }, { status: 403 });
    const stored = await storage.put(`${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`, Buffer.from(photo.webp), "image/webp");
    return NextResponse.json({ url: stored.url });
  } catch (err) {
    logger.error("clinic photo upload failed", { err });
    return NextResponse.json({ error: "Upload failed. Please try again." }, { status: 500 });
  }
}
export const POST = safeRoute(POST_handler);
