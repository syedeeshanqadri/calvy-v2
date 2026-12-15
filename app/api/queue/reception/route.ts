import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { loadReceptionScreen } from "@/lib/queueDb";
import { queueContext, queueError } from "@/lib/queueApi";
import { canControl } from "@/lib/queueScope";
import { dateField, parseQuery } from "@/lib/validation/common";

export const dynamic = "force-dynamic";

const query = z.object({ date: dateField });

// Reception home: one card per doctor session on a date (who is in the cabin, the next three, everyone waiting), scoped like /api/queue.
async function GET_handler(req: NextRequest) {
  const ctx = await queueContext();
  if (!ctx.ok) return ctx.res;
  const q = parseQuery(req.url, query);
  if (!q.ok) return q.res;
  try {
    const screen = await loadReceptionScreen(ctx.biz, q.data.date, ctx.scope);
    return NextResponse.json({ ...screen, me: { role: ctx.role, control: ctx.control, canControl: canControl(ctx.role, ctx.control) } });
  } catch (e) {
    return queueError(e);
  }
}

export const GET = safeRoute(GET_handler);
