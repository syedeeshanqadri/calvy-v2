// Server-side half of the Free clinic shell: a hidden page sends a Free clinic to the Queue, whatever the navigation shows.
import { redirect } from "next/navigation";
import { resolveAccess } from "@/lib/access";
import { getBusinessCore, getSession } from "@/lib/requestCache";
import { isFreeClinicShell } from "@/lib/clinicShell";

/** Call from the layout of every hidden page. Anyone not signed in is left to the page's own checks. */
export async function enforceShell(): Promise<void> {
  const session = await getSession();
  const access = await resolveAccess(session);
  if (!access) return;
  const biz = await getBusinessCore(access.businessId);
  if (biz && isFreeClinicShell(biz)) redirect("/dashboard/queue");
}
