import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Public page: opened from the link at the bottom of a campaign email. Opting out happens when the page opens. */
export default async function Unsubscribe({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let ok = false;
  if (/^[0-9a-f-]{36}$/i.test(token)) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("unsubscribe_by_token", { p_token: token });
    ok = !!data;
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 text-center">
      <h1 className="text-xl font-semibold">{ok ? "You are unsubscribed" : token === "test" ? "This is a test email" : "This link is not valid"}</h1>
      <p className="mt-2 text-sm text-stone-600">
        {ok ? "You will not get any more marketing emails from Tudela Draws. It can take a few minutes to take effect everywhere. Sorry to see you go." : token === "test" ? "In a real send, this link unsubscribes the person who clicked it." : "It may have expired or been copied wrongly. Reply to the email and we will remove you by hand."}
      </p>
    </main>
  );
}
