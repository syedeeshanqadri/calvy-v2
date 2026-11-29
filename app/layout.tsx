import type { Metadata } from "next";
import SentryClient from "@/components/providers/SentryClient";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { Providers } from "@/components/Providers";
import { RefCapture } from "@/components/RefCapture";
import "./globals.css";
import { SITE_URL } from "@/lib/site";

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans.woff2",
  weight: "200 800",
  display: "swap",
  variable: "--font-syne",
});

// Marketing headings only (the dashboard keeps --font-syne). One variable file, latin subset, weights 500 to 800.
const bricolage = localFont({
  src: "./fonts/bricolage-grotesque-latin.woff2",
  weight: "500 800",
  display: "swap",
  variable: "--font-display",
});

const dmSans = localFont({
  src: "./fonts/dm-sans.woff2",
  weight: "100 1000",
  display: "swap",
  variable: "--font-dm",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Calvy — Smart Appointment Booking",
  description: "The smartest appointment booking platform for salons, clinics, coaches, and every service business. Automate bookings, reminders, and payments.",
  keywords: ["appointment booking", "scheduling software", "booking system", "salon software", "clinic booking"],
  // NOTE: no site-wide `alternates.canonical` here — a root-level canonical of "/"
  // is inherited by every child page that doesn't set its own, making them all
  // look like duplicates of the homepage in Google. Each page sets its own canonical.
  openGraph: {
    title: "Calvy — Smart Appointment Booking",
    description: "Book more clients, stress less. Automated scheduling for modern service businesses.",
    url: "/",
    siteName: "Calvy",
    type: "website",
  },
  twitter: { card: "summary_large_image", title: "Calvy — Smart Appointment Booking", description: "Automated scheduling for modern service businesses." },
  // App-install setup (web app config, install prompt, service worker) is NOT here: it belongs to the app routes only, see lib/appMetadata.ts.
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    shortcut: "/icon.svg",
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0f0f1a" },
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${plusJakartaSans.variable} ${dmSans.variable} ${bricolage.variable}`}>
      <body><Providers>{children}<SentryClient /><RefCapture /></Providers>{process.env.VERCEL ? <Analytics /> : null}</body>
    </html>
  );
}
