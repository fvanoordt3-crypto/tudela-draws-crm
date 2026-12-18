import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { dict, type Dict, type Lang } from "./i18n";
import { createClient } from "./supabase/server";
import { buildTerritory, type TeamMember, type Territory } from "./assignment";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "manager" | "rep" | "viewer";
  locale: Lang;
  active: boolean;
}

export async function getLang(): Promise<Lang> {
  // Tudela Draws is Spanish only ("it" is the Spanish slot). To bring back the English switch,
  // read the "lang" cookie here again and restore the ES/EN buttons in src/components/nav.tsx.
  return "it";
}

/** The AE's time zone (set by <TimeZoneCookie/>: their saved choice, else their device's), for showing and saving times; Eastern until known. */
export async function getTz(): Promise<string> {
  const { safeZone } = await import("./dates");
  return safeZone((await cookies()).get("tz")?.value);
}

export async function getT(): Promise<{ t: Dict; lang: Lang }> {
  const lang = await getLang();
  return { t: dict[lang], lang };
}

/** Who the session cookie says is signed in. Read from the cookie, no trip to the sign-in server. */
function tokenUserId(token: string | undefined): string | null {
  try {
    const part = (token ?? "").split(".")[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.sub === "string" ? json.sub : null;
  } catch {
    return null;
  }
}

/** The time zone this AE picked in Settings (kept on their sign-in), or null = follow the device. No database trip. */
export async function savedZoneInSession(): Promise<string | null> {
  try {
    const supabase = await createClient();
    (supabase.auth as unknown as { suppressGetSessionWarning: boolean }).suppressGetSessionWarning = true;
    const { data: { session } } = await supabase.auth.getSession();
    const v = session?.user?.user_metadata?.time_zone;
    const { cleanZone } = await import("./time-zones");
    return cleanZone(v);
  } catch {
    return null;
  }
}

/** Whether this person finished (or skipped) the first-login tour, read from the session cookie: no database trip. */
export async function tourDoneInSession(): Promise<boolean> {
  try {
    const supabase = await createClient();
    (supabase.auth as unknown as { suppressGetSessionWarning: boolean }).suppressGetSessionWarning = true;
    const { data: { session } } = await supabase.auth.getSession();
    const part = (session?.access_token ?? "").split(".")[1];
    if (!part) return false;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return json?.user_metadata?.tour_done === true;
  } catch {
    return false;
  }
}

/**
 * Everyone's profile (name, role, territory), read once per page however many parts of it ask.
 * Territories and rep pickers are all built from this list.
 */
export const teamProfiles = cache(async (): Promise<TeamMember[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("id, full_name, role, active, territory");
  return (data ?? []) as TeamMember[];
});

/** The team's territories for this page (shared with every other part of the page that needs them). */
export async function loadTeamTerritory(): Promise<Territory> {
  return buildTerritory(await teamProfiles());
}

/**
 * The signed-in user's profile, or a redirect to the login page. Cached per request.
 *
 * Speed: the middleware has already checked this request's session with the sign-in server
 * (auth.getUser), so it is not asked a second time here. The id comes from the session cookie and
 * the profile query runs with that same token: the database verifies the token's signature itself,
 * so a forged cookie reads nothing and lands on the login page. Each trip to the database is a
 * transatlantic one (EU database, US reps), so one fewer per click is felt on every page.
 */
export const requireProfile = cache(async (): Promise<Profile> => {
  const supabase = await createClient();
  // The cookie is only used to find the id; the database checks the token itself (see above).
  (supabase.auth as unknown as { suppressGetSessionWarning: boolean }).suppressGetSessionWarning = true;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  let userId = tokenUserId(session?.access_token);
  if (!userId) {
    // Cookie not readable this way: ask the sign-in server, as before.
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/login");
    userId = user.id;
  }
  // Two-step sign-in: if this person turned it on, the code must be entered first.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2" && !(await supabase.rpc("mfa_pass_ok")).data) redirect("/login/verify");
  // Most pages need the team list right after; start it now so both arrive together.
  void teamProfiles().catch(() => []);
  const { data } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (!data || !data.active) redirect("/login?inactive=1");
  return data as Profile;
});

export const isManager = (p: Profile) => p.role === "admin" || p.role === "manager";
export const canWrite = (p: Profile) => p.role !== "viewer";
