#!/usr/bin/env node
// Tudela Draws CRM: sube solos los Excel / CSV de ventas de una carpeta (Google Drive, OneDrive, Dropbox).
// Solo sube los archivos nuevos o que cambiaron desde la última vez; el CRM además nunca duplica una venta.
//
//   node ventas-sync.mjs --url https://<crm> --key <clave> --folder "C:\Users\Maria\Google Drive\Ventas"
//   ... --watch            sigue mirando la carpeta (revisa cada 60 s)
//
// También se puede usar un archivo config.json al lado de este script: {"url": "...", "key": "...", "folder": "..."}
// Necesita Node.js 18 o más nuevo. No usa librerías externas.
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] == null ? true : all[i + 1]]] : acc), []));
const cfgFile = path.join(here, "config.json");
const cfg = existsSync(cfgFile) ? JSON.parse(await readFile(cfgFile, "utf8")) : {};
const url = String(args.url ?? cfg.url ?? process.env.CRM_URL ?? "").replace(/\/$/, "");
const key = String(args.key ?? cfg.key ?? process.env.CRM_SYNC_KEY ?? "");
const folder = String(args.folder ?? cfg.folder ?? process.env.VENTAS_FOLDER ?? "");
const watch = !!(args.watch ?? cfg.watch);
if (!url || !key || !folder) {
  console.error("Falta --url, --key o --folder (o config.json). Ver README.md.");
  process.exit(1);
}
const stateFile = path.join(here, ".ventas-sync-state.json");
const state = existsSync(stateFile) ? JSON.parse(await readFile(stateFile, "utf8")) : {};

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name.startsWith("~$")) continue; // ocultos y temporales de Excel
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.(xlsx|csv)$/i.test(e.name)) yield p;
  }
}

async function once() {
  let sent = 0;
  for await (const p of files(folder)) {
    const s = await stat(p);
    const stamp = `${s.size}-${Math.round(s.mtimeMs)}`;
    if (state[p] === stamp) continue;
    if (Date.now() - s.mtimeMs < 15000) continue; // todavía se está guardando o sincronizando
    const name = path.basename(p);
    try {
      const res = await fetch(`${url}/api/sales-import?file=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "x-sync-key": key, "content-type": name.toLowerCase().endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
        body: await readFile(p),
      });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.ok) {
        state[p] = stamp;
        sent++;
        console.log(`${new Date().toLocaleString()}  ${name}: ${out.saved} ventas nuevas, ${out.duplicates} ya estaban, ${out.new_contacts} clientes nuevos`);
      } else {
        console.error(`${new Date().toLocaleString()}  ${name}: no se cargó (${out.error ?? res.status})`);
        if (res.status === 401) process.exit(2);
        if (res.status === 422 || res.status === 400) state[p] = stamp; // archivo que no es de ventas: no reintentar
      }
    } catch (e) {
      console.error(`${name}: sin conexión (${e.message}). Se reintenta en la próxima vuelta.`);
    }
  }
  await writeFile(stateFile, JSON.stringify(state, null, 1));
  return sent;
}

await once();
if (watch) {
  console.log(`Mirando ${folder} cada 60 s. Ctrl+C para salir.`);
  setInterval(() => once().catch((e) => console.error(e.message)), 60000);
}
