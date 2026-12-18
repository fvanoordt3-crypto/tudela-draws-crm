import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/auth", "/join", "/unsubscribe", "/api/unsubscribe", "/book", "/tienda", "/pedido/"];
// Quick sign-in: a device with Face ID / fingerprint turned on opens through /unlock.
const DEVICE_COOKIE = "mc_device";
const UNLOCK_COOKIE = "mc_unlock";

export async function middleware(request: NextRequest) {
  // Not signed in and opening a public page (login, join): nothing to check, so do no work at all.
  // Keeps the first page of a visit light (Cloudflare free plan, Error 1102).
  if (PUBLIC_PATHS.some((p) => request.nextUrl.pathname.startsWith(p)) && !request.cookies.getAll().some((c) => c.name.startsWith("sb-"))) return NextResponse.next({ request });
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isPublic = PUBLIC_PATHS.some((p) => request.nextUrl.pathname.startsWith(p));
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  // Two-step sign-in: people who turned it on must enter their code before anything else.
  if (user && !isPublic) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    // A server-granted pass (Face ID sign-in, or a remembered computer) also counts; see src/lib/mfa-pass.ts.
    const needsCode = aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2" && !(await supabase.rpc("mfa_pass_ok")).data;
    if (needsCode) {
      const url = request.nextUrl.clone();
      url.pathname = "/login/verify";
      url.search = "";
      return NextResponse.redirect(url);
    }
    // Only full page loads are checked (one quick lookup); in-app clicks follow from an unlocked page.
    const pageLoad = request.method === "GET" && (request.headers.get("sec-fetch-dest") === "document" || (!request.headers.get("rsc") && (request.headers.get("accept") ?? "").includes("text/html")));
    if (pageLoad && request.cookies.get(DEVICE_COOKIE) && !request.nextUrl.pathname.startsWith("/unlock")) {
      const token = request.cookies.get(UNLOCK_COOKIE)?.value;
      const { data: ok } = token ? await supabase.rpc("unlock_ok", { p_token: token }) : { data: false };
      if (!ok) {
        const url = request.nextUrl.clone();
        url.pathname = "/unlock";
        url.search = `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
        const r = NextResponse.redirect(url);
        response.cookies.getAll().forEach((c) => r.cookies.set(c));
        return r;
      }
    }
  }
  return response;
}

export const config = {
  // The app manifest, service worker and offline page must load before sign-in. /book = public booking pages.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|version.json|api/version|api/calendar|api/leads|book/|geo/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|wasm)$).*)"],
};
