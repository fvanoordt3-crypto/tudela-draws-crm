import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * The server-side key that may create accounts (SUPABASE_SERVICE_ROLE_KEY, set in the
 * hosting settings, never sent to a browser). Null when it isn't set: invites then fall
 * back to the sign-up list and the normal "Create account" form.
 */
export function adminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}
