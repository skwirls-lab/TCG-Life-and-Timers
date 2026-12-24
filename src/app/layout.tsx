import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/features/pwa/Providers";

export const metadata: Metadata = {
  // Child pages set a short title ("Profiles"); the template brands it ("Profiles · TCGTempo").
  title: { default: "TCGTempo", template: "%s · TCGTempo" },
  description:
    "TCGTempo: life & timers for any card game. Life totals, counters and multiplayer chess clocks.",
  applicationName: "TCGTempo",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "TCGTempo" },
  icons: {
    icon: [{ url: "/icons/favicon-32.png", sizes: "32x32" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
};

/**
 * Applies the saved theme before the first paint: settings load from IndexedDB a moment later, and
 * a light-theme player would see a dark flash on every screen. "tcg.theme" is THEME_KEY in
 * src/state/settingsStore.ts; the attribute values match themeAttr() in features/app-effects.
 */
const THEME_SCRIPT = `try{var t=localStorage.getItem("tcg.theme");if(t==="light"||t==="highContrast")document.documentElement.dataset.theme=t==="light"?"light":"contrast"}catch(e){}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The script below may change data-theme before React hydrates.
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
