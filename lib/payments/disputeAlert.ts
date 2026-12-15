import { notify } from "@/lib/notifications/enqueue";
import { TEAM_EMAIL } from "@/lib/site";
import type { ParsedDispute } from "./disputes";

/** A new dispute: tell the team once (the notification is keyed on the dispute id, so a repeat never sends twice). */
export async function notifyNewDispute(d: ParsedDispute, now = new Date()): Promise<void> {
  await notify({
    event: "platform.alert", audience: "PLATFORM", subjectId: `dispute:${d.id}`, version: "created", recipient: TEAM_EMAIL, template: "form_notification",
    payload: {
      title: "A payment dispute (chargeback) was raised on Razorpay",
      fields: {
        "Dispute": d.id, "Payment": d.paymentId, "Amount": `${(d.amountMinor / 100).toFixed(2)} ${d.currency}`, "Reason": d.reason ?? "not given", "Phase": d.phase ?? "not given",
        "Answer by": d.respondBy ? d.respondBy.toUTCString() : "not given",
        "What to do": "Open Admin → Payments → Disputes, then answer it in the Razorpay dashboard before the date above. Calvy issues no refunds; this needs no action on bookings or plans.",
      },
      at: now.toUTCString(),
    },
  });
}
