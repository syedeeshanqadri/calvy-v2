export type IllustrationName = "clinic" | "doctor" | "queue" | "empty";

const PATHS: Record<IllustrationName, string[]> = {
  // A small clinic building with a cross.
  clinic: ["M20 100V46l50-24 50 24v54", "M12 100h116", "M60 100V74h20v26", "M70 34v18M61 43h18", "M34 62h14v12H34zM92 62h14v12H92z"],
  // A doctor's head and shoulders with a stethoscope.
  doctor: ["M70 24a16 16 0 1 0 0 32 16 16 0 0 0 0-32z", "M34 100c2-24 16-38 36-38s34 14 36 38", "M52 66v18a10 10 0 0 0 20 0V66", "M62 66h-8M80 66h-8"],
  // People waiting in a line, the first one taller.
  queue: ["M32 100V64a10 10 0 1 1 0-1", "M64 100V76M64 66a8 8 0 1 0 .1 0", "M92 100V80M92 70a7 7 0 1 0 .1 0", "M14 100h112"],
  // An empty clipboard.
  empty: ["M40 30h60v76H40z", "M58 24h24v12H58z", "M52 56h36M52 72h36M52 88h20"],
};

/** Line-art illustration drawn in the current text colour. No emoji, no external image. Decorative: hidden from screen readers. */
export function ClinicIllustration({ name = "clinic", size = 140, className = "" }: { name?: IllustrationName; size?: number; className?: string }) {
  return (
    <svg className={`g-illu ${className}`.trim()} width={size} height={Math.round(size * 0.86)} viewBox="0 0 140 120" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
