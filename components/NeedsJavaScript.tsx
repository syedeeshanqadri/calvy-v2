import { JsReady } from "@/components/JsReady";

/**
 * "This page needs JavaScript" for the signed-in app. Two cases, both pure HTML/CSS so they work when scripts do not:
 *  - JavaScript off: the <noscript> block shows.
 *  - Scripts blocked or failed to load (Brave Shields, an ad blocker): nothing marks the page as running, so after 10 seconds a softer "still loading" message shows (it hides again the moment React starts).
 * <JsReady/> marks the page the moment React has started, which keeps the second message away.
 */
export function NeedsJavaScript({ what }: { what: string }) {
  const text = `Calvy's ${what} needs JavaScript. Please allow scripts for calvy.io.`;
  const late = "Still loading… If this doesn't go away, please allow scripts for calvy.io or refresh.";
  return (
    <>
      <noscript><div role="alert" data-testid="needs-js-noscript" className="needs-js-banner" style={{ display: "block" }}>{text}</div></noscript>
      <div role="alert" data-testid="needs-js-failed" className="needs-js-banner needs-js-late">{late}</div>
      <JsReady />
    </>
  );
}
