"use client";
import { useEffect, useState } from "react";
import { LOCKS_DEFAULT, type LaunchLocks } from "@/lib/launchLocks";

/** The launch locks for client components. Starts locked (the default) and updates once the server answers. */
export function useLaunchLocks(initial: LaunchLocks = LOCKS_DEFAULT): LaunchLocks {
  const [locks, setLocks] = useState(initial);
  useEffect(() => {
    let alive = true;
    fetch("/api/launch-locks").then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setLocks(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return locks;
}
