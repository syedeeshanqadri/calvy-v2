"use client";
import { useCallback, useEffect, useRef, useState } from "react";

declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void } }
}

/** How long a submit waits for the check before giving up, and when a token is renewed (Cloudflare tokens last about 5 minutes). */
export const TURNSTILE_WAIT_MS = 15_000;
export const TURNSTILE_REFRESH_MS = 270_000;

export type TurnstileFailure = { reason: "timeout" | "script-failed" | "not-loaded" | "widget-error"; code?: string; waitedMs?: number };
/** `token: null` = no key configured (development); the server decides. */
export type TurnstileOutcome = { token: string | null } | { failure: TurnstileFailure };

/**
 * The Cloudflare Turnstile check (Managed mode, rendered interaction-only: hidden for most visitors, the "Verify you are human" checkbox appears only when Cloudflare needs interaction). It starts the moment the page mounts (so the token is usually ready long before the visitor finishes typing),
 * renews itself before the token expires, and retries once by itself after a widget error. `getToken()` returns the token at once when it is ready,
 * otherwise waits up to TURNSTILE_WAIT_MS, then says why it could not get one (timeout, blocked script, widget error code) so the page can tell the
 * visitor what to do.
 */
export function useTurnstile(siteKey: string | null) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const [interactive, setInteractive] = useState(false); // the "Verify you are human" checkbox is on screen
  const interactiveRef = useRef(false);
  const interactiveEndedAt = useRef(0);
  const widget = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const failure = useRef<TurnstileFailure | null>(null);
  const retried = useRef(false);
  const refreshTimer = useRef<number | null>(null);
  const waiting = useRef<((o: TurnstileOutcome) => void)[]>([]);

  const settle = useCallback((o: TurnstileOutcome) => { waiting.current.splice(0).forEach((f) => f(o)); }, []);
  const clearRefresh = () => { if (refreshTimer.current !== null) { window.clearTimeout(refreshTimer.current); refreshTimer.current = null; } };
  const resetWidget = useCallback(() => {
    token.current = null; setReady(false); clearRefresh();
    if (widget.current && window.turnstile) { try { window.turnstile.reset(widget.current); } catch { /* the widget is gone: the next mount renders a new one */ } }
  }, []);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    const mount = () => {
      if (cancelled || !host || !window.turnstile || widget.current) return;
      widget.current = window.turnstile.render(host, {
        sitekey: siteKey, appearance: "interaction-only", "refresh-expired": "auto",
        callback: (t: string) => {
          token.current = t; failure.current = null; retried.current = false; setReady(true);
          clearRefresh();
          refreshTimer.current = window.setTimeout(resetWidget, TURNSTILE_REFRESH_MS); // a fresh token before this one expires
          settle({ token: t });
        },
        "before-interactive-callback": () => { interactiveRef.current = true; setInteractive(true); },
        "after-interactive-callback": () => { interactiveRef.current = false; interactiveEndedAt.current = Date.now(); setInteractive(false); },
        "expired-callback": () => { token.current = null; setReady(false); },
        "timeout-callback": () => { failure.current = { reason: "timeout" }; resetWidget(); },
        "error-callback": (code: unknown) => {
          failure.current = { reason: "widget-error", code: String(code ?? "") };
          // One quiet retry: many widget errors are transient. A second error is reported.
          if (!retried.current) { retried.current = true; window.setTimeout(resetWidget, 800); return; }
          settle({ failure: failure.current });
        },
      });
    };
    const fail = () => { failure.current = { reason: "script-failed" }; settle({ failure: failure.current }); };
    if (window.turnstile) mount();
    else {
      let s = document.getElementById("cf-turnstile-api") as HTMLScriptElement | null;
      if (!s) {
        s = document.createElement("script");
        s.id = "cf-turnstile-api"; s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.defer = true;
        document.head.appendChild(s);
      }
      s.addEventListener("load", mount);
      s.addEventListener("error", fail);
    }
    return () => { cancelled = true; clearRefresh(); if (widget.current && window.turnstile) window.turnstile.remove(widget.current); widget.current = null; };
  }, [siteKey, host, resetWidget, settle]);

  /** Is a token ready right now? (the form shows "Checking you're human…" only when it is not) */
  const isReady = useCallback(() => !siteKey || !!token.current, [siteKey]);

  const getToken = useCallback((maxMs: number = TURNSTILE_WAIT_MS): Promise<TurnstileOutcome> => {
    if (!siteKey) return Promise.resolve({ token: null });
    if (token.current) return Promise.resolve({ token: token.current });
    return new Promise((resolve) => {
      const started = Date.now();
      let done = false;
      let timer = 0;
      const finish = (o: TurnstileOutcome) => { if (done) return; done = true; window.clearTimeout(timer); resolve(o); };
      waiting.current.push(finish);
      // A failure already on record (blocked script, an error before the submit): try once more now instead of waiting for nothing.
      if (failure.current && failure.current.reason !== "script-failed") resetWidget();
      else if (failure.current?.reason === "script-failed") return finish({ failure: failure.current });
      // The wait is only for the non-interactive case: while the checkbox is on screen the visitor is doing the check, so no timeout
      // runs; after they finish, the full wait starts again for the token to arrive.
      const check = () => {
        if (interactiveRef.current) { timer = window.setTimeout(check, 500); return; }
        const sinceStart = Date.now() - Math.max(started, interactiveEndedAt.current);
        if (sinceStart < maxMs) { timer = window.setTimeout(check, maxMs - sinceStart); return; }
        const waitedMs = Date.now() - started;
        const f = failure.current;
        finish({ failure: f ? { ...f, waitedMs } : { reason: window.turnstile ? "timeout" : "not-loaded", waitedMs } });
      };
      timer = window.setTimeout(check, maxMs);
    });
  }, [siteKey, resetWidget]);

  /** After a failed submit (or a Retry): the token is spent, get a fresh one. */
  const reset = useCallback(() => { failure.current = null; retried.current = false; resetWidget(); }, [resetWidget]);

  /** A callback ref: put it on an empty <div> where the widget should live (just above the submit button). */
  return { host: setHost, getToken, reset, isReady, ready, interactive };
}

/** Tell the server why the browser got no token, so a failed sign-up can be explained from the logs. Fire and forget; never throws. */
export function reportTurnstileFailure(f: TurnstileFailure, page: "signup" | "login"): void {
  try {
    const body: Record<string, unknown> = { reason: f.reason, page };
    if (f.code && /^\d{3,8}$/.test(f.code)) body.code = f.code;
    if (typeof f.waitedMs === "number") body.waitedMs = Math.min(120_000, Math.max(0, Math.round(f.waitedMs)));
    void fetch("/api/client-errors/turnstile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  } catch { /* diagnostics must never break the form */ }
}
