"use client";

import { useEffect, useState } from "react";
import { listBrokers, type BrokerHit } from "@/app/actions/deals";
import { Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

/**
 * "Broker" box on a deal: the broker firm the deal comes through (companies with
 * category Broker). The end customer stays in the Company box, so the deal shows on
 * both accounts but is counted once.
 */
export function BrokerSelect({ initial }: { initial: BrokerHit | null }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [list, setList] = useState<BrokerHit[]>(initial ? [initial] : []);
  const [value, setValue] = useState(initial?.id ?? "");
  const initId = initial?.id, initName = initial?.name;
  useEffect(() => {
    listBrokers().then((b) => setList(initId && !b.some((x) => x.id === initId) ? [{ id: initId, name: initName ?? "" }, ...b] : b)).catch(() => {});
  }, [initId, initName]);
  return (
    <Select name="broker_id" value={value} onChange={(e) => setValue(e.target.value)}>
      <option value="">{L("No broker (sold direct)", "Sin intermediario (venta directa)")}</option>
      {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </Select>
  );
}
