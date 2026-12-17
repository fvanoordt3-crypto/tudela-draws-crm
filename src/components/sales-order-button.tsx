"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShoppingCart } from "lucide-react";
import { Modal } from "@/components/modal";
import { NewOrder, orderDraftKey } from "@/components/new-order";
import { closeDraft, readDraft } from "@/lib/drafts";

/**
 * "Send sales order" from a deal or a contact (joe, 14 Dec): the same order form as on the account
 * page, for the deal's or the contact's company. From a deal, sending it marks the deal Won.
 */
export function SalesOrderButton({ companyId, lang, dealId, contactId, className, label, onSent }: {
  companyId: string; lang: "en" | "it"; dealId?: string | null; contactId?: string | null; className?: string; label?: string;
  onSent?: (dealWon: boolean) => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // An order that was still open when the page went away (Back, reload, new version) opens again as it was.
  useEffect(() => { if (readDraft(orderDraftKey(companyId))?.open) setOpen(true); }, [companyId]);
  // Close keeps the unsent order for next time; it is only dropped once sent.
  const close = () => { closeDraft(orderDraftKey(companyId)); setOpen(false); };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "inline-flex items-center gap-1 rounded-full border border-brand-600/40 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"}>
        <ShoppingCart size={13} /> {label ?? L("Sales order", "Pedido")}
      </button>
      {open && (
        <Modal onClose={close} className="max-w-2xl">
          <NewOrder companyId={companyId} lang={lang} dealId={dealId} contactId={contactId} onClose={close} onSent={(won) => { router.refresh(); onSent?.(won); }} />
        </Modal>
      )}
    </>
  );
}
