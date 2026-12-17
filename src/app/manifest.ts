import type { MetadataRoute } from "next";

/** Makes the site installable: "Add to Home Screen" gives an app icon that opens full screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Tudela Draws CRM",
    short_name: "Tudela Draws",
    description: "CRM de Tudela Draws: clientes, ventas y colaboraciones",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f5e4ca",
    theme_color: "#0b717a",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "New contact", short_name: "New", url: "/?new=1", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Catalog", url: "/catalog", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Weekly log", url: "/log", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
