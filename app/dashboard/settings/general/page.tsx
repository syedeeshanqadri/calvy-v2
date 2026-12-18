import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { OriginalSettings } from "../originalSettings";

export const dynamic = "force-dynamic";

/** Business settings for a Free clinic: the original settings screen (opening hours, slots, payments, and the rest), unchanged. */
export default async function GeneralSettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.businessId) redirect("/login");
  return <OriginalSettings session={session as never} />;
}
