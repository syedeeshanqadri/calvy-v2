import { redirect } from "next/navigation";
import { getSession } from "@/lib/requestCache";
import { hasSuspendedMembership } from "@/lib/access";
import { SUPPORT_EMAIL } from "@/lib/site";
import { SignOutButton } from "./SignOutButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Business deleted | Calvy", robots: { index: false, follow: false } };

/**
 * Where a staff member lands when the business they work for was soft-deleted (its owner did not verify their email in time,
 * lib/verifyExpiry.ts). Their own login still works (for example for a business they own); if an admin restores the business,
 * access comes back by itself.
 */
export default async function BusinessDeletedPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  if (session.user.businessId || !(await hasSuspendedMembership(session.user.id))) redirect("/dashboard");
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#fafaf8] px-4">
      <div className="max-w-md text-center bg-white rounded-2xl border border-[#e8e6e0] p-8" data-testid="business-deleted">
        <h1 className="font-syne font-bold text-xl text-[#0f0f1a]">This business was deleted</h1>
        <p className="text-sm text-[#6b6b80] mt-2">The business you work for was deleted because its owner did not verify their email address in time, so its dashboard is closed. Your own Calvy login still works.</p>
        <p className="text-sm text-[#6b6b80] mt-2">If this is a mistake, ask the owner to write to {SUPPORT_EMAIL}. If the business is restored, your access comes back by itself.</p>
        <SignOutButton />
      </div>
    </main>
  );
}
