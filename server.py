"""Proje haritası sunucusu: veriyi her istekte docs/ içindeki Excel'lerden okur.

Yalnızca Python standart kütüphanesi kullanılır, paket kurulumu gerekmez:  python server.py
"""
import json
import os
import posixpath
import re
import sys
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
DOCS = Path(os.environ.get("DOCS_DIR") or ROOT / "docs")
PORT = int(os.environ.get("PORT") or 3000)

# ---------- Excel ----------
# Her gruptan en son değiştirilen dosya okunur; "(11)" gibi ekler sorun olmaz.
# Sütun sırası sabit: proje kodu, proje adı, durum, ülke. Satır sayısı serbest. Para sütunları okunmaz.
GROUPS = [r"EST_ALL_EUR.*\.xlsx", r"EST_ALL_USD.*\.xlsx"]
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
cache = {}  # dosya yolu -> (anahtar, satırlar)


def parse_xlsx(path):
    """İlk sayfanın A-D sütunlarını metin olarak döndürür."""
    with zipfile.ZipFile(path) as z:
        xml = lambda name: ElementTree.fromstring(z.read(name))
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in xml("xl/sharedStrings.xml").findall(NS + "si"):
                parts = si.findall(NS + "t") + si.findall(f"{NS}r/{NS}t")
                shared.append("".join(t.text or "" for t in parts))
        first = xml("xl/workbook.xml").find(f"{NS}sheets/{NS}sheet").get(REL)
        target = next(r.get("Target") for r in xml("xl/_rels/workbook.xml.rels") if r.get("Id") == first)
        sheet = target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)

        rows = []
        for row in xml(sheet).iter(NS + "row"):
            cells, column = ["", "", "", ""], -1
            for c in row.findall(NS + "c"):
                ref = re.match(r"[A-Z]+", c.get("r", ""))
                if ref:
                    column = 0
                    for letter in ref.group():
                        column = column * 26 + ord(letter) - 64
                    column -= 1
                else:
                    column += 1
                if column > 3:
                    continue
                kind = c.get("t")
                if kind == "inlineStr":
                    value = "".join(t.text or "" for t in c.iter(NS + "t"))
                else:
                    value = c.findtext(NS + "v") or ""
                    if kind == "s" and value:
                        value = shared[int(value)]
                cells[column] = value.strip()
            rows.append(cells)
        return rows


def read_rows(path):
    previous = cache.get(path)
    try:
        info = path.stat()
        key = (info.st_mtime_ns, info.st_size)
        if previous and previous[0] == key:
            return previous[1]
        rows = parse_xlsx(path)
        cache[path] = (key, rows)
        return rows
    except Exception as error:
        # dosya o anda kaydediliyor ya da kilitli olabilir: son okunan hali kullan
        print(f"Okunamadı: {path.name} ({error})")
        return previous[1] if previous else []


def newest(files, pattern):
    found = [f for f in files if re.fullmatch(pattern, f.name, re.IGNORECASE)]
    return max(found, key=lambda f: f.stat().st_mtime, default=None)


# ---------- ülkeler ----------
def normalize(name):
    return name.replace("İ", "i").replace("I", "i").replace("ı", "i").casefold()


COUNTRIES = {}
for shape, lon, lat, names in json.loads((ROOT / "countries.json").read_text(encoding="utf-8")):
    for name in names:
        COUNTRIES.setdefault(normalize(name), [shape, lon, lat])

# ---------- veri ----------
STATUS = {normalize(k): v for k, v in {
    "Ongoing": "Ongoing", "Devam ediyor": "Ongoing", "Completed": "Completed", "Tamamlandı": "Completed"}.items()}


def load_data():
    # "~$..." Excel'in kilit dosyasıdır; klasör yoksa dünya boş kalır
    files = [f for f in DOCS.iterdir() if f.is_file() and not f.name.startswith("~$")] if DOCS.is_dir() else []
    est = {}
    for pattern in GROUPS:
        path = newest(files, pattern)
        if not path:
            continue
        for code, name, status, country in read_rows(path):
            status = STATUS.get(normalize(status))
            if code and name and status and country and code not in est:  # başlık, toplam, boş satır dışı
                est[code] = {"code": code, "name": name, "status": status, "country": country}
    projects = [est[code] for code in sorted(est)]
    geo, unknown = {}, []
    for country in dict.fromkeys(p["country"] for p in projects):
        place = COUNTRIES.get(normalize(country))
        if place:
            geo[country] = place
        else:
            unknown.append(country)
    return {"projects": projects, "geo": geo, "unknown": unknown}


# ---------- HTTP ----------
FILES = {
    "/": "public/ekran.html",
    "/dashboard": "public/dashboard.html",
    "/common.js": "public/common.js",
    "/vendor/d3.js": "public/vendor/d3.js",
    "/vendor/topojson.js": "public/vendor/topojson.js",
    "/vendor/world.json": "public/vendor/world.json",
}
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json"}
warned = []


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        global warned
        url = self.path.split("?")[0]
        try:
            if url == "/api/data":
                data = load_data()
                if data["unknown"] and data["unknown"] != warned:
                    print("Haritada bulunamayan ülke:", ", ".join(data["unknown"]))
                warned = data["unknown"]
                self.send(200, "application/json", json.dumps(data, ensure_ascii=False).encode("utf-8"))
            elif url in FILES:
                file = ROOT / FILES[url]
                self.send(200, TYPES[file.suffix], file.read_bytes())
            else:
                self.send(404, "text/plain", "Bulunamadı".encode("utf-8"))
        except ConnectionError:
            pass  # tarayıcı bağlantıyı kapattı
        except Exception as error:
            print("Hata:", error)
            self.send(500, "text/plain", "Sunucu hatası".encode("utf-8"))

    def send(self, code, content_type, body):
        self.send_response(code)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # her 5 saniyedeki istekler terminali doldurmasın
        pass


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):  # Windows terminalinde Türkçe karakterler
        sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Ofis ekranı : http://localhost:{PORT}/\nDashboard   : http://localhost:{PORT}/dashboard")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
