import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { linkServiceToAllStaff } from "@/lib/schedule";
import { ownServiceIds } from "@/lib/bookingRulesDb";
import { checkLimit, denialResponse } from "@/lib/limits";

import { parseBody } from "@/lib/validation/common";
import { serviceCreateSchema } from "@/lib/validation/dashboard";

export const dynamic = 'force-dynamic';

async function POST_handler(request: NextRequest) {
  const session = await accessSession("services.manage");
  if (!session?.user?.businessId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = await parseBody(request, serviceCreateSchema);
  if (!parsed.ok) return parsed.res;
  const { name, description, duration, price, color, category, capacity, bufferBeforeMin, bufferAfterMin, mode, meetingUrl, imageUrl, returningOnly, exclusive, qualifyingServiceIds } = parsed.data;

  const duplicate = await prisma.service.findFirst({
    where: { businessId: session.user.businessId, name: { equals: name, mode: "insensitive" } },
  });
  if (duplicate) {
    return NextResponse.json({ error: "A service with this name already exists" }, { status: 409 });
  }

  const denied =
    (await checkLimit(session.user.businessId, "services", { owner: true })) ??
    (await checkLimit(session.user.businessId, "group", { capacity }));
  if (denied) return denialResponse(denied);

  const service = await prisma.service.create({
    data: {
      businessId: session.user.businessId,
      name,
      description: description || "",
      duration,
      price,
      color: color || "#0284c7",
      category: category || "General",
      capacity: capacity ?? 1,
      bufferBeforeMin: bufferBeforeMin ?? 0,
      bufferAfterMin: bufferAfterMin ?? 0,
      mode: mode ?? "IN_PERSON",
      meetingUrl: meetingUrl || null,
      imageUrl: imageUrl || null,
      returningOnly: returningOnly ?? false,
      exclusive: exclusive ?? false,
      qualifyingServiceIds: await ownServiceIds(session.user.businessId, qualifyingServiceIds),
      isActive: true,
    },
  });
  await linkServiceToAllStaff(prisma, session.user.businessId, service.id);

  return NextResponse.json({ service }, { status: 201 });
}

export const POST = safeRoute(POST_handler);
