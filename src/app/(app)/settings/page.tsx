import { redirect } from "next/navigation";

/** /settings is the same page as My account (email and calendar sync, password, two-step, language). */
export default function SettingsPage() {
  redirect("/account");
}
