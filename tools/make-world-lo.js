// public/vendor/world-lo.json'u (düşük ayrıntılı harita) public/vendor/world.json'dan üretir.
// Yalnızca harita değiştirilirken gerekir; uygulamayı çalıştırmak için gerekmez.
//   npm i topojson-simplify topojson-client   (geçici bir klasörde)
//   node tools/make-world-lo.js
// Sadeleştirme topoloji üzerinden yapılır: komşu ülkelerin ortak sınırları birbirinden kopmaz.
const fs = require("fs"), path = require("path");
const ts = require("topojson-simplify"), tc = require("topojson-client");
const dir = path.join(__dirname, "..", "public", "vendor");
const KEEP = 0.10; // noktaların yaklaşık bu oranı kalır (80 bin -> ~11 bin)

const pre = ts.presimplify(JSON.parse(fs.readFileSync(path.join(dir, "world.json"))), ts.sphericalTriangleArea);
const lo = ts.simplify(pre, ts.quantile(pre, KEEP));
lo.arcs = lo.arcs.map(arc => arc.map(([x, y]) => [x, y])); // ağırlık sütununu at
Object.assign(lo, tc.quantize(lo, 1e5));                    // dosya küçük kalsın
fs.writeFileSync(path.join(dir, "world-lo.json"), JSON.stringify(lo));
console.log("world-lo.json:", lo.arcs.reduce((n, a) => n + a.length, 0), "nokta");
