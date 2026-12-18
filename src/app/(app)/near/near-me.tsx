"use client";

import { AddressSearch } from "@/components/address-search";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Building2, Crosshair, LocateFixed, MapPin, Navigation, Search } from "lucide-react";
import Link from "@/components/link";
import { Badge } from "@/components/ui";
import { RoutePlanner } from "@/components/route-planner";
import { pinAccounts } from "@/app/actions/near";
import { directionsUrl, distLabel, findTown, nearestTown, sortByDistance, type NearAccount } from "@/lib/near";
import { miles, type Point } from "@/lib/route";
import type { Places } from "@/lib/territory-map";

const TYPES = [
  { value: "", en: "All", it: "Todos" },
  { value: "customer", en: "Clients", it: "Clientes" },
  { value: "prospect", en: "Prospects", it: "Prospecto" },
];
const TYPE_LABEL: Record<string, { en: string; it: string; tone: "green" | "blue" | "amber" | "neutral" }> = {
  customer: { en: "Client", it: "Cliente", tone: "green" },
  prospect: { en: "Prospect", it: "Prospecto", tone: "blue" },
  partner: { en: "Partner", it: "Aliado", tone: "amber" },
  former_customer: { en: "Former client", it: "Ex cliente", tone: "neutral" },
  supplier: { en: "Supplier", it: "Proveedor", tone: "neutral" },
};
const RADII = [10, 25, 50, 100, 0]; // miles; 0 = any distance
const PAGE = 40;

type From = { point: Point; label: string; how: "gps" | "town" };

/**
 * Near me: every account sorted by distance from the phone. Built for a rep standing outside a
 * customer with 30 minutes free: who else is close, tap for directions, or plan the visits.
 * Accounts with a street address get an exact point (once, saved); the rest use their town.
 */
export function NearMe({ accounts, lang }: { accounts: NearAccount[]; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [places, setPlaces] = useState<Places | null>(null);
  const [from, setFrom] = useState<From | null>(null);
  const [status, setStatus] = useState<"idle" | "locating" | "denied" | "error">("idle");
  const [town, setTown] = useState("");
  const [townErr, setTownErr] = useState(false);
  const [type, setType] = useState("");
  const [radius, setRadius] = useState(50);
  const [shown, setShown] = useState(PAGE);
  const [pins, setPins] = useState<Record<string, { lat: number; lon: number }>>({});
  const asked = useRef(new Set<string>());

  useEffect(() => {
    fetch("/geo/pe-places.json").then((r) => r.json() as Promise<Places>).then(setPlaces).catch(() => setStatus("error"));
  }, []);

  const locateMe = useCallback(() => {
    if (!("geolocation" in navigator)) { setStatus("error"); return; }
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (p) => { setStatus("idle"); setFrom({ point: { lat: p.coords.latitude, lon: p.coords.longitude }, label: "", how: "gps" }); },
      (e) => setStatus(e.code === e.PERMISSION_DENIED ? "denied" : "error"),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 },
    );
  }, []);
  useEffect(() => { locateMe(); }, [locateMe]);

  const goToTown = () => {
    if (!places) return;
    const f = findTown(places, town);
    setTownErr(!f);
    if (f) { setFrom({ ...f, how: "town" }); setShown(PAGE); }
  };

  const here = useMemo(() => (places && from?.how === "gps" ? nearestTown(places, from.point) : null), [places, from]);
  const list = useMemo(() => {
    if (!places || !from) return [];
    const rows = accounts.filter((a) => !type || a.account_type === type).map((a) => (pins[a.id] ? { ...a, geo: { ...a.geo, ...pins[a.id] } } : a));
    return sortByDistance(places, rows, from.point);
  }, [places, from, accounts, type, pins]);
  const near = list.filter((p) => p.km != null && (!radius || miles(p.km) <= radius));
  // State-only accounts: only the ones in the state the rep is in, so they are not forgotten.
  const myState = from?.how === "town" ? from.label.slice(-2) : here?.state;
  const stateOnly = list.filter((p) => p.km == null && p.account.province?.trim().toUpperCase() === myState);

  // Nearest accounts with a street address but no exact point yet: place them once (free Census lookup, saved).
  useEffect(() => {
    const todo = near.slice(0, 30).filter((p) => p.precision !== "exact" && p.account.address?.trim() && !p.account.geo?.q && !asked.current.has(p.account.id)).map((p) => p.account.id);
    if (!todo.length) return;
    todo.forEach((id) => asked.current.add(id));
    pinAccounts(todo).then((got) => { if (got.length) setPins((old) => ({ ...old, ...Object.fromEntries(got.map((g) => [g.id, { lat: g.lat, lon: g.lon }])) })); }).catch(() => {});
  }, [near]);

  const chip = (on: boolean) => clsx("rounded-full border px-3 py-1.5 text-sm", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Near me", "Cerca de mí")}</h1>
        <p className="text-sm text-muted">
          {from?.how === "gps" ? (here ? L(`You are near ${here.town}, ${here.state}.`, `Estás cerca de ${here.town}, ${here.state}.`) : L("Your location is set.", "Ubicación encontrada."))
            : from?.how === "town" ? L(`Around ${from.label}.`, `Alrededor de ${from.label}.`)
            : status === "locating" ? L("Finding where you are…", "Buscando dónde estás…")
            : L("Accounts sorted by distance from you.", "Clientes ordenados por distancia a ti.")}
          {" "}<span className="text-xs">{L("Your location stays on your phone.", "Tu ubicación se queda en el celular.")}</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={locateMe} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white">
          <LocateFixed size={16} /> {L("Use my location", "Usar mi ubicación")}
        </button>
        <form onSubmit={(e) => { e.preventDefault(); goToTown(); }} className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted" />
            <AddressSearch mode="city" value={town} onChange={(v) => { setTown(v); setTownErr(false); }} placeholder={L("Or a town: Katy, TX", "O una ciudad: Miraflores, Lima")} lang={lang}
              inputClassName="pl-9 pr-3"
              onPick={(h) => {
                const label = [h.city, h.state].filter(Boolean).join(", ");
                setTown(label); setTownErr(false);
                if (typeof h.lat === "number" && typeof h.lon === "number") { setFrom({ point: { lat: h.lat, lon: h.lon }, label, how: "town" }); setShown(PAGE); }
              }} />
          </div>
          <button type="submit" className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium">{L("Go", "Ir")}</button>
        </form>
      </div>
      {townErr && <p className="text-sm text-red-600">{L("Town not found. Type the town and state, e.g. Katy, TX.", "Ciudad no encontrada. Escribe ciudad y departamento, ej. Miraflores, Lima.")}</p>}
      {status === "denied" && !from && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{L("Location is off for this site. Allow it in your phone's browser settings, or type a town above.", "La ubicación está desactivada para este sitio. Actívala en la configuración del navegador, o escribe una ciudad arriba.")}</p>}
      {status === "error" && !from && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{L("Couldn't get your location. Type a town above.", "Ubicación no disponible. Escribe una ciudad arriba.")}</p>}

      {from && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {TYPES.map((t) => <button key={t.value} type="button" className={chip(type === t.value)} onClick={() => { setType(t.value); setShown(PAGE); }}>{L(t.en, t.it)}</button>)}
            <span className="mx-1 w-px bg-line" />
            {RADII.map((r) => <button key={r} type="button" className={chip(radius === r)} onClick={() => { setRadius(r); setShown(PAGE); }}>{r ? `${r} mi` : L("Any", "Todos")}</button>)}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="tabular text-sm text-muted">{near.length} {L(radius ? `within ${radius} mi` : "accounts", radius ? `a menos de ${radius} km` : "clientes")}</p>
            {near.length > 0 && <RoutePlanner ids={near.slice(0, 10).map((p) => p.account.id)} kind="company" />}
          </div>

          {near.length === 0 && (
            <p className="rounded-xl border border-dashed border-line bg-white p-6 text-center text-sm text-muted">
              {L("No accounts with a known town this close. Try a wider distance.", "Ningún cliente con ciudad conocida tan cerca. Prueba una distancia mayor.")}
            </p>
          )}

          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
            {near.slice(0, shown).map((p) => {
              const a = p.account, tl = TYPE_LABEL[a.account_type];
              return (
                <li key={a.id} className="flex items-center gap-3 px-3 py-3">
                  <div className="w-16 shrink-0 text-right">
                    <div className="tabular text-base font-semibold">{distLabel(p.km!)}</div>
                    {p.precision === "town" && <div className="text-[11px] leading-tight text-muted">{L("town", "ciudad")}</div>}
                  </div>
                  <Link href={`/companies/${a.id}`} className="min-w-0 flex-1">
                    <div className="truncate font-medium">{a.name}</div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      {tl && <Badge tone={tl.tone}>{L(tl.en, tl.it)}</Badge>}
                      {a.tier && <Badge>{L("Tier", "Nivel")} {a.tier.toUpperCase()}</Badge>}
                      <span className="truncate">{[a.address, p.town ?? a.city, a.province].filter(Boolean).join(", ")}</span>
                    </div>
                  </Link>
                  <a href={directionsUrl(a, p.town)} target="_blank" rel="noopener noreferrer" aria-label={L("Directions", "Cómo llegar")}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                    <Navigation size={18} />
                  </a>
                </li>
              );
            })}
          </ul>
          {near.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="w-full rounded-lg border border-line bg-white py-2.5 text-sm font-medium">
              {L(`Show ${Math.min(PAGE, near.length - shown)} more`, `Mostrar ${Math.min(PAGE, near.length - shown)} más`)}
            </button>
          )}

          {stateOnly.length > 0 && (
            <details className="rounded-xl border border-line bg-white">
              <summary className="cursor-pointer px-3 py-3 text-sm font-medium">
                <MapPin size={14} className="mr-1 inline" />
                {L(`${stateOnly.length} more in ${myState} with no town yet`, `Otros ${stateOnly.length} en ${myState} sin ciudad`)}
              </summary>
              <p className="px-3 pb-2 text-xs text-muted">{L("Add the town on the account and it moves into the list above.", "Agrega la ciudad al cliente y aparecerá en la lista de arriba.")}</p>
              <ul className="divide-y divide-line border-t border-line">
                {stateOnly.slice(0, 200).map((p) => (
                  <li key={p.account.id}>
                    <Link href={`/companies/${p.account.id}`} className="flex items-center gap-2 px-3 py-2.5 text-sm">
                      <Building2 size={14} className="shrink-0 text-muted" /> <span className="truncate">{p.account.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {!from && status === "locating" && (
        <p className="flex items-center gap-2 text-sm text-muted"><Crosshair size={16} className="animate-pulse" /> {L("Waiting for your phone's location…", "Esperando la ubicación del celular…")}</p>
      )}
    </div>
  );
}
