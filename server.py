"""Proje haritası sunucusu: veriyi docs/ içindeki Excel'lerden okur.

Veri açılışta bir kez okunur ve hazır JSON olarak (birkaç yüz KB) bellekte tutulur. Sayfa her
açıldığında yalnızca Excel dosyalarının tarihine/boyutuna bakılır; değiştiyse yeniden okunur.
Arka planda tarama ya da sayfadan tekrarlayan sorgu yoktur. Güncelleme için sayfayı yenilemek
ya da sunucuyu yeniden başlatmak yeterlidir.

Yalnızca Python standart kütüphanesi kullanılır, paket kurulumu gerekmez:  python server.py
"""
import json
import os
import posixpath
import re
import sys
import threading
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


def parse_xlsx(path):
    """İlk sayfanın A-D sütunlarını satır satır (metin olarak) üretir.

    Sayfa XML'i parça parça işlenir: büyük dosyalar belleği şişirmez.
    """
    with zipfile.ZipFile(path) as z:
        xml = lambda name: ElementTree.fromstring(z.read(name))
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            with z.open("xl/sharedStrings.xml") as f:
                for _, si in ElementTree.iterparse(f):
                    if si.tag == NS + "si":
                        parts = si.findall(NS + "t") + si.findall(f"{NS}r/{NS}t")
                        shared.append("".join(t.text or "" for t in parts))
                        si.clear()
        first = xml("xl/workbook.xml").find(f"{NS}sheets/{NS}sheet").get(REL)
        target = next(r.get("Target") for r in xml("xl/_rels/workbook.xml.rels") if r.get("Id") == first)
        sheet = target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)

        with z.open(sheet) as f:
            for _, row in ElementTree.iterparse(f):
                if row.tag != NS + "row":
                    continue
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
                row.clear()
                yield cells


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


def source_files():
    # "~$..." Excel'in kilit dosyasıdır; klasör yoksa dünya boş kalır
    files = [f for f in DOCS.iterdir() if f.is_file() and not f.name.startswith("~$")] if DOCS.is_dir() else []
    return [path for path in (newest(files, pattern) for pattern in GROUPS) if path]


def signature(paths):
    return tuple((p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in paths)


def load_data(paths):
    est = {}
    for path in paths:
        for code, name, status, country in parse_xlsx(path):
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


# Bellekte yalnızca son verinin hazır JSON hali durur; Excel satırları tutulmaz.
state = {"sig": None, "json": '{"projects":[],"geo":{},"unknown":[]}', "unknown": []}
lock = threading.Lock()


def payload():
    """Hazır JSON. Excel dosyaları değiştiyse (ya da ilk çağrıda) yeniden okunur."""
    with lock:
        try:
            paths = source_files()
            sig = signature(paths)
            if sig != state["sig"]:
                data = load_data(paths)
                state.update(sig=sig, unknown=data["unknown"],
                             json=json.dumps(data, ensure_ascii=False, separators=(",", ":")))
                print(f"Veri okundu: {len(data['projects'])} proje, {len(data['geo'])} ülke")
                if data["unknown"]:
                    print("Haritada bulunamayan ülke:", ", ".join(data["unknown"]))
        except Exception as error:
            # dosya o anda kaydediliyor ya da kilitli olabilir: son iyi veri kullanılır,
            # bir sonraki sayfa açılışında yeniden denenir
            print(f"Okunamadı ({error}); son veri kullanılıyor")
        return state["json"]


# ---------- HTTP ----------
PAGES = {"/": "public/ekran.html", "/dashboard": "public/dashboard.html"}
STATIC = {
    "/common.js": "public/common.js",
    "/vendor/d3.js": "public/vendor/d3.js",
    "/vendor/topojson.js": "public/vendor/topojson.js",
    "/vendor/world.json": "public/vendor/world.json",
    "/vendor/world-lo.json": "public/vendor/world-lo.json",
}
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json"}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = self.path.split("?")[0]
        try:
            if url in PAGES:
                # veri sayfaya gömülür: ilk çizim için ayrı bir istek beklenmez
                data = payload().replace("<", "\\u003c")
                page = (ROOT / PAGES[url]).read_text(encoding="utf-8")
                page = page.replace("<!--DATA-->", f"<script>window.__DATA__={data}</script>")
                self.send(200, "text/html", page.encode("utf-8"))
            elif url == "/api/data":  # gömülü veri yoksa yedek yol
                self.send(200, "application/json", payload().encode("utf-8"))
            elif url in STATIC:
                file = ROOT / STATIC[url]
                # büyük kütüphaneler tarayıcı önbelleğinde kalır; bellekte tutulmaz
                cache = "public, max-age=86400" if url.startswith("/vendor/") else "no-store"
                self.send(200, TYPES[file.suffix], file.read_bytes(), cache)
            else:
                self.send(404, "text/plain", "Bulunamadı".encode("utf-8"))
        except ConnectionError:
            pass  # tarayıcı bağlantıyı kapattı
        except Exception as error:
            print("Hata:", error)
            self.send(500, "text/plain", "Sunucu hatası".encode("utf-8"))

    def send(self, code, content_type, body, cache="no-store"):
        self.send_response(code)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # istek satırları terminali doldurmasın
        pass


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):  # Windows terminalinde Türkçe karakterler
        sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
    payload()  # ilk veriyi şimdi oku: ilk sayfa açılışı beklemesin
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Ofis ekranı : http://localhost:{PORT}/\nDashboard   : http://localhost:{PORT}/dashboard")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
