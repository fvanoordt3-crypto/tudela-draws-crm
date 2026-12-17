"use client";

import { useEffect } from "react";
import { closeAllDrafts } from "@/lib/drafts";

/** Last safety net: even if the whole app frame breaks, show a Reload button, never a blank page. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { closeAllDrafts(); console.error("[GlobalError]", error); }, [error]);
  // Usually a busy server (Error 1102): reload by itself once a minute at most, then leave the button.
  useEffect(() => {
    const key = "mc_reload_at";
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 60000) return;
    sessionStorage.setItem(key, String(Date.now()));
    const id = setTimeout(() => window.location.reload(), 1500);
    return () => clearTimeout(id);
  }, []);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#faf9f7" }}>
        <div style={{ maxWidth: 380, padding: 20, textAlign: "center" }}>
          <p style={{ fontWeight: 600 }}>Tudela Draws CRM didn&apos;t load properly. / Il CRM non si è caricato bene.</p>
          <p>Nothing was lost. / Nessun dato è andato perso.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 8, padding: "8px 16px", borderRadius: 8, border: 0, background: "#0b717a", color: "#fff", fontWeight: 600 }}>Reload / Ricarica</button>
        </div>
      </body>
    </html>
  );
}
