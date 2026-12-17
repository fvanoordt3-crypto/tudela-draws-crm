"use client";

import { useEffect, useState } from "react";
import { mySignature } from "@/app/actions/signature";
import type { Signature } from "@/lib/signature";

type Mine = Awaited<ReturnType<typeof mySignature>>;
let cached: Promise<Mine> | null = null;

/** The rep's saved email signature, read once per page (the email writers use it for the checkbox and preview). */
export function useMySignature(): { loaded: boolean; signature: Signature | null } {
  const [state, setState] = useState<{ loaded: boolean; signature: Signature | null }>({ loaded: false, signature: null });
  useEffect(() => {
    let live = true;
    cached ??= mySignature().catch(() => ({ signature: null, ready: false, folder: "" }));
    cached.then((r) => { if (live) setState({ loaded: true, signature: r.signature }); });
    return () => { live = false; };
  }, []);
  return state;
}

/** After saving in Settings, the writers pick up the new signature. */
export function forgetMySignature() { cached = null; }

/** Has something to add: switched on and not empty. */
export const hasSignature = (s: Signature | null): s is Signature => !!s && s.enabled && (!!s.html.trim() || !!s.logoUrl);
