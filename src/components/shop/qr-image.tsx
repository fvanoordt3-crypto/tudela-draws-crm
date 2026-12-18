"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** A QR code drawn in the browser (no external service). */
export function QrImage({ text, className }: { text: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(text, { margin: 1, width: 480 }).then((u) => alive && setSrc(u)).catch(() => setSrc(null));
    return () => { alive = false; };
  }, [text]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="Código QR" className={className} /> : <div className={`${className ?? ""} aspect-square bg-stone-100`} />;
}
