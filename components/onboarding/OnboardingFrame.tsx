import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

/** The onboarding look (dark page, white card, progress) around a screen that lives outside the wizard, such as the final "Activate your plan" step on Billing. No dashboard navigation. */
export function OnboardingFrame({ title, step = 6, total = 7, back, children }: { title: string; step?: number; total?: number; back?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[#0f0f1a] flex items-start sm:items-center justify-center px-4 safe-pt-4 safe-pb-4 py-6" data-testid="onboarding-frame">
      <div className="w-full max-w-lg">
        <div className="flex justify-center mb-6"><Logo width={110} className="brightness-0 invert" /></div>
        <div className="bg-white rounded-3xl p-5 sm:p-8 shadow-2xl">
          <div className="mb-5">
            <div className="flex items-center justify-between text-xs text-[#6b6b80] mb-2">
              <span>Final step</span>
              {back && <Link href={back.href} className="inline-flex items-center gap-1 min-h-11 px-2 -mr-2 hover:text-[#0f0f1a]"><ChevronLeft size={14} aria-hidden /> {back.label}</Link>}
            </div>
            <div role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step} aria-label="Setup progress" className="h-1.5 rounded-full bg-[#f0ede8] overflow-hidden">
              <div className="h-full bg-[#0284c7]" style={{ width: `${(step / total) * 100}%` }} />
            </div>
          </div>
          <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-3">{title}</h1>
          {children}
        </div>
      </div>
    </div>
  );
}
