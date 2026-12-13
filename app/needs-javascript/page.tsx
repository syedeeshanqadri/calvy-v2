import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "JavaScript needed | Calvy", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Plain server-rendered page: where a form lands when scripts did not run. Nothing from the form is shown or kept. */
export default async function NeedsJavascriptPage({ searchParams }: { searchParams: Promise<{ back?: string }> }) {
  const back = (await searchParams).back ?? "/";
  const safe = /^\/[A-Za-z0-9/_-]{0,80}$/.test(back) ? back : "/";
  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, background: "#f8f7f4", fontFamily: "system-ui, sans-serif" }}>
      <div data-testid="needs-js" style={{ background: "#fff", border: "1px solid #e8e6e0", borderRadius: 24, padding: 32, maxWidth: 420, textAlign: "center" }}>
        <h1 style={{ fontSize: 18, margin: "0 0 12px" }}>This page needs JavaScript</h1>
        <p style={{ fontSize: 14, color: "#3d3d4d" }}>Calvy could not run its scripts here, so nothing was sent and nothing was saved. Please allow scripts for calvy.io (in Brave, turn Shields off for this site), then try again.</p>
        <p><Link href={safe} style={{ display: "inline-block", background: "#0f0f1a", color: "#fff", padding: "12px 20px", borderRadius: 12, textDecoration: "none", fontWeight: 600 }}>Go back and try again</Link></p>
      </div>
    </main>
  );
}
