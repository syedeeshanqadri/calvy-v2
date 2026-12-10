import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { needsReauth, requireAdminApi } from "@/lib/admin/auth";
import { adminAudit } from "@/lib/admin/audit";
import { loadPayments, TYPE_LABEL, type PaymentFilters } from "@/lib/admin/paymentsList";
import { istStamp, STATUS_LABEL, toCsv } from "@/lib/admin/money";
import { fromMinorUnits } from "@/lib/currency";

export const dynamic = "force-dynamic";

/** CSV of Calvy's own payments for the filters on the screen. Needs a fresh authenticator code (428 asks the screen for one); every export is audited. */
async function GET_handler(req: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.res;
  const re = needsReauth(gate.ctx);
  if (re) return re;
  const sp = req.nextUrl.searchParams;
  // ?check=1: only "may I download?" (the screen asks first, then navigates to the real URL so the browser saves the file itself).
  if (sp.get("check") === "1") return new NextResponse(null, { status: 204 });
  const f: PaymentFilters = { from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined, type: sp.get("type") ?? undefined, status: sp.get("status") ?? undefined, business: sp.get("business") ?? undefined, mode: sp.get("mode") ?? undefined };
  const rows = await loadPayments(f, 5000);
  await adminAudit(prisma, gate.ctx.user, { action: "payments.export", detail: { filters: f, rows: rows.length } });
  const csv = toCsv(
    ["Date (IST)", "Type", "Business", "Customer (masked)", "Phone (last 4)", "Currency", "Amount", "Refunded", "Gateway", "Gateway order / payment id", "Status", "Mode"],
    rows.map((r) => [istStamp(r.at), TYPE_LABEL[r.type], r.business, r.customer, r.phoneLast4, r.currency, fromMinorUnits(r.amountMinor, r.currency), fromMinorUnits(r.refundedMinor, r.currency), r.gateway, r.ref, STATUS_LABEL[r.status], r.mode]),
  );
  return new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="calvy-payments.csv"`, "cache-control": "no-store" } });
}

export const GET = safeRoute(GET_handler);
