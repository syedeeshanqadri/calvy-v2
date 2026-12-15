import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { loadQueueScreen } from "@/lib/queueDb";
import { canControl } from "@/lib/queueScope";
import { queueContext, queueError } from "@/lib/queueApi";
import { dateField, id, parseQuery } from "@/lib/validation/common";

export const dynamic = "force-dynamic";

const query = z.object({ date: dateField, sessionId: id.optional() });

// Reception queue: the sessions running on a date and, for the chosen one, the live queue.
async function GET_handler(req: NextRequest) {
  const ctx = await queueContext();
  if (!ctx.ok) return ctx.res;
  const q = parseQuery(req.url, query);
  if (!q.ok) return q.res;
  try {
    const screen = await loadQueueScreen(ctx.biz, q.data.date, q.data.sessionId, ctx.scope);
    // `me` lets the screen show only the buttons this person may press (the action route still enforces it).
    return NextResponse.json({ ...screen, me: { role: ctx.role, control: ctx.control, canControl: canControl(ctx.role, ctx.control) } });
  } catch (e) {
    return queueError(e);
  }
}

export const GET = safeRoute(GET_handler);
