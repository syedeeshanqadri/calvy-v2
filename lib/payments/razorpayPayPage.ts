// The page that sends a customer to pay Calvy's booking fee, as ONE self-contained HTML document: no React, no hydration, nothing it needs from
// Razorpay or from our own bundles. Ad blockers and Brave Shields left the earlier React page spinning for ever, so here:
//   1. a plain server-built form posts to Razorpay's hosted checkout, and CSS alone swaps the spinner for its "Continue to payment" button after
//      6 seconds, even with every script off;
//   2. an inline watchdog starts before anything else and submits that form itself when the checkout window is not really on screen;
//   3. Brave goes straight to the hosted page.
import { CHECKOUT_OPEN_TIMEOUT_MS, HOSTED_LEAVE_TIMEOUT_MS, RAZORPAY_HOSTED, RAZORPAY_SDK, razorpayFeeOptions, razorpayHostedFields, type RazorpayFeeCheckout } from "@/lib/payments/razorpayCheckout";

export const PAY_BLOCKED_MESSAGE = "Your browser blocked the payment window. Turn off ad-blocking/Brave Shields for calvy.io or try another browser.";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** JSON that cannot close the <script> it sits in (a business name is the business's own text). */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// ES5 on purpose: it must run wherever the page loads.
const SCRIPT = `(function () {
  var done = false, rendered = false, watchdog = 0, leave = 0;
  var KEY = "calvy-pay-fallback:" + C.orderId;
  function el(id) { return document.getElementById(id); }
  function show(s) { try { document.documentElement.setAttribute("data-state", s); } catch (e) {} }
  function report(reason) {
    try { fetch("/api/client-errors/checkout-fallback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: C.orderId, reason: reason }), keepalive: true }).catch(function () {}); } catch (e) {}
  }
  function getFlag() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } }
  function setFlag(v) { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) {} }
  function dropWindow() {
    try { var n = document.querySelectorAll(".razorpay-container"); for (var i = 0; i < n.length; i++) n[i].parentNode.removeChild(n[i]); } catch (e) {}
  }
  function leaving(reason) {
    done = true; clearTimeout(watchdog); clearTimeout(leave);
    report(reason); setFlag(reason); dropWindow(); show("redirecting");
    leave = setTimeout(function () { report("blocked"); show("blocked"); }, C.leaveMs);
  }
  function fallback(reason) {
    if (done) return;
    try { leaving(reason); } catch (e) {}
    try { el("hosted").submit(); } catch (e) { show("blocked"); }
  }
  // The frame saying it drew itself is not enough (it can be hidden afterwards): it must also be on screen.
  function windowShowing() {
    var f = document.querySelector("iframe.razorpay-checkout-frame");
    if (!f) return false;
    var r = f.getBoundingClientRect();
    if (r.width < 200 || r.height < 200) return false;
    for (var n = f; n && n.nodeType === 1; n = n.parentNode) {
      var s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    }
    return true;
  }
  function check() {
    if (done) return;
    var ok = false;
    try { ok = rendered && windowShowing(); } catch (e) {}
    if (ok) { done = true; report("rendered"); } else fallback("timeout");
  }
  function open() {
    var s = document.createElement("script");
    s.src = C.sdk; s.async = true;
    s.onerror = function () { fallback("script-blocked"); };
    s.onload = function () {
      if (done) return;
      try {
        C.options.modal = { ondismiss: function () { done = true; clearTimeout(watchdog); show("closed"); } };
        new window.Razorpay(C.options).open();
      } catch (e) { fallback("script-error"); }
    };
    document.head.appendChild(s);
  }
  function tick() {
    if (!C.holdExpiresAt) return;
    var now = Date.now();
    if (now >= C.holdExpiresAt) { done = true; clearTimeout(watchdog); clearTimeout(leave); dropWindow(); show("expired"); return; }
    // The customer was promised 15 minutes; the real hold has one spare minute.
    var left = Math.max(0, Math.floor((C.holdExpiresAt - 60000 - now) / 1000));
    var t = el("left");
    if (t) t.textContent = Math.floor(left / 60) + ":" + ("0" + (left % 60)).slice(-2);
  }

  var flag = getFlag();
  if (C.cancelled) { done = true; show("closed"); }
  else if (flag) { done = true; show(flag === "brave" ? "closed" : "blocked"); }
  else {
    // The watchdog first: nothing below it can stop it.
    watchdog = setTimeout(function () { try { check(); } catch (e) { fallback("timeout"); } }, C.openMs);
  }
  try {
    window.addEventListener("message", function (e) {
      try {
        var h = new URL(e.origin).hostname;
        if (h !== "razorpay.com" && !/\\.razorpay\\.com$/.test(h)) return;
        var d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        if (d && d.source === "frame" && (d.event === "render" || d.event === "merchantevent" || d.event === "submit")) rendered = true;
      } catch (x) {}
    });
    // Pressing the button ourselves: form.submit() does not fire this, so it is only ever the customer.
    document.addEventListener("submit", function (e) { try { if (e.target && e.target.id === "hosted") leaving("manual"); } catch (x) {} });
    document.addEventListener("click", function (e) { try { if (e.target && e.target.closest && e.target.closest("#again")) setFlag(null); } catch (x) {} });
    // Back from the hosted page, restored from the browser's cache: never send them away again on their own.
    window.addEventListener("pageshow", function (e) { if (e.persisted) { clearTimeout(leave); done = true; show(getFlag() === "brave" ? "closed" : "blocked"); } });
  } catch (e) {}
  function go() {
    try { tick(); setInterval(tick, 1000); } catch (e) {}
    if (done) return;
    try { if (navigator.brave) fallback("brave"); else open(); } catch (e) { fallback("script-error"); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();`;

const css = (openMs: number) => `
body{margin:0;background:#f8f7f4;color:#0f0f1a;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center}
main{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
.card{background:#fff;border:1px solid #e8e6e0;border-radius:24px;box-shadow:0 20px 25px -5px rgba(0,0,0,.08);padding:32px;max-width:384px;width:100%;box-sizing:border-box}
h1{font-size:18px;margin:12px 0}p{font-size:14px;margin:12px 0;color:#3d3d4d}small,small a{font-size:12px;color:#6b6b80}
.spinner{width:24px;height:24px;margin:0 auto;border:3px solid #e8e6e0;border-top-color:#6b6b80;border-radius:50%;animation:spin 1s linear infinite}
.btn{display:inline-block;min-height:44px;border:0;border-radius:12px;background:#0f0f1a;color:#fff;padding:10px 20px;font:600 14px/24px inherit;cursor:pointer;text-decoration:none;box-sizing:border-box}
@keyframes spin{to{transform:rotate(360deg)}}
.opening{animation:gone 0s linear ${openMs}ms forwards}
@keyframes gone{to{visibility:hidden;height:0;overflow:hidden}}
.later{visibility:hidden;height:0;overflow:hidden;animation:come 0s linear ${openMs}ms forwards}
@keyframes come{to{visibility:visible;height:auto;overflow:visible}}
.on{display:none}
html[data-state] .opening,html[data-state] .waiting,html[data-state=expired] .later{display:none}
html[data-state] .later{visibility:visible;height:auto;overflow:visible;animation:none}
html[data-state=redirecting] .on.redirecting,html[data-state=closed] .on.closed,html[data-state=blocked] .on.blocked,html[data-state=expired] .on.expired{display:block}
html[data-state=closed] a.on.closed,html[data-state=blocked] a.on.blocked{display:inline-block;background:#fff;color:#0f0f1a;border:1px solid #d9d7d0}`;

/** `checkLink` replaces the "Check your booking" line for a payment that is not a booking fee (a plan's first period). */
export function razorpayPayPageHtml(p: { orderId: string; checkout: RazorpayFeeCheckout; cancelUrl: string; retryPath: string; cancelled: boolean; now?: number; checkLink?: { href: string; intro: string; label: string } }): string {
  const now = p.now ?? Date.now();
  const c = p.checkout;
  const fields = Object.entries(razorpayHostedFields(c, p.cancelUrl)).map(([n, v]) => `<input type="hidden" name="${esc(n)}" value="${esc(v)}">`).join("");
  const left = c.holdExpiresAt ? Math.max(0, Math.floor((c.holdExpiresAt - 60_000 - now) / 1000)) : null;
  const timer = left === null ? "" : `<p data-testid="pay-hold-timer">Your slot is held for <strong id="left">${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</strong></p>`;
  const config = { orderId: p.orderId, sdk: RAZORPAY_SDK, options: razorpayFeeOptions(c, now), cancelled: p.cancelled, holdExpiresAt: c.holdExpiresAt, openMs: CHECKOUT_OPEN_TIMEOUT_MS, leaveMs: HOSTED_LEAVE_TIMEOUT_MS };
  const check = p.checkLink
    ? `<p><small>${esc(p.checkLink.intro)} <a href="${esc(p.checkLink.href)}">${esc(p.checkLink.label)}</a></small></p>`
    : `<p><small>Already paid? <a href="/booking/return?order_id=${esc(encodeURIComponent(p.orderId))}">Check your booking</a></small></p>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Secure payment</title>
<style>${css(CHECKOUT_OPEN_TIMEOUT_MS)}</style>
<script>var C = ${scriptJson(config)};
${SCRIPT}</script>
</head>
<body>
<main><div class="card" data-testid="pay-launcher">
<div class="opening" data-testid="pay-spinner"><div class="spinner" aria-hidden="true"></div><h1>Taking you to the secure payment page</h1><p><small>Please do not close this window.</small></p></div>
<div class="later">
<h1 class="waiting">Don't see the payment window?</h1>
<h1 class="on redirecting">Opening Razorpay's payment page</h1>
<h1 class="on closed">Payment not completed</h1>
<p class="on blocked" role="alert" data-testid="pay-blocked">${esc(PAY_BLOCKED_MESSAGE)}</p>
${timer}
<form id="hosted" method="post" action="${esc(RAZORPAY_HOSTED)}">${fields}<button class="btn" type="submit">Continue to payment</button></form>
<p class="waiting"><small>You pay on Razorpay's page and come straight back. Still nothing? Turn off ad-blocking or Brave Shields for calvy.io, or try another browser.</small></p>
<p><a id="again" class="btn on closed" href="${esc(p.retryPath)}">Pay now</a><a id="again" class="btn on blocked" href="${esc(p.retryPath)}">Retry</a></p>
${check}
</div>
<div class="on expired"><h1>Your held slot has expired</h1><p>Go back to the booking page and choose a time again.</p>${check}</div>
</div></main>
</body>
</html>`;
}
