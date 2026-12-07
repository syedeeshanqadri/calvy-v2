import { previewBarNote, type PublicSiteState } from "@/lib/publicSite";

/** Shown above the owner's own site while it is not public yet (app/[slug]/layout.tsx). */
export function PreviewBar({ state }: { state: PublicSiteState }) {
  const unverified = state === "unverified";
  return (
    <>
      {/* Never indexed, whatever the page's own metadata says: React hoists this into <head>. */}
      <meta name="robots" content="noindex, nofollow" />
      <div role="status" data-testid="preview-bar" data-site-state={state} className="sticky top-0 z-[60] bg-amber-400 text-[#0f0f1a] text-sm font-medium px-4 py-2 text-center">
        Preview — not public yet · {previewBarNote(state)}{" "}
        <a href={unverified ? "/dashboard" : "/onboarding"} className="underline underline-offset-2">{unverified ? "Verify now" : "Finish setup"}</a>
      </div>
    </>
  );
}
