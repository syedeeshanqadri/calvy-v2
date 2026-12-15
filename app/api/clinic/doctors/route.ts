import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseBody } from "@/lib/validation/common";
import { createDoctor, doctorInputSchema, loadDoctors } from "@/lib/clinicDoctors";
import { checkLimit, denialResponse } from "@/lib/limits";
import { getBusinessFeatures } from "@/lib/getFeatures";
import { isIndiaClinic, loginCap } from "@/lib/clinicPlan";

export const dynamic = "force-dynamic";

async function GET_handler() {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ doctors: await loadDoctors(s.user.businessId) });
}

/** Add a doctor: the staff record, their consultation service (with the fee) and their weekly sessions. Owner only. */
async function POST_handler(req: NextRequest) {
  const s = await accessSession("owner");
  if (!s?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const businessId = s.user.businessId;
  const parsed = await parseBody(req, doctorInputSchema);
  if (!parsed.ok) return parsed.res;
  const biz = await prisma.business.findUnique({ where: { id: businessId }, select: { packId: true, currency: true } });
  if (biz && isIndiaClinic(biz)) {
    // India clinics: the doctor cap (not the generic staff cap) is the limit; it counts active doctors.
    const cap = loginCap((await getBusinessFeatures(businessId)) as never, "DOCTOR");
    const used = await prisma.staff.count({ where: { businessId, isActive: true } });
    if (cap !== -1 && used >= cap) return NextResponse.json({ error: `Your plan allows ${cap} doctors. Upgrade to add more.`, code: "LIMIT_REACHED" }, { status: 402 });
  } else {
    const denied = await checkLimit(businessId, "staff", { owner: true });
    if (denied) return denialResponse(denied);
  }
  const id = await createDoctor(businessId, parsed.data);
  return NextResponse.json({ id }, { status: 201 });
}

export const GET = safeRoute(GET_handler);
export const POST = safeRoute(POST_handler);
