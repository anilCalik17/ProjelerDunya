// Proje haritası sunucusu: veriyi her istekte docs/ içindeki Excel'lerden okur.
import http from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { geoArea, geoCentroid } from "d3";
import { feature } from "topojson-client";

const require = createRequire(import.meta.url);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DOCS = process.env.DOCS_DIR || path.join(ROOT, "docs");
const PORT = Number(process.env.PORT) || 3000;

/* ---------- Excel ---------- */
// Her gruptan en son değiştirilen dosya okunur; "(11)" gibi ekler sorun olmaz.
// Sütun sırası sabittir, satır sayısı serbesttir. Para sütunları hiç okunmaz.
const GROUPS = [
  { re: /^EST_ALL_EUR.*\.xlsx$/i, kind: "est" },
  { re: /^EST_ALL_USD.*\.xlsx$/i, kind: "est" },
  { re: /^projeler eur ulkeler.*\.xlsx$/i, kind: "list" },
  { re: /^projeler usd ulkeler.*\.xlsx$/i, kind: "list" },
];
const cache = new Map(); // dosya yolu -> { key, rows }

const text = v => {
  if (v && typeof v === "object") v = v.richText ? v.richText.map(t => t.text).join("") : v.result ?? v.text;
  return v == null ? "" : String(v).trim();
};
const STATUS = { ongoing: "Ongoing", "devam ediyor": "Ongoing", completed: "Completed", "tamamlandı": "Completed" };
const status = v => STATUS[v.toLowerCase()] || STATUS[v.toLocaleLowerCase("tr")] || "";

async function readRows(file) {
  const s = await stat(file), key = `${s.mtimeMs}:${s.size}`, hit = cache.get(file);
  if (hit?.key === key) return hit.rows;
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const rows = [];
    wb.worksheets[0]?.eachRow(r => rows.push([1, 2, 3, 4].map(i => text(r.getCell(i).value))));
    cache.set(file, { key, rows });
    return rows;
  } catch (e) {
    // dosya o anda kaydediliyor olabilir: son okunan hali kullan, sonraki istekte yeniden dene
    console.warn(`Okunamadı: ${path.basename(file)} (${e.message})`);
    return hit?.rows || [];
  }
}

async function newest(names, re) {
  const found = await Promise.all(names.filter(n => re.test(n)).map(async n => {
    const file = path.join(DOCS, n);
    return { file, time: (await stat(file)).mtimeMs };
  }));
  return found.sort((a, b) => b.time - a.time)[0]?.file;
}

/* ---------- ülkeler ---------- */
const countries = require("i18n-iso-countries");
countries.registerLocale(require("i18n-iso-countries/langs/tr.json"));
countries.registerLocale(require("i18n-iso-countries/langs/en.json"));
const topo = require("world-atlas/countries-50m.json");
const shapes = feature(topo, topo.objects.countries).features;
const ALIAS = { "kosova": "Kosovo", "kosovo": "Kosovo" };
// elle ayarlanmış işaret konumları; listede olmayan ülkenin konumu haritadan hesaplanır
const PLACE = {
  Turkey: [34.5, 39], Turkmenistan: [58.5, 39.2], Iraq: [43.7, 33], Uzbekistan: [65, 41.5], Georgia: [43.5, 42.1],
  Libya: [17.5, 27.5], Senegal: [-14.8, 14.5], Angola: [17.5, -12], Yemen: [47.5, 15.6], Poland: [19.3, 52],
  Kosovo: [21, 42.6], Romania: [25, 45.9], Afghanistan: [66, 34], Malawi: [34.2, -13.3], Hungary: [19.3, 47.1],
};

function locate(name) {
  const lower = name.toLocaleLowerCase("tr");
  const code = countries.getAlpha2Code(name, "tr") || countries.getAlpha2Code(name, "en");
  const num = code && countries.alpha2ToNumeric(code);
  const shape = shapes.find(f => f.properties.name === ALIAS[lower])
    || (num && shapes.find(f => f.id === num))
    || shapes.find(f => f.properties.name.toLowerCase() === name.toLowerCase());
  if (!shape) return null;
  const map = shape.properties.name;
  let at = PLACE[map];
  if (!at) { // denizaşırı topraklar merkezi kaydırmasın diye en büyük parça
    const g = shape.geometry;
    const parts = g.type === "MultiPolygon" ? g.coordinates.map(c => ({ type: "Polygon", coordinates: c })) : [g];
    at = geoCentroid(parts.sort((a, b) => geoArea(b) - geoArea(a))[0]);
  }
  return [map, at[0], at[1]];
}

/* ---------- veri ---------- */
async function loadData() {
  let names = [];
  try { names = (await readdir(DOCS)).filter(n => !n.startsWith("~$")); } catch { /* klasör yoksa boş dünya */ }
  const est = new Map(), list = new Map();
  for (const g of GROUPS) {
    const file = await newest(names, g.re);
    if (!file) continue;
    for (const [code, b, c, d] of await readRows(file)) {
      if (!code) continue;
      // EST: kod, ad, durum, ülke   |   ülke listesi: kod, durum, ülke
      const row = g.kind === "est" ? { name: b, status: status(c), country: d } : { status: status(b), country: c };
      if (!row.status || !row.country) continue; // başlık, toplam ve boş satırlar
      const into = g.kind === "est" ? est : list;
      if (!into.has(code)) into.set(code, row);
    }
  }
  // yalnızca tanımı (adı) olan projeler; durum ve ülke EST dosyasından gelir
  const projects = [...est].filter(([, p]) => p.name).map(([code, p]) => ({ code, ...p }))
    .sort((a, b) => a.code.localeCompare(b.code));
  const geo = {}, unknown = [];
  for (const name of new Set(projects.map(p => p.country))) {
    const g = locate(name);
    if (g) geo[name] = g; else unknown.push(name);
  }
  return { projects, geo, unknown };
}

/* ---------- HTTP ---------- */
const FILES = {
  "/": "public/ekran.html",
  "/dashboard": "public/dashboard.html",
  "/common.js": "public/common.js",
  "/vendor/d3.js": "node_modules/d3/dist/d3.min.js",
  "/vendor/topojson.js": "node_modules/topojson-client/dist/topojson-client.min.js",
  "/vendor/world.json": "node_modules/world-atlas/countries-50m.json",
};
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
let warned = "";

http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];
  const send = (code, type, body) => {
    res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
    res.end(body);
  };
  try {
    if (url === "/api/data") {
      const data = await loadData();
      if (String(data.unknown) !== warned && data.unknown.length) console.warn("Haritada bulunamayan ülke:", data.unknown.join(", "));
      warned = String(data.unknown);
      return send(200, "application/json", JSON.stringify(data));
    }
    const file = FILES[url];
    if (!file) return send(404, "text/plain", "Bulunamadı");
    send(200, TYPES[path.extname(file)], await readFile(path.join(ROOT, file)));
  } catch (e) {
    console.error(e);
    send(500, "text/plain", "Sunucu hatası");
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Ofis ekranı : http://localhost:${PORT}/\nDashboard   : http://localhost:${PORT}/dashboard`);
});
