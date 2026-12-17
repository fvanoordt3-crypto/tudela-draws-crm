"use client";

import { zonedIso, zoneYmd } from "@/lib/time-zones";
import { useRef, useState, useTransition } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Building2, CalendarCheck, Check, MapPin, MapPinned, Navigation, Search, Shuffle, User, X } from "lucide-react";
import { planStops, placePoint, savePlan, type PlanStop } from "@/app/actions/plan-day";
import { searchAll, type SearchHit } from "@/app/actions/contacts";
import { googleRouteUrl, hm, kmBetween, MAX_STOPS, miles, nearestOrder, planDay, stopQuery, DAY_MINUTES, type Point } from "@/lib/route";
import { arrivalTimes, hhmm } from "@/lib/plan-day";
import { locate, type Places } from "@/lib/territory-map";
import { Button, Input, Select } from "@/components/ui";
import { Modal } from "@/components/modal";
import { PlaceInput, PlaceLink } from "@/components/place-input";
import { WhenPicker } from "@/components/when-picker";
import { useT } from "@/components/i18n-provider";

type Stop = PlanStop & { point: Point | null; approx: boolean; place: string; placePoint: Point | null };

const ymd = (d: Date) => zoneYmd(d);

/**
 * Plan a day of visits. The same planner on Companies and Contacts: start from the list on screen
 * or search any account or person, set where you actually meet (their address, or a coffee shop,
 * a show…), see driving time and whether it fits in a day, then save it to My Day (and your calendar)
 * and open the route in Google Maps. Each visit is logged on the account, so every person there sees it.
 */
export function RoutePlanner({ ids, kind = "contact" }: { ids: string[]; kind?: "contact" | "company" }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [stops, setStops] = useState<Stop[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [visit, setVisit] = useState(45);
  const [day, setDay] = useState(ymd(new Date(Date.now() + 86400000)));
  const [startAt, setStartAt] = useState("09:00");
  const [toCal, setToCal] = useState(true);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [saving, startSave] = useTransition();
  const places = useRef<Places | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toStop = (x: PlanStop): Stop => {
    if (x.lat != null && x.lon != null) return { ...x, point: { lat: x.lat, lon: x.lon }, approx: false, place: "", placePoint: null };
    const at = places.current ? locate(places.current, x.city, x.state) : null;
    return { ...x, point: at && !at.stateOnly ? { lat: at.lat, lon: at.lon } : null, approx: true, place: "", placePoint: null };
  };

  const load = () => start(async () => {
    setOpen(true); setSaved(null); setError("");
    const [s, pl] = await Promise.all([
      planStops(ids.slice(0, 60).map((id) => ({ kind, id }))),
      places.current ? Promise.resolve(places.current) : fetch("/geo/us-places.json").then((r) => r.json() as Promise<Places>).catch(() => null),
    ]);
    places.current = pl;
    setStops(s.map(toStop));
    setPicked([]);
  });

  const search = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2) { setHits([]); return; }
    timer.current = setTimeout(async () => setHits((await searchAll(v)).slice(0, 8)), 250);
  };
  const addHit = (h: SearchHit) => start(async () => {
    const key = `${h.kind}:${h.id}`;
    setQ(""); setHits([]);
    if (!stops.some((s) => s.key === key)) {
      const [s] = await planStops([{ kind: h.kind, id: h.id }]);
      if (!s) return;
      setStops((list) => [toStop(s), ...list]);
    }
    setPicked((p) => (p.includes(key) || p.length >= MAX_STOPS ? p : [...p, key]));
  });

  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((x) => x !== key) : p.length >= MAX_STOPS ? p : [...p, key]));
  const moveBy = (key: string, d: number) => setPicked((p) => {
    const i = p.indexOf(key); const j = i + d;
    if (i < 0 || j < 0 || j >= p.length) return p;
    const n = [...p]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const setPlace = (key: string, place: string) => setStops((list) => list.map((s) => (s.key === key ? { ...s, place, placePoint: null } : s)));
  const findPlace = (key: string, place: string) => {
    if (!place.trim()) return;
    placePoint(place).then((pt) => { if (pt) setStops((list) => list.map((s) => (s.key === key && s.place === place ? { ...s, placePoint: pt } : s))); });
  };

  const ordered = picked.map((k) => stops.find((s) => s.key === k)!).filter(Boolean);
  const where = (s: Stop) => s.placePoint ?? s.point;
  // Where Google Maps should drive to: the meeting place when one is typed (plus the town, so "Starbucks" finds the right one).
  const mapStop = (s: Stop) => (s.place.trim()
    ? { label: s.name, address: s.place.trim(), company: null, city: /,/.test(s.place) ? null : s.city, state: /,/.test(s.place) ? null : s.state }
    : { label: s.name, address: s.address, company: s.name, city: s.city, state: s.state });
  const url = googleRouteUrl(ordered.map(mapStop));
  const plan = planDay(ordered.map(where), visit);
  const times = arrivalTimes(startAt, plan.legs.map((l) => l.min), visit, ordered.length);
  const anchor = ordered.length ? where(ordered[ordered.length - 1]) : null;
  const dist = (s: Stop) => (anchor && where(s) ? kmBetween(anchor, where(s)!) : null);
  const list = anchor ? [...ordered, ...stops.filter((s) => !picked.includes(s.key)).sort((a, b) => (dist(a) ?? 1e9) - (dist(b) ?? 1e9))] : stops;
  const mi = (km: number) => `${Math.round(miles(km))} mi`;
  const missing = ordered.filter((s) => !where(s)).length;

  const save = () => startSave(async () => {
    setError("");
    const res = await savePlan({
      toCalendar: toCal, lang: lang === "it" ? "it" : "en",
      stops: ordered.map((s, i) => ({ companyId: s.companyId, contactId: s.contactId, name: s.name, person: s.person, place: s.place.trim() || null, startIso: zonedIso(day, hhmm(times[i])), minutes: visit })),
    });
    if (res.error) { setError(res.error); return; }
    setSaved(
      L(`${res.created} visit(s) saved on My Day for ${day}.`, `${res.created} visitas guardadas en Mi día para el ${day}.`)
      + (res.pushed ? L(` ${res.pushed} added to your calendar.`, ` ${res.pushed} agregadas al calendario.`) : "")
      + (res.calendarError ? ` ${res.calendarError}` : ""),
    );
  });

  return (
    <>
      <button type="button" onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">
        <MapPinned size={15} /> {L("Plan a day", "Planificar ruta")}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="max-w-xl">
          <h2 className="text-base font-semibold">{L("Plan a day of visits", "Planificar las visitas")}</h2>
          <p className="mb-3 text-sm text-muted">{L(`Search any company or contact, or tick from the list (up to ${MAX_STOPS}). Meeting somewhere else? Type the place under the stop.`, `Busca una empresa o persona, o elige de la lista (hasta ${MAX_STOPS}). ¿Se ven en otro lugar? Escribe el lugar bajo la parada.`)}</p>

          <div className="relative mb-3">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => search(e.target.value)} placeholder={L("Search a company or a person…", "Busca una empresa o persona…")} className="pl-9" />
            {hits.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-white shadow-lg">
                {hits.map((h) => (
                  <li key={h.kind + h.id}>
                    <button type="button" onClick={() => addHit(h)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50">
                      {h.kind === "company" ? <Building2 size={14} className="shrink-0 text-muted" /> : <User size={14} className="shrink-0 text-muted" />}
                      <span className="min-w-0 flex-1 truncate"><b className="font-medium">{h.title}</b> <span className="text-muted">{h.subtitle}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {pending && !stops.length ? <p className="text-sm text-muted">{L("Finding addresses…", "Buscando direcciones…")}</p> : !list.length ? (
            <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm text-muted">{L("Search above to add your first stop.", "Busca arriba para agregar la primera parada.")}</p>
          ) : (
            <ul className="max-h-[40vh] divide-y divide-line overflow-auto rounded-xl border border-line">
              {list.map((s) => {
                const n = picked.indexOf(s.key);
                const q = stopQuery(mapStop(s));
                const leg = n > 0 ? plan.legs[n - 1] : null;
                const d = n < 0 ? dist(s) : null;
                return (
                  <li key={s.key} className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <button type="button" disabled={!q && n < 0} onClick={() => toggle(s.key)} className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${n >= 0 ? "border-brand-600 bg-brand-600 text-white" : "border-stone-300 text-transparent"} disabled:opacity-30`} aria-label={L("Add stop", "Agregar parada")}>{n >= 0 ? n + 1 : "·"}</button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{s.name}{s.person && s.person !== s.name ? <span className="font-normal text-muted"> · {s.person}</span> : null}</p>
                        <p className="truncate text-xs text-muted">{s.place.trim() ? <><MapPin size={11} className="mr-0.5 inline" /><PlaceLink place={s.place} lang={lang} /></> : (stopQuery({ label: s.name, address: s.address, company: s.name, city: s.city, state: s.state }) ?? L("No address or town", "Sin dirección"))}{!s.place && s.point && s.approx ? L(" (town only)", " (solo ciudad)") : ""}</p>
                      </div>
                      {n >= 0 && <span className="tabular shrink-0 rounded-md bg-stone-100 px-1.5 py-0.5 text-xs font-medium">{hhmm(times[n])}</span>}
                      {leg && leg.min > 0 && <span className="tabular hidden shrink-0 text-xs text-muted sm:inline" title={L("Estimated drive from the stop before", "Manejo estimado desde la parada anterior")}>{mi(leg.km)} · {hm(leg.min)}</span>}
                      {d !== null && <span className={`tabular shrink-0 text-xs ${d < 15 ? "text-emerald-700" : d > 50 ? "text-amber-700" : "text-muted"}`}>{mi(d)}</span>}
                      {n >= 0 && (
                        <span className="flex shrink-0 gap-0.5">
                          <button type="button" onClick={() => moveBy(s.key, -1)} className="rounded p-1 text-muted hover:bg-stone-100" aria-label="Up"><ArrowUp size={14} /></button>
                          <button type="button" onClick={() => moveBy(s.key, 1)} className="rounded p-1 text-muted hover:bg-stone-100" aria-label="Down"><ArrowDown size={14} /></button>
                        </span>
                      )}
                    </div>
                    {n >= 0 && (
                      <div className="ml-9 mt-1.5 flex items-center gap-1.5">
                        <PlaceInput
                          compact
                          className="min-w-0 flex-1"
                          value={s.place}
                          onChange={(v) => setPlace(s.key, v)}
                          onPick={(v) => findPlace(s.key, v)}
                          lang={lang}
                          near={s.point}
                          contactIds={s.contactId ? [s.contactId] : []}
                          companyIds={[s.companyId]}
                          placeholder={L("Meet at their place, or type another: Starbucks, 5th Ave, New York", "En su local, o escribe otro lugar: Starbucks Larcomar, Miraflores")}
                        />
                        {s.place && <button type="button" onClick={() => setPlace(s.key, "")} className="rounded p-0.5 text-muted hover:bg-stone-100" aria-label={L("Their address", "Su dirección")}><X size={13} /></button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {ordered.length > 0 && (
            <div className={`mt-3 space-y-2 rounded-xl px-3 py-2 text-sm ${plan.fits ? "bg-stone-50" : "bg-amber-50"}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <WhenPicker day={day} setDay={setDay} time={startAt} setTime={setStartAt} lang={lang} showLength={false} />
                <span className="text-xs text-muted">{L("visits of", "visitas de")}</span>
                <Select value={String(visit)} onChange={(e) => setVisit(Number(e.target.value))} className="w-auto py-1 text-xs">
                  {[20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} min</option>)}
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span><b className="tabular">{hm(plan.totalMin)}</b> {L("total", "total")}</span>
                <span className="text-xs text-muted">{L("driving", "manejo")} ~{hm(plan.driveMin)} · {L("back around", "fin hacia las")} {hhmm(times[times.length - 1] + visit)}</span>
                {ordered.length > 2 && (
                  <button type="button" onClick={() => setPicked(nearestOrder(ordered.map((s) => ({ ...s, point: where(s) }))).map((s) => s.key))} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Shuffle size={13} /> {L("Shortest order", "Orden más corto")}</button>
                )}
              </div>
              {!plan.fits && <p className="flex items-center gap-1.5 text-xs text-amber-800"><AlertTriangle size={13} /> {L(`More than a ${DAY_MINUTES / 60}-hour day. Drop the farthest stop or split it over two days.`, `Más de una jornada de ${DAY_MINUTES / 60} horas. Quita la parada más lejana o divide en dos días.`)}</p>}
              {missing > 0 && <p className="text-xs text-muted">{L(`${missing} stop(s) have no town, so their driving is not counted.`, `${missing} paradas sin ciudad: manejo no calculado.`)}</p>}
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={toCal} onChange={(e) => setToCal(e.target.checked)} /> {L("Also put each visit in my Google/Outlook calendar", "Poner cada visita también en mi calendario de Google/Outlook")}</label>
              <p className="text-[11px] text-muted">{L("Times are estimates. When you're done, tap Visited on My Day: the visit is logged on the company and shows on every contact there.", "Horarios estimados. Al terminar la visita, toca Visitado en Mi día: la visita queda registrada en la empresa y la ven todos sus contactos.")}</p>
            </div>
          )}

          {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}
          {saved && <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800"><Check size={14} className="mt-px shrink-0" /> {saved}</p>}

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>{L("Close", "Cerrar")}</Button>
            {ordered.length > 0 && !saved && <Button variant="secondary" onClick={save} disabled={saving}><CalendarCheck size={15} /> {saving ? L("Saving…", "Guardando…") : L("Save the day", "Guardar la ruta")}</Button>}
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700"><Navigation size={15} /> {L(`Drive this route (${ordered.length})`, `Iniciar la ruta (${ordered.length})`)}</a>
            ) : <Button disabled>{L("Pick stops", "Elige las paradas")}</Button>}
          </div>
        </Modal>
      )}
    </>
  );
}
