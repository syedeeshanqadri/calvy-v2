import { STALE_MS } from "@/lib/cronHeartbeat";

type Run = { id: string; startedAt: Date; finishedAt: Date; durationMs: number; counts: unknown };
type Props = { status: "ok" | "stale"; lastSuccessAt: Date | null; runs: Run[]; now?: Date };

const utc = (d: Date) => `${d.toISOString().slice(5, 16).replace("T", " ")} UTC`;
const ago = (d: Date, now: Date) => {
  const m = Math.round((now.getTime() - d.getTime()) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** One cell per step: a number (-1 = that step failed, red), a small object flattened to "k v", or a dash. */
function Cell({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-[#9a9aab]">—</span>;
  if (typeof v === "number") return <span className={v < 0 ? "text-red-700 font-semibold" : v > 0 ? "font-semibold" : "text-[#6b6b80]"}>{v < 0 ? "failed" : v}</span>;
  if (typeof v === "object") {
    const parts = Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === "number" || typeof x === "string").map(([k, x]) => `${k} ${x}`);
    return <span className="text-[#6b6b80]">{parts.join(" · ") || "—"}</span>;
  }
  return <span>{String(v)}</span>;
}

/** Admin → Overview: is the notifications cron alive (lib/cronHeartbeat.ts)? */
export function CronPanel({ status, lastSuccessAt, runs, now = new Date() }: Props) {
  const keys = [...new Set(runs.flatMap((r) => (r.counts && typeof r.counts === "object" ? Object.keys(r.counts as object) : [])))];
  return (
    <section className="space-y-3" aria-label="Cron">
      {status === "stale" && (
        <div role="alert" data-testid="cron-stale" className="rounded-2xl border border-red-300 bg-red-50 px-5 py-4 text-red-800">
          <p className="font-semibold">Cron stale</p>
          <p className="text-sm mt-1">No successful notifications-cron run in the last {STALE_MS / 60_000} minutes{lastSuccessAt ? ` (last: ${utc(lastSuccessAt)}, ${ago(lastSuccessAt, now)})` : " (none recorded)"}. Reminders, retries, summaries and the verification expiry are not running. Check Coolify → Scheduled Tasks → notifications-cron. The team is emailed.</p>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-[#e8e6e0] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <p className="text-sm font-semibold">Notifications cron</p>
          <p className="text-sm" data-testid="cron-last-run">
            Last successful run: {lastSuccessAt ? <b>{utc(lastSuccessAt)} · {ago(lastSuccessAt, now)}</b> : <b>none recorded</b>}{" "}
            <span className={`ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${status === "ok" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-700"}`}>{status}</span>
          </p>
        </div>
        {runs.length === 0 ? <p className="text-sm text-[#6b6b80]">No runs recorded yet.</p> : (
          <div className="max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label="Last 20 cron runs" tabIndex={0}>
            <table className="text-xs min-w-full">
              <thead><tr className="text-left text-[#6b6b80]"><th className="py-1.5 pr-3 font-semibold whitespace-nowrap">Finished</th><th className="py-1.5 pr-3 font-semibold">Took</th>{keys.map((k) => <th key={k} className="py-1.5 pr-3 font-semibold whitespace-nowrap">{k}</th>)}</tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-t border-[#f0ede8]">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{utc(r.finishedAt)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{(r.durationMs / 1000).toFixed(1)}s</td>
                    {keys.map((k) => <td key={k} className="py-1.5 pr-3 whitespace-nowrap"><Cell v={(r.counts as Record<string, unknown>)?.[k]} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
