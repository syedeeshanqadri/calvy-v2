import { BACKUP_MAX_AGE_MS } from "@/lib/backupHeartbeat";

type Props = { monitored: boolean; status: "ok" | "stale"; lastAt: Date | null; now?: Date };

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
const ago = (d: Date, now: Date) => {
  const h = Math.round((now.getTime() - d.getTime()) / 3_600_000);
  return h < 1 ? "under an hour ago" : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

/** Admin → Overview: is the daily database backup in R2 current (lib/backupHeartbeat.ts)? */
export function BackupTile({ monitored, status, lastAt, now = new Date() }: Props) {
  const stale = monitored && status === "stale";
  const last = lastAt ? `last at ${utc(lastAt)} · ${ago(lastAt, now)}` : "no valid backup found";
  if (stale) {
    return (
      <section aria-label="Backup">
        <div role="alert" data-testid="backup-stale" className="rounded-2xl border border-red-300 bg-red-50 px-5 py-4 text-red-800">
          <p className="font-semibold">Backup stale</p>
          <p className="text-sm mt-1">Backup: stale ({last}). The newest database backup must be under {BACKUP_MAX_AGE_MS / 3_600_000} hours old and over 1 KB. Check Coolify → calvy-prod-db → Backups and the R2 bucket. The team is emailed once a day.</p>
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Backup">
      <div className="bg-white rounded-2xl border border-[#e8e6e0] p-5 flex flex-wrap items-baseline justify-between gap-2" data-testid="backup-tile">
        <p className="text-sm font-semibold">Database backup</p>
        {monitored ? (
          <p className="text-sm">Backup: <span className="ml-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold bg-green-100 text-green-800">ok</span> <b>{last}</b></p>
        ) : (
          <p className="text-sm text-[#6b6b80]">Not checked yet (the production server checks the R2 bucket hourly).</p>
        )}
      </div>
    </section>
  );
}
