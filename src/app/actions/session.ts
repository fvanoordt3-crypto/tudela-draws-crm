"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { sha256Hex } from "@/lib/passkey";

export type FormState = { error?: string; message?: string } | undefined;

export async function signIn(_: FormState, form: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  });
  if (error) return { error: error.message };
  redirect("/");
}

export async function signUp(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  // Strong passwords: 10+ characters with a letter and a number.
  if (password.length < 10 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
    return { error: "Usa al menos 10 caracteres, con letras y al menos un número." };
  }
  const supabase = await createClient();
  const origin = (await headers()).get("origin") ?? "";
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: String(form.get("full_name") ?? "").trim() }, emailRedirectTo: `${origin}/auth/callback` },
  });
  // The database refuses emails that are not on the owner's sign-up list.
  if (error) return { error: /database error|sign-up list/i.test(error.message) ? "Este correo todavía no está en la lista de acceso. Pide a un administrador que lo agregue en Equipo." : error.message };
  // Back to the sign-in form either way (joe, 2 Dec): signed in right away = no email step needed.
  if (data.session) {
    const { data: me } = await supabase.from("profiles").select("active").eq("id", data.session.user.id).maybeSingle();
    await supabase.auth.signOut({ scope: "local" });
    return { message: me?.active ? "ok" : "pending" };
  }
  return { message: "confirm" };
}

export async function sendPasswordReset(_: FormState, form: FormData): Promise<FormState> {
  const supabase = await createClient();
  const origin = (await headers()).get("origin") ?? "";
  await supabase.auth.resetPasswordForEmail(String(form.get("email") ?? "").trim(), { redirectTo: `${origin}/auth/callback?next=/account` });
  return { message: "ok" };
}

export async function signInWithGoogle() {
  const supabase = await createClient();
  const origin = (await headers()).get("origin") ?? "";
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${origin}/auth/callback` } });
  if (error || !data.url) redirect("/login?error=google");
  redirect(data.url);
}

export async function signOut() {
  const supabase = await createClient();
  // Only this device: signing out on the laptop must not sign the rep out on their phone.
  const jar = await cookies();
  const token = jar.get("mc_unlock")?.value;
  if (token) { await supabase.from("device_unlocks").delete().eq("token_hash", await sha256Hex(token)); jar.delete("mc_unlock"); }
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

export async function setLanguage(lang: "it" | "en") {
  (await cookies()).set("lang", lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) await supabase.from("profiles").update({ locale: lang }).eq("id", user.id);
  revalidatePath("/", "layout");
}

export async function updatePassword(_: FormState, form: FormData): Promise<FormState> {
  const supabase = await createClient();
  const password = String(form.get("password") ?? "");
  if (password.length < 10 || !/[a-z]/i.test(password) || !/\d/.test(password)) return { error: "Usa al menos 10 caracteres, con letras y al menos un número." };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  return { message: "ok" };
}

/** The signed-in rep's private calendar feed token (a new one if `reset`). */
export async function calendarToken(reset = false): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_calendar_token", { p_reset: reset });
  return (data as string | null) ?? null;
}

/** First-login tour finished or skipped: remember it on the account so it never shows again on any device. */
export async function finishTour(): Promise<void> {
  const supabase = await createClient();
  // Sign-in data is merged, so other saved settings (calendar link) are kept.
  await supabase.auth.updateUser({ data: { tour_done: true } });
}
