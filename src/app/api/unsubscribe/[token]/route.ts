import { createClient } from "@/lib/supabase/server";

/** One-click unsubscribe (the button Gmail and Yahoo show next to the sender). The mail app POSTs here. */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) return new Response("bad link", { status: 400 });
  const supabase = await createClient();
  await supabase.rpc("unsubscribe_by_token", { p_token: token });
  return new Response("ok");
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return Response.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, req.url), 302);
}
