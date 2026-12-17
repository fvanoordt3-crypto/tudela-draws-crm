import type { NextConfig } from "next";
import { writeFileSync } from "node:fs";

const BUILD_ID = process.env.COMMIT_REF ?? process.env.WORKERS_CI_COMMIT_SHA ?? "dev";
// The published version, as a plain file. Open pages read it to notice an update; being a file,
// that check is answered without running the app server (which the free plan meters, Error 1102).
try {
  writeFileSync("public/version.json", JSON.stringify({ build: BUILD_ID }));
} catch {}

const nextConfig: NextConfig = {
  // Lets open pages notice a newer version (Netlify sets COMMIT_REF, Cloudflare WORKERS_CI_COMMIT_SHA).
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  experimental: {
    // Spreadsheet imports send up to 5,000 rows to the server in one go.
    serverActions: { bodySizeLimit: "15mb" },
    // A page seen in the last 30 seconds opens again at once, without asking the server
    // (My day -> a contact -> back to Contacts). Saving anything clears this memory, so nobody
    // sees their own change late; a colleague's change can show up to 30 seconds later.
    staleTimes: { dynamic: 30 },
  },
  poweredByHeader: false,
  // Browser-side protection on every page: no framing (clickjacking), HTTPS only,
  // no MIME sniffing, no leaking full URLs to other sites, and only our own
  // features (mic for dictation, camera for card scans, location for routes).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://*.supabase.co https://accounts.google.com" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
