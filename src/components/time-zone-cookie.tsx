"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Tell the server the AE's time zone, so My day, bookings, tasks and reminders use their own clock (Central for
 * Houston, Pacific for California...). Their choice in Settings wins on every device; without one, this device's zone.
 */
export function TimeZoneCookie({ saved }: { saved?: string | null }) {
  const router = useRouter();
  useEffect(() => {
    try {
      const tz = saved || Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!tz) return;
      const current = document.cookie.match(/(?:^|; )tz=([^;]*)/)?.[1];
      if (current && decodeURIComponent(current) === tz) return;
      document.cookie = `tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    } catch {}
  }, [router, saved]);
  return null;
}
