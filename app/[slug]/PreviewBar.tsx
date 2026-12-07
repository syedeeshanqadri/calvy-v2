import type { PublicSiteState } from "@/lib/publicSite";

/** Shown above the owner's own site while it is not public yet (app/[slug]/layout.tsx). */
export function PreviewBar({ state }: { state: PublicSiteState }) {
  return (
    <>
      {/* Never indexed, whatever the page's own metadata says: React hoists this into <head>. */}
      <meta name="robots" content="noindex, nofollow" />
      <div role="status" data-testid="preview-bar" data-site-state={state} className="sticky top-0 z-[60] bg-amber-400 text-[#0f0f1a] text-sm font-medium px-4 py-2 text-center">
        Preview — not public yet. {state === "held" ? "Verify your email to publish." : "Your site goes public when you finish setup."}{" "}
        <a href={state === "held" ? "/dashboard" : "/onboarding"} className="underline underline-offset-2">{state === "held" ? "Go to dashboard" : "Finish setup"}</a>
      </div>
    </>
  );
}
