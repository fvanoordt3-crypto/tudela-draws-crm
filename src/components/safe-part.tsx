"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { closeAllDrafts } from "@/lib/drafts";

/**
 * A safety box around one part of a page (every Card has one). If that part breaks, only it shows
 * a small "couldn't load this part" note; the rest of the page keeps working. Any kept draft stops
 * re-opening by itself, so the same draft can't break the page again after a reload.
 */
export class SafePart extends Component<{ children: ReactNode; label?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    closeAllDrafts();
    console.error("[SafePart]", this.props.label ?? "", error, info.componentStack);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const it = typeof document !== "undefined" && document.documentElement.lang === "es";
    return (
      <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        {it ? "No se pudo cargar esta parte. El resto de la página funciona." : "Couldn't load this part. The rest of the page still works."}{" "}
        <button type="button" onClick={() => this.setState({ failed: false })} className="font-medium underline">{it ? "Reintentar" : "Try again"}</button>
      </div>
    );
  }
}
