// next/link with prefetching off by default.
// Every visible link used to prefetch its page in the background (a whole contacts list = 50+
// server renders per view). On Cloudflare's free plan that burst of work tripped
// "Error 1102: Worker exceeded resource limits". Pages now load only when clicked.
// Pass prefetch={true} explicitly where a background load is really worth it.
import NextLink from "next/link";
import type { ComponentProps } from "react";

export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
