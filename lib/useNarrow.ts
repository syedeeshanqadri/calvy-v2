"use client";
import { useSyncExternalStore } from "react";

const NARROW = "(max-width: 1023px)";
function subscribe(cb: () => void) {
  const m = window.matchMedia(NARROW);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
/** True below 1024px (phones, small tablets): the bottom bar shows instead of the side panel. Server render assumes wide. */
export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(NARROW).matches, () => false);
}
