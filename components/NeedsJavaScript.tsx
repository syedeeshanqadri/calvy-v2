import { JsReady } from "@/components/JsReady";

/**
 * "This page needs JavaScript" for the signed-in app. Two cases, both pure HTML/CSS so they work when scripts do not:
 *  - JavaScript off: the <noscript> block shows.
 *  - Scripts blocked or failed to load (Brave Shields, an ad blocker): nothing marks the page as running, so after a few seconds the same message shows.
 * <JsReady/> marks the page the moment React has started, which keeps the second message away.
 */
export function NeedsJavaScript({ what }: { what: string }) {
  const text = `Calvy's ${what} needs JavaScript. Please allow scripts for calvy.io.`;
  return (
    <>
      <noscript><div role="alert" data-testid="needs-js-noscript" className="needs-js-banner" style={{ display: "block" }}>{text}</div></noscript>
      <div role="alert" data-testid="needs-js-failed" className="needs-js-banner needs-js-late">{text}</div>
      <JsReady />
    </>
  );
}
