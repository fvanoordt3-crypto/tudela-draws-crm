"use client";

import { AddressSearch, fillFormFields } from "@/components/address-search";
import { DateInput } from "@/components/date-input";
import { useRef, useState, useTransition } from "react";
import { createShow, updateShow } from "@/app/actions/shows";
import { Button, Input, Label, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { STATES } from "@/lib/provinces";
import type { ShowRow } from "@/lib/shows";
import { datesSearchUrl, directoryFor, type DirectoryShow } from "@/lib/show-directory";
import { localDate } from "@/lib/dates";

export function ShowForm({ people, show, seriesNames = [] }: { people: { id: string; full_name: string }[]; show?: ShowRow; seriesNames?: string[] }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const action = (form: FormData) => {
    setMsg("");
    start(async () => {
      if (show) {
        const r = await updateShow(show.id, form);
        setMsg(r.error ? r.error : L("Saved", "Guardado"));
      } else await createShow(form);
    });
  };
  // Dates live in state so picking a show from the calendar fills both boxes (joe, 14 Dec 2026).
  const [starts, setStarts] = useState(show?.starts_on ?? "");
  const [ends, setEnds] = useState(show?.ends_on ?? "");
  const n = (v: number | undefined) => (v ? String(v) : "");
  const form = useRef<HTMLFormElement>(null);
  const shows = show ? [] : directoryFor(localDate());
  const [picked, setPicked] = useState<DirectoryShow | null>(null);
  const loc = lang === "it" ? "es-PE" : "en-US";
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(loc, { month: "short", day: "numeric", year: "numeric" });
  const month = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(loc, { month: "short", year: "numeric" });
  // Estimated editions (dates not out yet) show the month only.
  const when = (s: DirectoryShow) => (s.estimated ? `${L("≈", "≈")} ${month(s.starts_on)}` : day(s.starts_on));
  const line = (s: DirectoryShow) => `${when(s)} · ${s.name} · ${s.city}, ${s.state}${s.estimated ? L(" (dates not out yet)", " (fechas aún no publicadas)") : ""}`;
  // Picking a known show fills its name, dates, place and type: only costs and people are left.
  const pick = (i: string) => {
    const s = shows[Number(i)], f = form.current;
    if (!s || !f) return;
    const set = (k: string, v: string) => { const el = f.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null; if (el) el.value = v; };
    setPicked(s);
    set("name", s.name.replace(/ \(.*\)$/, "")); set("kind", s.kind); set("city", s.city); set("state", s.state);
    // Never guess: next year's edition fills name and place only; the rep types the real dates.
    if (s.estimated) { setStarts(""); setEnds(""); } else { setStarts(s.starts_on); setEnds(s.ends_on || s.starts_on); }
    const lastTime = s.last ? `${day(s.last.starts_on)}–${day(s.last.ends_on)}` : "";
    set("notes", `${s.who}.${s.estimated ? L(` Dates not out yet (last time ${lastTime}): check the organizer's site.`, ` Fechas aún no publicadas (la última vez ${lastTime}): verifícalas en el sitio del organizador.`) : s.check ? L(" Dates from one public calendar: confirm on the organizer's site.", " Fechas de un solo calendario público: verifícalas en el sitio del organizador.") : ""}`);
  };
  return (
    <form ref={form} action={action} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {shows.length > 0 && (
        <label className="col-span-2 sm:col-span-4"><Label>{L("Pick a US food show", "Elige una feria")}</Label>
          <Select defaultValue="" onChange={(e) => pick(e.target.value)}>
            <option value="">{L("Choose from the calendar, or type a new one below", "Elige del calendario, o escribe una nueva abajo")}</option>
            <optgroup label={L("National", "Nacionales")}>
              {shows.map((s, i) => s.kind === "national" && <option key={i} value={i}>{line(s)}</option>)}
            </optgroup>
            <optgroup label={L("Regional", "Regionales")}>
              {shows.map((s, i) => s.kind === "regional" && <option key={i} value={i}>{line(s)}</option>)}
            </optgroup>
          </Select>
          <span className="mt-1 block text-xs text-muted">
            {picked?.estimated
              ? L("This year's dates aren't out yet, so the dates are left empty. ", "Las fechas de este año aún no se publican, así que quedan vacías. ")
              : L("The next 12 months of US food shows. Shows not announced yet appear with their usual month. ", "Las ferias de los próximos 12 meses. Las que aún no se anuncian aparecen con su mes habitual. ")}
            {picked && (picked.estimated || picked.check) && <a href={datesSearchUrl(picked)} target="_blank" rel="noreferrer" className="font-medium text-brand-700">{L("Check the dates", "Verifica las fechas")} ↗</a>}
          </span>
        </label>
      )}
      <label className="col-span-2"><Label>{L("Show name", "Nombre de la feria")}</Label><Input name="name" required defaultValue={show?.name} placeholder="Winter Fancy Food Show" /></label>
      <label><Label>{L("Type", "Tipo")}</Label>
        <Select name="kind" defaultValue={show?.kind ?? "national"}>
          <option value="national">{L("National", "Nacional")}</option>
          <option value="regional">{L("Regional", "Regional")}</option>
          <option value="distributor">{L("Distributor show", "Feria de distribuidor")}</option>
        </Select>
      </label>
      <label><Label>{L("City", "Ciudad")}</Label><AddressSearch mode="city" name="city" defaultValue={show?.city ?? ""} placeholder="San Francisco" lang={lang} onPick={(h, el) => { if (h.country === "PE") fillFormFields(el, { state: h.state }); }} /></label>
      <label><Label>{L("State", "Departamento")}</Label>
        <Select name="state" defaultValue={show?.state ?? ""}>
          <option value="">–</option>
          {STATES.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
        </Select>
      </label>
      <label><Label>{L("Starts", "Inicio")}</Label><DateInput name="starts_on" required value={starts} onChange={(v) => { setStarts(v); if (v && (!ends || ends < v)) setEnds(v); }} lang={lang} /></label>
      <label><Label>{L("Ends", "Fin")}</Label><DateInput name="ends_on" value={ends} onChange={setEnds} min={starts || undefined} lang={lang} /></label>
      {/* The booth is the real cost of a show (sales team, 10 Dec); travel and hotel are optional extras. */}
      <label className="col-span-2"><Label>{L("Booth cost $ (the main cost of the show)", "Costo del stand S/ (el costo principal de la feria)")}</Label><Input name="booth_cost" inputMode="decimal" defaultValue={n(show?.booth_cost)} placeholder="15000" /></label>
      <details className="col-span-2 sm:col-span-4" open={!!(Number(show?.travel_cost) || Number(show?.hotel_cost) || Number(show?.other_cost) || Number(show?.hotel_nights))}>
        <summary className="cursor-pointer text-sm text-muted">{L("Other costs (optional): travel, hotel, other", "Otros costos (opcionales): viaje, hotel, otros")}</summary>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label><Label>{L("Travel $", "Viaje S/")}</Label><Input name="travel_cost" inputMode="decimal" defaultValue={n(show?.travel_cost)} placeholder="500" /></label>
          <label><Label>{L("Hotel nights", "Noches de hotel")}</Label><Input name="hotel_nights" inputMode="numeric" defaultValue={n(show?.hotel_nights)} placeholder="3" /></label>
          <label><Label>{L("Hotel $", "Hotel S/")}</Label><Input name="hotel_cost" inputMode="decimal" defaultValue={n(show?.hotel_cost)} placeholder="600" /></label>
          <label><Label>{L("Other $", "Otros S/")}</Label><Input name="other_cost" inputMode="decimal" defaultValue={n(show?.other_cost)} placeholder="200" /></label>
        </div>
      </details>
      <fieldset className="col-span-2 sm:col-span-4">
        <Label>{L("Who is going", "Quién asiste")}</Label>
        <div className="flex flex-wrap gap-3">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="attendees" value={p.id} defaultChecked={show?.attendees.includes(p.id)} className="accent-brand-600" /> {p.full_name}</label>
          ))}
        </div>
      </fieldset>
      {/* Every year of a show is its own entry; this links the years so they're compared 1st year, 2nd year... */}
      <label className="col-span-2 sm:col-span-4"><Label>{L("Same show as (other years)", "Misma feria que (otros años)")}</Label>
        <Input name="series" list="show-series" defaultValue={show?.series ?? ""} maxLength={120} placeholder={L("Only if the name changed, e.g. Winter Fancy Food Show", "Solo si cambió el nombre, ej. Feria Surf Expo Lima")} />
        <datalist id="show-series">{seriesNames.map((n) => <option key={n} value={n} />)}</datalist>
        <span className="mt-1 block text-xs text-muted">{L("The year comes from the start date. Years of the same name are linked on their own.", "El año sale de la fecha de inicio. Los años con el mismo nombre se vinculan solos.")}</span>
      </label>
      <label className="col-span-2 sm:col-span-4"><Label>{L("Notes", "Notas")}</Label>
        <textarea name="notes" rows={2} defaultValue={show?.notes ?? ""} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm" placeholder={L("Booth #, samples to ship, who to meet", "N.º de stand, productos a llevar, a quién ver")} />
      </label>
      <div className="col-span-2 flex items-center gap-3 sm:col-span-4">
        <Button disabled={pending}>{show ? L("Save changes", "Guardar cambios") : L("Add show", "Agregar feria")}</Button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </form>
  );
}
