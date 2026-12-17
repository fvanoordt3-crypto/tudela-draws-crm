// Entry point for Cloudflare (see wrangler.jsonc "main").
//
// Why this file exists: Cloudflare's free plan allows very little computing time per page request,
// but gives a separate, much larger allowance (1 second) for starting the app up. By default the
// app's server code was loaded inside the first visitor's request after every update or quiet spell,
// which cost about 30 times a normal page and showed "Error 1102: Worker exceeded resource limits".
// Loading it here, at start-up, moves that cost out of the visitor's request.
import "./.open-next/server-functions/default/handler.mjs";
import worker from "./.open-next/worker.js";

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
// Some networks (office Wi-Fi, ISPs, DNS filters) block *.supabase.co while the CRM's own address
// works. The browser therefore talks to Supabase through the CRM itself: /sb/... is passed on, as is,
// to the Supabase project. Same address for the browser = no CORS and nothing extra to unblock.
const SUPABASE_URL = "https://bebrukhmgmmqrazafqfm.supabase.co";

async function proxySupabase(request, url) {
  const target = SUPABASE_URL + url.pathname.slice(3) + url.search;
  const headers = new Headers(request.headers);
  for (const h of ["host", "cookie", "cf-connecting-ip", "x-forwarded-for", "x-real-ip"]) headers.delete(h);
  const res = await fetch(target, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });
  const out = new Headers(res.headers);
  out.delete("set-cookie");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

export default {
  ...worker,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/sb/")) return proxySupabase(request, url);
    return worker.fetch(request, env, ctx);
  },
};
