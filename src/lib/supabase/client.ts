import { createBrowserClient } from "@supabase/ssr";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
// Same cookie name the server uses (sb-<project>-auth-token), whatever address the browser calls.
const COOKIE = `sb-${new URL(URL_).hostname.split(".")[0]}-auth-token`;

// In the browser, go through the CRM's own /sb/ address (see cloudflare-worker.mjs) so a network
// that blocks supabase.co can still sign in and work. Local dev (next dev) has no proxy: call direct.
function browserUrl() {
  if (typeof window === "undefined") return URL_;
  const h = window.location.hostname;
  if (h === "localhost" || h === "127.0.0.1") return URL_;
  return `${window.location.origin}/sb`;
}

export function createClient() {
  return createBrowserClient(browserUrl(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { cookieOptions: { name: COOKIE } });
}
