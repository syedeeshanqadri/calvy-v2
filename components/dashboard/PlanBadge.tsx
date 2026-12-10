import { cn } from "@/lib/utils";

/** The current plan, as a small pill: Free is neutral, Pro and Business are accented. */
export function PlanBadge({ plan, className }: { plan: string; className?: string }) {
  return (
    <span data-testid="plan-badge" className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none", plan === "Free" ? "bg-[#f0ede8] text-[#6b6b80]" : "bg-sky-100 text-sky-700", className)}>
      {plan}
    </span>
  );
}
