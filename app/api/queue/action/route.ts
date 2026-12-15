import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { followUpStatus, runQueueAction } from "@/lib/queueDb";
import { canControl, CONTROL_DENIED } from "@/lib/queueScope";
import { queueContext, queueError } from "@/lib/queueApi";
import { dateField, id, parseBody } from "@/lib/validation/common";

export const dynamic = "force-dynamic";

const body = z.object({
  sessionId: id,
  date: dateField,
  action: z.enum(["next", "not_present", "not_coming", "attend", "skip", "close", "late", "check_in", "follow_up"]),
  appointmentId: id.optional(),
  minutes: z.number().int().optional(),
  checkIn: z.enum(["NOT_ARRIVED", "ON_THE_WAY", "ARRIVED"]).optional(),
  callNext: z.boolean().optional(),
});

// Next / Not present / Not coming / Attend / Skip / Close / Running late / Check-in on a session's queue; follow_up only reports eligibility.
async function POST_handler(req: NextRequest) {
  const ctx = await queueContext();
  if (!ctx.ok) return ctx.res;
  const parsed = await parseBody(req, body);
  if (!parsed.ok) return parsed.res;
  // Reception can always check a patient in or look up a follow-up; moving the queue follows the owner's "who controls it" setting.
  const moves = parsed.data.action !== "check_in" && parsed.data.action !== "follow_up";
  if (moves && !canControl(ctx.role, ctx.control)) return NextResponse.json({ error: CONTROL_DENIED }, { status: 403 });
  try {
    if (parsed.data.action === "follow_up") return NextResponse.json(await followUpStatus(ctx.biz, parsed.data.appointmentId, ctx.scope));
    const { action, ...rest } = parsed.data;
    return NextResponse.json(await runQueueAction(ctx.biz, { ...rest, action, userId: ctx.userId }, ctx.scope));
  } catch (e) {
    return queueError(e);
  }
}

export const POST = safeRoute(POST_handler);
