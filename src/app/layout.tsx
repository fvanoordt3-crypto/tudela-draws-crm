import type { Metadata, Viewport } from "next";
import { getLang } from "@/lib/session";
import "./globals.css";
import { StalePageReload } from "@/components/stale-page-reload";
import { AppShell } from "@/components/install-app";

export const metadata: Metadata = {
  title: "Tudela Draws CRM",
  description: "CRM de Tudela Draws: clientes, ventas y colaboraciones",
  applicationName: "Tudela Draws CRM",
  appleWebApp: { capable: true, title: "Tudela Draws", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};

// maximumScale 1: iPhones stop zooming in when a text box is tapped (pinch-zoom still works on iPhone).
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover", themeColor: "#0b717a" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const lang = await getLang();
  return (
    <html lang={lang === "it" ? "es" : "en"}>
      <body className="min-h-screen">
        <StalePageReload />
        <AppShell />
        {children}
      </body>
    </html>
  );
}
