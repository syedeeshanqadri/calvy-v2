"use client";
import { useEffect } from "react";

/** Marks <html data-js> once React is running, so the "needs JavaScript" message (CSS-delayed) never shows on a working page. */
export function JsReady() {
  useEffect(() => { document.documentElement.setAttribute("data-js", "1"); }, []);
  return null;
}
