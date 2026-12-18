"use client";

import { CloseX } from "@/components/modal";
import { ClearFilters } from "@/components/clear-filters";
import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/link";
import clsx from "clsx";
import type * as Leaflet from "leaflet";
import { Activity, Building2, Flame, Loader2, MapPin, Target, TrendingUp, Users } from "lucide-react";
import { Card } from "@/components/ui";
import { TERRITORY_AREAS as AREAS } from "@/lib/provinces";
import { DownloadReport } from "@/components/download-report";
import type { Report, ReportSheet } from "@/lib/report";
import { clientPct, defaultStateFilters, filterStateRows, isDefaultStateFilters, nextSort, stateTotals, type StateFilters, type StateRow, type StateSortKey } from "@/lib/state-table";
import { STATE_LABEL_POINT, stateLabel } from "@/lib/state-labels";
import { countByState, groupByPlace, openPlaces, statusGroup, strongPlaces, type MapCompany, type MapContact, type MapPlace, type MapStatus, type Places } from "@/lib/territory-map";

type Lang = "en" | "it";
type Filter = "all" | "client" | "lead" | "prospect";
type Rep = { id: string; name: string; states: string[]; pending: boolean; color: string };

/** Teal scale for departments by number of contacts (light = few, deep = most). */
function densityColor(n: number, max: number): string {
  const steps = ["#cdeeee", "#9adcdc", "#5fc2c4", "#2a9fa5", "#0b717a"];
  const i = max <= 1 ? steps.length - 1 : Math.min(steps.length - 1, Math.floor((Math.log(n) / Math.log(max)) * (steps.length - 1)));
  return steps[Math.max(0, i)];
}

/** Status colors: one per status, used for the dots and the legend. */
const COLOR: Record<MapStatus, string> = { client: "#047857", lead: "#c2410c", prospect: "#2563eb", other: "#78716c" };
// Areas = the US states plus Mexico (Michele, 16 Dec 2026): Mexico is drawn, colored and counted like a state.
const STATE_BY_NAME = Object.fromEntries(AREAS.map((p) => [p.name, p]));
const NAME = Object.fromEntries(AREAS.map((p) => [p.code, p.name]));
const REGION = Object.fromEntries(AREAS.map((p) => [p.code, p.region]));
const REGIONS = [...new Set(AREAS.map((p) => p.region))];
const REGION_LABEL: Record<string, Record<Lang, string>> = {
  "Lima": { en: "Lima", it: "Lima" }, "North": { en: "North", it: "Norte" }, "South": { en: "South", it: "Sur" }, "Center & East": { en: "Center & East", it: "Centro y Oriente" },
  "Mexico": { en: "Mexico", it: "Extranjero" },
};
const first = (name: string) => name.split(" ")[0];
const patternId = (ids: string[]) => `share-${ids.map((i) => i.replace(/[^a-z0-9]/gi, "").slice(0, 8)).join("-")}`;
const ZERO = { contacts: 0, companies: 0 };
/** How strongly states are filled with their rep's color: whole team, the picked rep's, everyone else's when a rep is picked. */
const STATE_FILL = { team: 0.55, picked: 0.7, other: 0.25 } as const;

let geo: Promise<{ places: Places; states: GeoJSON.FeatureCollection }> | null = null;
function loadGeo() {
  geo ??= Promise.all([
    fetch("/geo/pe-places.json").then((r) => r.json() as Promise<Places>),
    fetch("/geo/peru-departments.json").then((r) => r.json() as Promise<GeoJSON.FeatureCollection>),
  ]).then(([places, states]) => ({ places, states }));
  geo.catch(() => { geo = null; });
  return geo;
}

export function TerritoryMap({ lang, contacts, companies, allContacts, allCompanies, reps, rep, defaultRep, meId, manager, owners, loadedAt }: {
  lang: Lang;
  /** Contacts and companies in view (the whole team, or one rep's zone). */
  contacts: MapContact[];
  companies: MapCompany[];
  /** Everything in the CRM, for the totals line. */
  allContacts: MapContact[];
  allCompanies: MapCompany[];
  reps: Rep[];
  rep: string;
  /** whose zone the page opens on: a rep's own, otherwise the whole team */
  defaultRep: string;
  meId: string;
  manager: boolean;
  owners: Record<string, string>;
  loadedAt: string;
}) {
  const L = useCallback((en: string, it: string) => (lang === "it" ? it : en), [lang]);
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const lib = useRef<typeof Leaflet | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const stateLayer = useRef<Leaflet.GeoJSON | null>(null);
  const labelLayer = useRef<Leaflet.LayerGroup | null>(null);
  const [zoom, setZoom] = useState(5);
  const [data, setData] = useState<{ places: Places; states: GeoJSON.FeatureCollection } | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"dots" | "density">("dots");
  /** The state whose contacts and companies are listed under the map. */
  const [picked, setPicked] = useState<string | null>(null);
  /** Picked from the By state table: list everyone there, not just the rep chosen on the map. */
  const [pickedAll, setPickedAll] = useState(false);

  // Live: reload the numbers every 2 minutes while the page is on screen, and when you come back to it.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") router.refresh(); };
    const id = window.setInterval(tick, 120_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [router]);

  const team = rep === "all";
  const who = reps.find((r) => r.id === rep);
  const territoryStates = useMemo(() => (team ? [] : who?.states ?? []), [team, who]);
  const tStates = useMemo(() => new Set(territoryStates), [territoryStates]);
  /** state -> reps covering it (two or more = shared). */
  const cover = useMemo(() => {
    const m = new Map<string, Rep[]>();
    for (const r of reps) for (const s of r.states) m.set(s, [...(m.get(s) ?? []), r]);
    return m;
  }, [reps]);
  const shared = useMemo(() => {
    const seen = new Map<string, Rep[]>();
    for (const rs of cover.values()) if (rs.length > 1) seen.set(patternId(rs.map((r) => r.id)), rs);
    return [...seen.entries()];
  }, [cover]);
  const openStates = useMemo(() => AREAS.filter((p) => !cover.has(p.code)).map((p) => p.code), [cover]);
  /** Contacts and companies per state, for what is in view. */
  const counts = useMemo(() => countByState(contacts, companies), [contacts, companies]);
  const maxContacts = useMemo(() => Math.max(1, ...[...counts.values()].map((c) => c.contacts)), [counts]);

  const fromTeam = team ? 0 : contacts.filter((c) => c.owner_id !== rep).length;
  const shown = useMemo(() => (filter === "all" ? contacts : contacts.filter((c) => statusGroup(c.status) === filter)), [contacts, filter]);
  const grouped = useMemo(() => (data ? groupByPlace(data.places, shown) : null), [data, shown]);
  const allGrouped = useMemo(() => (data ? groupByPlace(data.places, contacts) : null), [data, contacts]);

  // Load the map library and the place lists once.
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const [leaflet, g] = await Promise.all([import("leaflet"), loadGeo()]);
        const Lf = (leaflet.default ?? leaflet) as typeof Leaflet;
        (window as unknown as { L: typeof Leaflet }).L = Lf;
        await import("leaflet.heat");
        if (off || !box.current) return;
        lib.current = Lf;
        const m = Lf.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: true, minZoom: 3, maxZoom: 15 }).setView([-9.2, -75.0], 5);
        Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(m);
        // States sit under the dots, whatever order they are drawn in.
        m.createPane("states").style.zIndex = "350";
        // State names sit over the colors but under the dots, and never catch a click.
        const lp = m.createPane("stateLabels");
        lp.style.zIndex = "380";
        lp.style.pointerEvents = "none";
        map.current = m;
        m.on("zoomend", () => setZoom(m.getZoom()));
        setData(g);
      } catch {
        if (!off) setFailed(true);
      }
    })();
    return () => { off = true; map.current?.remove(); map.current = null; };
  }, []);

  // States: every assigned state is always filled with its rep's color, so the map reads as the team's
  // territories at a glance. Picking a rep makes their states stronger with a solid border and fades the
  // others (still colored). Shared states are striped in both colors; states with no rep hatched grey.
  // Clicking a state lists who is in it.
  useEffect(() => {
    const Lf = lib.current, m = map.current;
    if (!Lf || !m || !data) return;
    stateLayer.current?.remove();
    stateLayer.current = Lf.geoJSON(data.states, {
      pane: "states",
      style: (f) => {
        const st = STATE_BY_NAME[(f?.properties as { name?: string })?.name ?? ""];
        if (!st) return { opacity: 0, fillOpacity: 0 };
        const rs = cover.get(st.code) ?? [];
        const sel = picked === st.code ? { color: "#1c1917", weight: 3, opacity: 1 } : {};
        if (!rs.length) {
          // No one assigned yet (Tudela is a two-person team): color the department by how many contacts it has.
          const n = counts.get(st.code)?.contacts ?? 0;
          if (n > 0) return { color: "#ffffff", weight: 1.2, opacity: 0.9, fillColor: densityColor(n, maxContacts), fillOpacity: 0.75, ...sel };
          return { color: "#a8a29e", weight: 1, dashArray: "4 3", opacity: 0.8, fillColor: "url(#open-hatch)", fillOpacity: 0.6, ...sel };
        }
        const fill = rs.length > 1 ? `url(#${patternId(rs.map((r) => r.id))})` : rs[0].color;
        const mineHere = !team && tStates.has(st.code);
        const fillOpacity = team ? STATE_FILL.team : mineHere ? STATE_FILL.picked : STATE_FILL.other;
        const border = mineHere ? { color: "#1c1917", weight: 2.5, opacity: 0.9 } : { color: "#ffffff", weight: 1.2, opacity: 0.9 };
        return { ...border, fillColor: fill, fillOpacity, ...sel };
      },
      onEachFeature: (f, l) => {
        const st = STATE_BY_NAME[(f.properties as { name?: string })?.name ?? ""];
        if (!st) return;
        const rs = cover.get(st.code) ?? [];
        const n = counts.get(st.code) ?? ZERO;
        const whoText = rs.length ? rs.map((r) => first(r.name)).join(" + ") : L("No AE yet", "Sin vendedor");
        l.bindTooltip(`<b>${esc(st.name)}</b> · ${esc(whoText)}<br/>${n.contacts} ${L("contacts", "contactos")} · ${n.companies} ${L("companies", "empresas")}<br/><span style="color:#78716c">${L("Click to see who", "Haz clic para ver quiénes")}</span>`, { sticky: true, direction: "top" });
        l.on("click", () => setPicked(st.code));
      },
    }).addTo(m);
  }, [data, tStates, cover, counts, maxContacts, picked, L, team]);

  // Bold state names over the colors: codes on the country view, full names once zoomed in.
  // With a rep picked, their states' names stay strong and the others fade like their colors.
  useEffect(() => {
    const Lf = lib.current, m = map.current;
    if (!Lf || !m || !data) return;
    labelLayer.current?.remove();
    const g = Lf.layerGroup();
    const size = zoom <= 4 ? 11 : zoom <= 6 ? 13 : 15;
    for (const st of AREAS) {
      const pt = STATE_LABEL_POINT[st.code];
      const text = pt ? stateLabel(st.code, st.name, zoom) : "";
      if (!pt || !text) continue;
      const faded = !team && !tStates.has(st.code);
      Lf.marker(pt, {
        pane: "stateLabels", interactive: false, keyboard: false,
        icon: Lf.divIcon({ className: "state-label", iconSize: [0, 0], html: `<span style="font-size:${size}px;opacity:${faded ? 0.55 : 1}">${esc(text)}</span>` }),
      }).addTo(g);
    }
    g.addTo(m);
    labelLayer.current = g;
  }, [data, zoom, team, tStates]);

  // Frame the zone (or the whole country) when the rep changes.
  useEffect(() => {
    const Lf = lib.current, m = map.current;
    if (!Lf || !m || !data || !stateLayer.current) return;
    const pts: [number, number][] = [];
    if (!team && tStates.size) {
      stateLayer.current.eachLayer((l) => {
        const st = STATE_BY_NAME[((l as Leaflet.GeoJSON).feature as GeoJSON.Feature)?.properties?.name ?? ""];
        // Alaska and Hawaii would zoom the map out to the Pacific: frame the mainland.
        if (st && tStates.has(st.code) && st.code !== "AK" && st.code !== "HI") {
          const b = (l as Leaflet.Polygon).getBounds();
          pts.push([b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]);
        }
      });
    }
    if (team) pts.push([-18.4, -81.4], [-0.1, -68.6]); // all of Peru
    if (!pts.length && allGrouped) allGrouped.places.filter((p) => p.lat > -19 && p.lat < 0.5 && p.lon > -82 && p.lon < -68).forEach((p) => pts.push([p.lat, p.lon]));
    if (pts.length) m.fitBounds(Lf.latLngBounds(pts), { padding: [24, 24], maxZoom: 9 });
    setPicked(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- frame only when the rep or the map changes
  }, [data, rep]);

  // Dots (one per city) or the density glow.
  useEffect(() => {
    const Lf = lib.current, m = map.current;
    if (!Lf || !m || !grouped) return;
    layer.current?.remove();
    const g = Lf.layerGroup();
    if (view === "density") {
      const heat = (Lf as unknown as { heatLayer: (pts: [number, number, number][], o: object) => Leaflet.Layer }).heatLayer(
        grouped.places.flatMap((p) => p.contacts.map(() => [p.lat, p.lon, 1] as [number, number, number])),
        { radius: 32, blur: 24, maxZoom: 9, minOpacity: 0.35, gradient: { 0.2: "#fde68a", 0.5: "#f59e0b", 0.8: "#dc2626", 1: "#7f1d1d" } },
      );
      g.addLayer(heat);
    } else {
      const small = (box.current?.clientWidth ?? 800) < 520;
      for (const p of grouped.places) {
        const top: MapStatus = p.n.client ? "client" : p.n.lead ? "lead" : p.n.prospect ? "prospect" : "other";
        Lf.circleMarker([p.lat, p.lon], {
          radius: small ? Math.min(18, 4 + 2.5 * Math.sqrt(p.total)) : Math.min(30, 7 + 4 * Math.sqrt(p.total)), color: "#fff", weight: small ? 1.5 : 2, fillColor: COLOR[top], fillOpacity: 0.85,
          dashArray: p.stateOnly ? "4 3" : undefined,
        }).bindPopup(popup(p, L, owners, rep), { maxWidth: 260 }).bindTooltip(`${p.city || p.state}: ${p.total}`, { direction: "top", offset: [0, -6] }).addTo(g);
      }
    }
    g.addTo(m);
    layer.current = g;
  }, [grouped, view, rep, owners, L]);

  const fly = (lat: number, lon: number) => { map.current?.flyTo([lat, lon], 10, { duration: 0.8 }); box.current?.scrollIntoView({ behavior: "smooth", block: "center" }); };
  /** Pick a state: frame it on the map and list who is in it. */
  const pickState = (code: string, everyone = false) => {
    setPicked(code);
    setPickedAll(everyone);
    const m = map.current;
    stateLayer.current?.eachLayer((l) => {
      if (m && STATE_BY_NAME[((l as Leaflet.GeoJSON).feature as GeoJSON.Feature)?.properties?.name ?? ""]?.code === code) m.fitBounds((l as Leaflet.Polygon).getBounds(), { padding: [24, 24], maxZoom: 7 });
    });
    box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  useEffect(() => { if (picked) panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [picked]);

  const places = allGrouped?.places ?? [];
  const strong = strongPlaces(places).slice(0, 8);
  const open = openPlaces(places).slice(0, 8);
  const count = (s: MapStatus) => contacts.filter((c) => statusGroup(c.status) === s).length;
  const scopeStates = team ? AREAS.map((p) => p.code) : territoryStates;
  /**
   * One row per state for the By state table: always the whole team (all 51 states), whatever rep is picked
   * on the map. The table has its own filters (region, rep, type), so you can look at the South for everyone.
   */
  const allCounts = useMemo(() => countByState(allContacts, allCompanies), [allContacts, allCompanies]);
  const stateRows = useMemo<StateRow[]>(() => {
    const m = new Map<string, Record<MapStatus, number>>();
    for (const c of allContacts) {
      const st = c.province ?? "";
      if (!st) continue;
      const r = m.get(st) ?? { client: 0, lead: 0, prospect: 0, other: 0 };
      r[statusGroup(c.status)]++;
      m.set(st, r);
    }
    const codes = new Set([...AREAS.map((p) => p.code), ...m.keys(), ...allCounts.keys()]);
    return [...codes].filter((st) => NAME[st] || m.has(st) || allCounts.has(st)).map((st) => {
      const n = m.get(st) ?? { client: 0, lead: 0, prospect: 0, other: 0 };
      const k = allCounts.get(st) ?? ZERO;
      return { st, name: NAME[st] ?? st, region: REGION[st] ?? "", reps: (cover.get(st) ?? []).map((r) => r.id), contacts: k.contacts, companies: k.companies, client: n.client, lead: n.lead, prospect: n.prospect, inside: true };
    });
  }, [allContacts, allCounts, cover]);
  // The table's own filters: they start on every rep and do not follow the rep picked on the map.
  const [sf, setSf] = useState<StateFilters>(() => defaultStateFilters(true));
  const setF = (patch: Partial<StateFilters>) => setSf((f) => ({ ...f, ...patch }));
  const byState = useMemo(() => filterStateRows(stateRows, sf), [stateRows, sf]);
  const totals = useMemo(() => stateTotals(byState), [byState]);
  /** States in view with no contact yet (a company may be there without a named person). */
  const emptyStates = useMemo(() => scopeStates.filter((s) => !(counts.get(s)?.contacts)).sort((a, b) => (NAME[a] ?? a).localeCompare(NAME[b] ?? b)), [scopeStates, counts]);
  const withContacts = scopeStates.length - emptyStates.length;
  // Live snapshot: where we are strongest (contacts and companies per state, in view).
  const presence = useMemo(() => scopeStates.map((s) => ({ st: s, ...(counts.get(s) ?? ZERO) })).filter((r) => r.contacts + r.companies > 0)
    .sort((a, b) => b.contacts - a.contacts || b.companies - a.companies), [scopeStates, counts]);

  const pickedContacts = useMemo(() => (picked ? (pickedAll ? allContacts : contacts).filter((c) => c.province === picked).sort((a, b) => (a.company_name ?? "").localeCompare(b.company_name ?? "") || a.full_name.localeCompare(b.full_name)) : []), [picked, pickedAll, contacts, allContacts]);
  const pickedCompanies = useMemo(() => (picked ? (pickedAll ? allCompanies : companies).filter((c) => c.province === picked).sort((a, b) => a.name.localeCompare(b.name)) : []), [picked, pickedAll, companies, allCompanies]);
  const TYPE: Record<string, string> = { customer: L("Customer", "Cliente"), prospect: L("Prospect", "Prospecto"), former_customer: L("Former customer", "Ex cliente"), supplier: L("Supplier", "Proveedor") };

  const repName = team ? L("Whole team", "Todo el equipo") : who?.name ?? "";
  const FILTERS: { v: Filter; label: string }[] = [
    { v: "all", label: L("All", "Todos") }, { v: "client", label: L("Clients", "Clientes") }, { v: "lead", label: L("Leads", "Lead") }, { v: "prospect", label: L("Prospects", "Prospecto") },
  ];
  const time = new Date(loadedAt).toLocaleTimeString(lang === "it" ? "es-PE" : "en-US", { hour: "numeric", minute: "2-digit" });
  const repsOf = (st: string) => cover.get(st)?.map((x) => <span key={x.id} className="mr-1 inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: x.color }} />{first(x.name)}</span>) ?? <span className="text-muted">{L("no AE", "sin vendedor")}</span>;

  // Downloads: the same rows and filters as on screen.
  const STATUS_LABEL: Record<string, string> = { client: L("Client", "Cliente"), lead: L("Lead", "Lead"), prospect: L("Prospect", "Prospecto"), other: L("Other", "Otro") };
  const repsText = (st: string) => (cover.get(st) ?? []).map((r) => r.name).join(" + ") || L("no AE", "sin vendedor");
  const stateFilterText = (): string[] => {
    const coverName = sf.cover === "none" ? L("no AE yet", "sin vendedor") : sf.cover === "shared" ? L("shared by 2+ AEs", "compartidos por 2+ vendedores") : reps.find((r) => r.id === sf.cover)?.name;
    const has = { client: L("with clients", "con clientes"), lead: L("with leads", "con leads"), prospect: L("with prospects", "con prospectos"), noClient: L("contacts but no client yet", "contactos pero ningún cliente") } as const;
    return [
      sf.q && `${L("State", "Estado")}: "${sf.q}"`,
      sf.region && `${L("Region", "Área")}: ${REGION_LABEL[sf.region]?.[lang] ?? sf.region}`,
      coverName && `${L("AE", "Vend.")}: ${coverName}`,
      sf.has && has[sf.has],
      sf.empty === "show" ? L("empty states shown", "departamentos vacíos incluidos") : sf.empty === "only" ? L("only empty states", "solo departamentos vacíos") : L("empty states hidden", "departamentos vacíos excluidos"),
    ].filter(Boolean) as string[];
  };
  const stateSheet = (rowsIn: StateRow[] = byState, tot = totals) => ({
    name: L("By state", "Por departamento"),
    columns: [{ label: L("State", "Estado") }, { label: L("Code", "Sigla") }, { label: L("Region", "Área") }, { label: L("AE", "Vend.") },
      { label: L("Contacts", "Contactos"), kind: "num" as const }, { label: L("Companies", "Empresas"), kind: "num" as const }, { label: L("Clients", "Clientes"), kind: "num" as const },
      { label: L("Leads", "Lead"), kind: "num" as const }, { label: L("Prospects", "Prospecto"), kind: "num" as const }, { label: L("Client %", "% clientes"), kind: "pct" as const }],
    rows: rowsIn.map((r) => [r.name, r.st, REGION_LABEL[r.region]?.[lang] ?? r.region, repsText(r.st), r.contacts, r.companies, r.client, r.lead, r.prospect, clientPct(r)]),
    totals: [`${L("Total", "Total")} (${tot.states})`, "", "", "", tot.contacts, tot.companies, tot.client, tot.lead, tot.prospect, tot.clientPct],
    charts: [{ type: "bar" as const, values: [6, 7, 8], stacked: true, top: 15, title: L("Top states: clients, leads and prospects", "Departamentos principales: clientes, leads y prospectos") }],
  });
  const fileWho = team ? "team" : first(who?.name ?? "rep");
  const tableRep = reps.find((r) => r.id === sf.cover);
  const stateReport = (): Report => ({ title: `${L("Contacts by state", "Contactos por departamento")} · ${tableRep?.name ?? L("Whole team", "Todo el equipo")}`, file: `map-by-state-${tableRep ? first(tableRep.name) : "team"}`, filters: stateFilterText(), sheets: [stateSheet()] });
  const placeSheet = (name: string, items: MapPlace[]) => ({
    name,
    columns: [{ label: L("City", "Ciudad") }, { label: L("State", "Estado") }, { label: L("Clients", "Clientes"), kind: "num" as const }, { label: L("Leads", "Lead"), kind: "num" as const }, { label: L("Prospects", "Prospecto"), kind: "num" as const }, { label: L("Contacts", "Contactos"), kind: "num" as const }],
    rows: items.map((p) => [p.city || L("(state only)", "(solo departamento)"), p.state, p.n.client, p.n.lead, p.n.prospect, p.total]),
    charts: [{ type: "bar" as const, label: [0, 1], values: [2, 3, 4], stacked: true, title: L("Clients, leads and prospects by city", "Clientes, leads y prospectos por ciudad") }],
  });
  const mapReport = (): Report => {
    // With an AE picked on the map, the download is that AE's report: their states only (demo 17 Dec:
    // Michele's map PDF listed the whole team by state). The whole team keeps the table's own filters.
    const repRows = team ? byState : filterStateRows(stateRows, { ...defaultStateFilters(false), cover: rep });
    const sheets: ReportSheet[] = [
      { name: L("Summary", "Resumen"), columns: [{ label: L("Measure", "Medida") }, { label: L("Value", "Valor"), kind: "num" as const }],
        rows: [[L("Contacts", "Contactos"), contacts.length], [L("Companies", "Empresas"), companies.length], [L("Clients", "Clientes"), count("client")], [L("Leads", "Lead"), count("lead")], [L("Prospects", "Prospecto"), count("prospect")],
          [L("States with contacts", "Departamentos con contactos"), withContacts], [L("States in view", "Departamentos a la vista"), scopeStates.length]] as (string | number)[][] },
      team ? stateSheet() : stateSheet(repRows, stateTotals(repRows)),
      placeSheet(L("Cities with clients", "Ciudades con clientes"), strongPlaces(places)),
      placeSheet(L("Push next", "Por impulsar"), openPlaces(places)),
      { name: L("States with no contacts", "Departamentos sin contactos"), columns: [{ label: L("State", "Estado") }, { label: L("AE", "Vend.") }, { label: L("Companies", "Empresas"), kind: "num" as const }],
        rows: emptyStates.map((st) => [NAME[st] ?? st, repsText(st), counts.get(st)?.companies ?? 0]), charts: false },
    ];
    if (picked) {
      sheets.push({ name: `${L("Contacts in", "Contactos en")} ${picked}`, columns: [{ label: L("Name", "Nombre") }, { label: L("Company", "Empresa") }, { label: L("City", "Ciudad") }, { label: L("Status", "Estado") }, { label: L("Added by", "Agregado por") }],
        rows: pickedContacts.map((c) => [c.full_name, c.company_name ?? "", c.city ?? "", STATUS_LABEL[statusGroup(c.status)], owners[c.owner_id ?? ""] ?? ""]) });
      sheets.push({ name: `${L("Companies in", "Empresas en")} ${picked}`, columns: [{ label: L("Company", "Empresa") }, { label: L("City", "Ciudad") }, { label: L("Type", "Tipo") }],
        rows: pickedCompanies.map((c) => [c.name, c.city ?? "", TYPE[c.account_type ?? ""] ?? ""]) });
    }
    return { title: `${L("Territory map", "Mapa de zonas")} · ${repName}`, file: `map-${fileWho}`, filters: [...(team ? stateFilterText() : [`${L("AE", "Vend.")}: ${repName}`]), ...(filter !== "all" ? [`${L("Dots", "Puntos")}: ${FILTERS.find((x) => x.v === filter)?.label}`] : [])], sheets };
  };

  return (
    <div className="space-y-4">
      {/* Stripes for shared states and the hatch for open states (used by the map's fill). */}
      <svg width="0" height="0" className="absolute" aria-hidden>
        <defs>
          {shared.map(([id, rs]) => (
            <pattern key={id} id={id} patternUnits="userSpaceOnUse" width={8 * rs.length} height="8" patternTransform="rotate(45)">
              {rs.map((r, i) => <rect key={r.id} x={8 * i} width="8" height="8" fill={r.color} />)}
            </pattern>
          ))}
          <pattern id="open-hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#fafaf9" /><rect width="1.5" height="6" fill="#a8a29e" />
          </pattern>
        </defs>
      </svg>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{L("Territory map", "Mapa de zonas")}</h1>
          <DownloadReport lang={lang} make={mapReport} big label={L("Download map data", "Descargar datos del mapa")} />
        </div>
        <p className="text-sm text-muted">
          {repName}
          {!team && who && ` · ${who.states.length ? `${who.states.length} ${L("states", "departamentos")}: ${who.states.join(", ")}` : L("no states yet", "ningún departamento")}`}
          {team && ` · ${L(`${withContacts} departments with contacts`, `${withContacts} departamentos con contactos`)}`}
        </p>
        {fromTeam > 0 && <p className="text-xs text-muted">{L(`Includes ${fromTeam} contacts colleagues added in this zone`, `Incluye ${fromTeam} contactos agregados por colegas en esta zona`)}</p>}
      </div>

      {/* Whose zone: the whole team or one rep. The number of states matches the Territories page. */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label={L("Whose territory", "Zona de")}>
        <RepChip active={team} onClick={() => router.push("/map?rep=all")} label={L("Whole team", "Todo el equipo")} icon={<Users size={14} />} />
        {reps.map((r) => (
          <RepChip key={r.id} active={rep === r.id} onClick={() => router.push(`/map?rep=${r.id}`)} color={r.color}
            label={`${r.id === meId ? L("Me", "Yo") : first(r.name)}`} sub={r.states.length ? `${r.states.length} ${L("states", "departamentos")}` : L("no states", "ningún departamento")} />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-line bg-white p-0.5 text-sm">
          <button type="button" onClick={() => setView("dots")} className={clsx("flex items-center gap-1 rounded-md px-2.5 py-1.5", view === "dots" ? "bg-ink font-medium text-white" : "text-stone-600")}><MapPin size={14} /> {L("Contacts", "Contactos")}</button>
          <button type="button" onClick={() => setView("density")} className={clsx("flex items-center gap-1 rounded-md px-2.5 py-1.5", view === "density" ? "bg-ink font-medium text-white" : "text-stone-600")}><Flame size={14} /> {L("Density", "Densidad")}</button>
        </div>
        <div className="flex rounded-lg border border-line bg-white p-0.5 text-sm">
          {FILTERS.map((f) => (
            <button key={f.v} type="button" onClick={() => setFilter(f.v)} className={clsx("rounded-md px-2.5 py-1.5", filter === f.v ? "bg-ink font-medium text-white" : "text-stone-600")}>{f.label}</button>
          ))}
        </div>
        {(rep !== defaultRep || filter !== "all" || picked) && <ClearFilters lang={lang} onClick={() => { setFilter("all"); setPicked(null); if (rep !== defaultRep) router.push("/map"); }} />}
        <span className="text-xs text-muted">{L("Click a state to see who is in it.", "Haz clic en un departamento para ver quién está.")}</span>
      </div>

      <div className="relative isolate z-0 overflow-hidden rounded-2xl border border-line bg-stone-100">
        <div ref={box} className="h-[58vh] min-h-[320px] w-full md:h-[560px]" />
        {!data && !failed && <p className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> {L("Loading the map…", "Cargando el mapa…")}</p>}
        {failed && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted">{L("The map couldn't load. Check your connection and reload the page.", "El mapa no cargó. Revisa la conexión y recarga la página.")}</p>}
        <div className="pointer-events-none absolute bottom-2 left-2 right-2 z-[500] flex flex-wrap gap-x-3 gap-y-1 justify-self-start rounded-lg bg-white/90 px-2.5 py-1.5 text-xs shadow-sm sm:right-auto">
          {view === "dots" ? (["client", "lead", "prospect"] as const).map((s) => (
            <span key={s} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR[s] }} />{FILTERS.find((f) => f.v === s)!.label}</span>
          )) : <span className="flex items-center gap-1.5">{L("Few", "Pocos")}<span className="h-2 w-16 rounded-full" style={{ background: "linear-gradient(90deg,#fde68a,#f59e0b,#dc2626,#7f1d1d)" }} />{L("Many", "Muchos")}</span>}
          {reps.filter((r) => r.states.length).map((r) => <span key={r.id} className={clsx("flex items-center gap-1", !team && r.id === rep && "font-semibold")}><span className="h-2.5 w-3.5 rounded-sm" style={{ background: r.color, opacity: team || r.id === rep ? 1 : 0.5 }} />{first(r.name)}</span>)}
          {shared.map(([id, rs]) => <span key={id} className="flex items-center gap-1"><svg width="12" height="10" className="rounded-sm"><rect width="12" height="10" fill={`url(#${id})`} /></svg>{rs.map((r) => first(r.name)).join(" + ")} ({L("shared", "compartido")})</span>)}
          {withContacts > 0 && <span className="flex items-center gap-1.5">{L("Contacts", "Contactos")}<span className="h-2 w-14 rounded-full" style={{ background: "linear-gradient(90deg,#cdeeee,#5fc2c4,#0b717a)" }} /></span>}
          {openStates.length > 0 && <span className="flex items-center gap-1"><svg width="12" height="10"><rect width="12" height="10" fill="url(#open-hatch)" stroke="#a8a29e" strokeDasharray="2 1" /></svg>{L("No contacts yet", "Sin contactos")}</span>}
        </div>
      </div>

      {/* Who is in the picked state: every number on this page can be checked here. */}
      {picked && (
        <div ref={panel}>
          <Card
            title={<span className="flex flex-wrap items-center gap-x-2 gap-y-1"><MapPin size={15} className="text-brand-700" /> {NAME[picked] ?? picked} <span className="text-xs font-normal">{repsOf(picked)}</span></span>}
            action={<CloseX small onClick={() => setPicked(null)} />}
          >
            {!team && !pickedAll && !tStates.has(picked) && <p className="mb-2 text-xs text-muted">{L(`Outside ${first(who?.name ?? "")}'s states: only what they added here is shown. Pick "Whole team" to see everyone.`, `Fuera de los departamentos de ${first(who?.name ?? "")}: solo se ve lo que agregó aquí. Elige "Todo el equipo" para ver todo.`)}</p>}
            <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted"><Users size={13} /> {pickedContacts.length} {L("contacts", "contactos")}</p>
                {pickedContacts.length ? (
                  <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
                    {pickedContacts.map((c) => (
                      <li key={c.id} className="flex items-center gap-2 py-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: COLOR[statusGroup(c.status)] }} />
                        <Link href={`/contacts/${c.id}`} className="min-w-0 truncate hover:text-brand-700">{c.full_name || "—"}{c.company_name && <span className="text-muted"> · {c.company_name}</span>}</Link>
                        <span className="ml-auto shrink-0 text-xs text-muted">{first(owners[c.owner_id] ?? "")}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted">{L("No contacts here yet.", "Aún ningún contacto aquí.")}</p>}
              </div>
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted"><Building2 size={13} /> {pickedCompanies.length} {L("companies", "empresas")}</p>
                {pickedCompanies.length ? (
                  <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
                    {pickedCompanies.map((c) => (
                      <li key={c.id} className="flex items-center gap-2 py-1.5">
                        <Link href={`/companies/${c.id}`} className="min-w-0 truncate hover:text-brand-700">{c.name}{c.city && <span className="text-muted"> · {c.city}</span>}</Link>
                        <span className="ml-auto shrink-0 text-xs text-muted">{TYPE[c.account_type ?? ""] ?? ""}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted">{L("No companies here yet.", "Aún ninguna empresa aquí.")}</p>}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Live snapshot: refreshes by itself as contacts and companies change. */}
      <section className="rounded-2xl border border-line bg-white p-4 sm:p-5">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Activity size={15} className="text-brand-700" /> {L("Where we are strongest", "Dónde somos más fuertes")} · {repName}</h2>
          <span className="flex items-center gap-1.5 text-xs text-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />{L(`Live · updated ${time}`, `En tiempo real · actualizado a las ${time}`)}</span>
        </header>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 [&>*]:min-w-0">
          <Stat label={L("Contacts", "Contactos")} value={contacts.length} />
          <Stat label={L("Companies", "Empresas")} value={companies.length} />
          <Stat label={L("Clients", "Clientes")} value={count("client")} color={COLOR.client} />
          <Stat label={L("Leads", "Lead")} value={count("lead")} color={COLOR.lead} />
          <Stat label={L("Prospects", "Prospecto")} value={count("prospect")} color={COLOR.prospect} />
          <Stat label={L("States with contacts", "Departamentos con contactos")} value={withContacts} suffix={`/ ${scopeStates.length}`} />
        </div>
        {presence.length > 0 && (
          <ul className="mt-4 space-y-1.5 text-sm">
            {presence.slice(0, 6).map((r) => (
              <li key={r.st}>
                <button type="button" onClick={() => pickState(r.st)} className="grid w-full grid-cols-[7.5rem_1fr_auto] items-center gap-2 text-left hover:text-brand-700 sm:grid-cols-[10rem_1fr_auto]">
                  <span className="truncate">{NAME[r.st]}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-stone-100"><span className="block h-full rounded-full bg-brand-600" style={{ width: `${Math.max(3, (r.contacts / Math.max(1, presence[0].contacts)) * 100)}%` }} /></span>
                  <span className="tabular text-xs text-muted">{r.contacts} {L("contacts", "contactos")} · {r.companies} {L("companies", "empresas")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">
          {L("A contact counts in its company's state (where the company is), else in its own state.", "Un contacto cuenta en el departamento de su empresa (donde tiene sede), si no en el suyo.")}
          {!team && ` ${L(`Whole CRM: ${allContacts.length} contacts, ${allCompanies.length} companies.`, `Todo el CRM: ${allContacts.length} contactos, ${allCompanies.length} empresas.`)}`}
        </p>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <Card title={<span className="flex items-center gap-1.5"><TrendingUp size={15} className="text-emerald-700" /> {L("Cities with clients", "Ciudades con clientes")}</span>}>
          {strong.length ? <PlaceList items={strong} onPick={fly} L={L} /> : <p className="text-sm text-muted">{L("No clients on the map yet.", "Aún ningún cliente en el mapa.")}</p>}
        </Card>
        <Card title={<span className="flex items-center gap-1.5"><Target size={15} className="text-orange-700" /> {L("Push next: interest, no client yet", "Por impulsar: interés, ningún cliente")}</span>}>
          {open.length ? <PlaceList items={open} onPick={fly} L={L} /> : <p className="text-sm text-muted">{L("Every city with leads already has a client.", "Cada ciudad con leads ya tiene un cliente.")}</p>}
        </Card>
        <Card title={<span className="flex items-center gap-1.5"><MapPin size={15} className="text-stone-600" /> {L(`States with no contacts yet (${emptyStates.length})`, `Departamentos aún sin contactos (${emptyStates.length})`)}</span>}>
          {emptyStates.length ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {emptyStates.map((s) => {
                  const nCo = counts.get(s)?.companies ?? 0;
                  return (
                    <button key={s} type="button" onClick={() => pickState(s)} title={`${NAME[s]} · ${cover.get(s)?.map((r) => first(r.name)).join(" + ") ?? L("no AE", "sin vendedor")}${nCo ? ` · ${nCo} ${L("companies", "empresas")}` : ""}`}
                      className="flex items-center gap-1 rounded-full border border-line bg-white px-2 py-0.5 text-xs hover:border-stone-400">
                      {(cover.get(s) ?? []).map((r) => <span key={r.id} className="h-2 w-2 rounded-full" style={{ background: r.color }} />)}
                      {s}{nCo > 0 && <span className="text-muted">· {nCo} {L("co.", "emp.")}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-muted">{L("No named person here yet. We may still sell here through a national distributor.", "Aún nadie aquí. Igual podríamos vender aquí con envíos o un distribuidor.")}</p>
            </>
          ) : <p className="text-sm text-muted">{L("Every state here has at least one contact.", "Cada departamento aquí tiene al menos un contacto.")}</p>}
        </Card>
      </div>

      <Card title={L("By state", "Por departamento")} action={<DownloadReport lang={lang} make={stateReport} />}>
        {/* Filters: play with the numbers; totals follow what is shown. */}
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <input type="search" value={sf.q} onChange={(e) => setF({ q: e.target.value })} placeholder={L("Find a state", "Buscar un departamento")} aria-label={L("Find a state", "Buscar un departamento")}
            className="w-36 rounded-lg border border-line bg-white px-2.5 py-1.5" />
          <select value={sf.region} onChange={(e) => setF({ region: e.target.value })} aria-label={L("Region", "Área")} className="rounded-lg border border-line bg-white px-2 py-1.5">
            <option value="">{L("All regions", "Todas las áreas")}</option>
            {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]?.[lang] ?? r}</option>)}
          </select>
          <select value={sf.cover} onChange={(e) => setF({ cover: e.target.value })} aria-label={L("AE", "Vend.")} className="rounded-lg border border-line bg-white px-2 py-1.5">
            <option value="">{L("Any AE", "Cualquier vendedor")}</option>
            {reps.filter((r) => r.states.length).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value="shared">{L("Shared by 2+ AEs", "Compartidos por 2+ vendedores")}</option>
            <option value="none">{L("No AE yet", "Sin vendedor")}</option>
          </select>
          <select value={sf.has} onChange={(e) => setF({ has: e.target.value as StateFilters["has"] })} aria-label={L("Type", "Tipo")} className="rounded-lg border border-line bg-white px-2 py-1.5">
            <option value="">{L("Any type", "Cualquier tipo")}</option>
            <option value="client">{L("With clients", "Con clientes")}</option>
            <option value="lead">{L("With leads", "Con leads")}</option>
            <option value="prospect">{L("With prospects", "Con prospectos")}</option>
            <option value="noClient">{L("Contacts but no client yet", "Contactos pero ningún cliente")}</option>
          </select>
          <select value={sf.empty} onChange={(e) => setF({ empty: e.target.value as StateFilters["empty"] })} aria-label={L("Empty states", "Departamentos vacíos")} className="rounded-lg border border-line bg-white px-2 py-1.5">
            <option value="hide">{L("Hide empty states", "Ocultar departamentos vacíos")}</option>
            <option value="show">{L("Show empty states", "Mostrar departamentos vacíos")}</option>
            <option value="only">{L("Only empty states", "Solo departamentos vacíos")}</option>
          </select>
          {!isDefaultStateFilters(sf, true) && <ClearFilters lang={lang} onClick={() => setSf(defaultStateFilters(true))} />}
        </div>
        <p className="-mt-1 mb-3 text-xs text-muted">{tableRep
          ? L(`Showing ${first(tableRep.name)}'s states only. Pick "Any Account Executive" to see everyone.`, `Solo los departamentos de ${first(tableRep.name)}. Elige "Cualquier vendedor" para ver todos.`)
          : L("Every Account Executive's states and contacts. This table has its own filters: the Account Executive picked on the map above doesn't change it.", "Departamentos y contactos de todos los vendedores. Esta tabla tiene sus propios filtros: el vendedor elegido en el mapa no la cambia.")}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <SortTh k="name" f={sf} set={setF} className="py-1.5 pr-2">{L("State", "Estado")}</SortTh>
                <th className="px-2 font-medium">{L("AE", "Vend.")}</th>
                <SortTh k="contacts" f={sf} set={setF} right>{L("Contacts", "Contactos")}</SortTh>
                <SortTh k="companies" f={sf} set={setF} right>{L("Companies", "Empresas")}</SortTh>
                <SortTh k="client" f={sf} set={setF} right>{L("Clients", "Clientes")}</SortTh>
                <SortTh k="lead" f={sf} set={setF} right>{L("Leads", "Lead")}</SortTh>
                <SortTh k="prospect" f={sf} set={setF} right>{L("Prospects", "Prospecto")}</SortTh>
                <SortTh k="clientPct" f={sf} set={setF} right title={L("Share of contacts that are clients", "Porcentaje de contactos que son clientes")}>{L("Client %", "% clientes")}</SortTh>
              </tr>
            </thead>
            <tbody className="tabular divide-y divide-line">
              {byState.map((r) => {
                const pct = clientPct(r);
                return (
                  <tr key={r.st} className={clsx(picked === r.st && "bg-stone-50")}>
                    <td className="py-1.5 pr-2">
                      <button type="button" onClick={() => pickState(r.st, true)} className="text-left hover:text-brand-700 hover:underline">{r.name}</button>
                    </td>
                    <td className="px-2 text-xs">{repsOf(r.st)}</td>
                    <td className={clsx("px-2 text-right font-medium", !r.contacts && "text-orange-700")}>{r.contacts || L("none yet", "ninguno")}</td>
                    <td className="px-2 text-right">{r.companies || "·"}</td>
                    <td className="px-2 text-right">{r.client || "·"}</td>
                    <td className="px-2 text-right">{r.lead || "·"}</td>
                    <td className="px-2 text-right">{r.prospect || "·"}</td>
                    <td className="pl-2 text-right text-muted">{pct === null ? "·" : `${pct}%`}</td>
                  </tr>
                );
              })}
              {!byState.length && <tr><td colSpan={8} className="py-3 text-center text-muted">{L("No state matches these filters.", "Ningún departamento coincide con los filtros.")}</td></tr>}
            </tbody>
            {byState.length > 0 && (
              <tfoot className="tabular border-t-2 border-line font-semibold">
                <tr>
                  <td className="py-1.5 pr-2">{L("Total", "Total")} <span className="font-normal text-muted">({totals.states} {totals.states === 1 ? L("state", "departamento") : L("states", "departamentos")})</span></td>
                  <td />
                  <td className="px-2 text-right">{totals.contacts}</td>
                  <td className="px-2 text-right">{totals.companies}</td>
                  <td className="px-2 text-right">{totals.client}</td>
                  <td className="px-2 text-right">{totals.lead}</td>
                  <td className="px-2 text-right">{totals.prospect}</td>
                  <td className="pl-2 text-right">{totals.clientPct === null ? "·" : `${totals.clientPct}%`}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">{L("Clients, leads and prospects are contacts by status. Click a column to sort, a state to see the names.", "Clientes, leads y prospectos son contactos por departamento. Haz clic en una columna para ordenar, en un departamento para ver los nombres.")}</p>
        {allGrouped && allGrouped.unplaced.length > 0 && (
          <p className="mt-1 text-xs text-muted">{allGrouped.unplaced.length === 1 ? L("1 contact has no state (nor has its company), so it is not on the map.", "1 contacto sin departamento (ni su empresa) no está en el mapa.") : L(`${allGrouped.unplaced.length} contacts have no state (nor has their company), so they are not on the map.`, `${allGrouped.unplaced.length} contactos sin departamento (ni su empresa) no están en el mapa.`)}</p>
        )}
        {manager && <p className="mt-2 text-xs text-muted">{L("Each Account Executive's zone is exactly the states given to them on the Territories page.", "La zona de cada vendedor es exactamente el conjunto de departamentos asignados en la página Zonas.")} <Link href="/territories" className="text-brand-700 hover:underline">{L("Change territories", "Editar zonas")}</Link></p>}
      </Card>
    </div>
  );
}

function SortTh({ k, f, set, right, className, title, children }: { k: StateSortKey; f: StateFilters; set: (p: Partial<StateFilters>) => void; right?: boolean; className?: string; title?: string; children: ReactNode }) {
  const on = f.sort === k;
  return (
    <th className={clsx("font-medium", right ? "px-2 text-right" : "", className)} aria-sort={on ? (f.dir === "asc" ? "ascending" : "descending") : "none"} title={title}>
      <button type="button" onClick={() => set(nextSort(f, k))} className={clsx("inline-flex items-center gap-0.5 hover:text-ink", on && "text-ink")}>
        {children}<span aria-hidden className={clsx("text-[10px]", !on && "opacity-30")}>{on && f.dir === "asc" ? "▲" : "▼"}</span>
      </button>
    </th>
  );
}

function RepChip({ active, onClick, label, sub, color, icon }: { active: boolean; onClick: () => void; label: string; sub?: string; color?: string; icon?: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick}
      className={clsx("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm", active ? "border-ink bg-ink text-white" : "border-line bg-white text-stone-700 hover:border-stone-400")}>
      {color && <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white" style={{ background: color }} />}
      {icon}
      <span className="font-medium">{label}</span>
      {sub && <span className={clsx("text-xs", active ? "text-white/70" : "text-muted")}>{sub}</span>}
    </button>
  );
}

function Stat({ label, value, color, suffix }: { label: string; value: number; color?: string; suffix?: string }) {
  return (
    <div className="rounded-xl bg-stone-50 px-3 py-2.5">
      <p className="flex items-center gap-1.5 truncate text-xs text-muted">{color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}{label}</p>
      <p className="tabular text-2xl font-semibold">{value}{suffix && <span className="ml-1 text-sm font-normal text-muted">{suffix}</span>}</p>
    </div>
  );
}

function PlaceList({ items, onPick, L }: { items: MapPlace[]; onPick: (lat: number, lon: number) => void; L: (en: string, it: string) => string }) {
  return (
    <ul className="divide-y divide-line text-sm">
      {items.map((p) => (
        <li key={p.key}>
          <button type="button" onClick={() => onPick(p.lat, p.lon)} className="flex w-full items-center justify-between gap-2 py-2 text-left hover:text-brand-700">
            <span className="min-w-0 truncate">{p.city || L("Somewhere in", "En algún lugar de")}{p.city ? ", " : " "}{p.state}</span>
            <span className="tabular flex shrink-0 gap-2 text-xs text-muted">
              {p.n.client > 0 && <span style={{ color: COLOR.client }}>{p.n.client} {p.n.client === 1 ? L("client", "cliente") : L("clients", "clientes")}</span>}
              {p.n.lead > 0 && <span style={{ color: COLOR.lead }}>{p.n.lead} {p.n.lead === 1 ? L("lead", "leads") : L("leads", "leads")}</span>}
              {p.n.prospect > 0 && <span style={{ color: COLOR.prospect }}>{p.n.prospect} {L("prosp.", "prosp.")}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The bubble that opens on a city: counts, then the people (linked). */
function popup(p: MapPlace, L: (en: string, it: string) => string, owners: Record<string, string>, rep: string): string {
  const counts = ([["client", L("clients", "clientes")], ["lead", L("leads", "leads")], ["prospect", L("prospects", "prospecto")]] as const)
    .filter(([s]) => p.n[s]).map(([s, l]) => `<span style="color:${COLOR[s]}">${p.n[s]} ${l}</span>`).join(" · ");
  const order: Record<MapStatus, number> = { client: 0, lead: 1, prospect: 2, other: 3 };
  const people = [...p.contacts].sort((a, b) => order[statusGroup(a.status)] - order[statusGroup(b.status)]).slice(0, 12).map((c) =>
    `<li style="margin:2px 0"><span style="display:inline-block;width:8px;height:8px;border-radius:9px;background:${COLOR[statusGroup(c.status)]};margin-right:5px"></span><a href="/contacts/${c.id}">${esc(c.full_name || "—")}</a>${c.company_name ? ` <span style="color:#78716c">· ${esc(c.company_name)}</span>` : ""}${rep === "all" || c.owner_id !== rep ? ` <span style="color:#a8a29e">(${rep === "all" ? "" : L("added by ", "agregado por ")}${esc((owners[c.owner_id] ?? "").split(" ")[0])})</span>` : ""}</li>`,
  ).join("");
  const more = p.contacts.length > 12 ? `<a href="/contacts?province=${p.state}">${L(`+${p.contacts.length - 12} more`, `+${p.contacts.length - 12} más`)}</a>` : "";
  const title = p.city ? `${esc(p.city)}, ${p.state}` : `${p.state} ${L("(city not set)", "(falta la ciudad)")}`;
  return `<div style="font:13px/1.35 system-ui,sans-serif"><strong>${title}</strong><div style="margin:2px 0 4px">${counts}</div><ul style="margin:0;padding:0;list-style:none">${people}</ul>${more}</div>`;
}
