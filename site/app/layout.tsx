import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Idiqlat, Instrument_Serif } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const serif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
});
const wordmark = Idiqlat({
  variable: "--font-hearth-wordmark",
  subsets: ["latin"],
  weight: ["400"],
  // No automatic fallback metrics exist for Idiqlat.
  adjustFontFallback: false,
  fallback: ["Georgia", "Times New Roman", "serif"],
});

const title = "Hearth — Talk your house into being";
const description =
  "Hearth is the AI architect anyone can talk to. Describe the home you imagine and get plans, structure, plumbing, wiring and heating that are ready to build.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:4720"),
  title,
  description,
  openGraph: { title, description, type: "website", siteName: "Hearth" },
  twitter: { card: "summary_large_image", title, description },
  icons: { icon: "/hearth-logo.png", apple: "/hearth-logo.png" },
};

export const viewport: Viewport = {
  themeColor: "#11171a",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${serif.variable} ${wordmark.variable}`}>
      <body>{children}</body>
    </html>
  );
}
