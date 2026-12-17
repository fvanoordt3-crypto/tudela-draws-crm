"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { meetingPrefsFrom, type MeetingPrefs } from "@/lib/meeting-link";

/** The rep's video-meeting default, read from the sign-in already in the browser (no trip to the server). */
export function useMeetingPrefs(when: boolean): MeetingPrefs | null {
  const [prefs, setPrefs] = useState<MeetingPrefs | null>(null);
  useEffect(() => {
    if (!when) return;
    let live = true;
    createClient().auth.getSession()
      .then(({ data }) => { if (live) setPrefs(meetingPrefsFrom(data.session?.user?.user_metadata)); })
      .catch(() => { if (live) setPrefs(meetingPrefsFrom(null)); });
    return () => { live = false; };
  }, [when]);
  return prefs;
}
