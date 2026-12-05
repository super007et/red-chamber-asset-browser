# -*- coding: utf-8 -*-
"""本地素材服务器：支持「文件夹」或「光盘镜像（cue/bin/iso）」。

用法:
    python serve.py                       # 自动寻找（优先光盘镜像）
    python serve.py "D:\\path\\HLM.cue"    # 指定镜像
    python serve.py "D:\\path\\HLM"        # 指定目录

端点:
    /                  素材浏览器页面
    /app/<file>        页面静态资源
    /api/info          当前来源信息
    /api/setdir?path=  切换来源（目录或镜像）
    /api/list?path=    列目录（仅目录模式）
    /head/<name>       {exists,size,magic}
    /game/<name>       文件全文
"""
import json, os, sys, threading

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import iso9660

PORT = 8975
SOURCE = None          # DirSource / IsoSource
LOCK = threading.Lock()

CANDIDATES = [
    (os.path.join(HERE, "..", "game", "HLM"), "dir"),
    (os.path.join(HERE, "..", "game", "HLM"), "dir"),
    (os.path.join(HERE, "..", "cd_clean"), "dir"),
]


def wav_header(nbytes, rate=44100, ch=2, bits=16):
    """CD-DA 原始 PCM（16-bit LE 立体声）包一层 WAV 头。"""
    import struct
    block = ch * bits // 8
    return (b"RIFF" + struct.pack("<I", 36 + nbytes) + b"WAVE"
            + b"fmt " + struct.pack("<IHHIIHH", 16, 1, ch, rate, rate * block, block, bits)
            + b"data" + struct.pack("<I", nbytes))


class DirSource:
    kind = "目录"

    def __init__(self, path):
        self.path = os.path.abspath(path)

    def ok(self):
        return os.path.exists(os.path.join(self.path, "AREA.PAT"))

    def info(self):
        return {"game": self.path, "kind": self.kind, "ok": self.ok()}

    def _p(self, name):
        rel = str(name).replace("\\", "/").lstrip("/")
        full = os.path.abspath(os.path.join(self.path, rel))
        root = os.path.abspath(self.path)
        if full != root and not full.startswith(root + os.sep):
            return None
        return full

    def head(self, name):
        p = self._p(name)
        if not p or not os.path.exists(p):
            return None
        with open(p, "rb") as f:
            magic = f.read(4)
        return os.path.getsize(p), magic

    def read(self, name):
        p = self._p(name)
        if not p or not os.path.exists(p):
            return None
        return open(p, "rb").read()

    # ---- CD-DA（HLM.cue / HLM.bin）----
    def _cue_tracks(self):
        import re
        # 优先用实测修正过的边界表（cue 的 INDEX 比真实起点晚 1~2 秒）
        fixed = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                             "data", "cd_tracks.json")
        if os.path.exists(fixed):
            import json
            rows = json.load(open(fixed, encoding="utf-8"))
            return [{"no": r["no"], "lba": r["lba"],
                     "sectors": r["sectors"],
                     "secs": round(r["sectors"] * 2352 / 176400.0, 2)} for r in rows]
        cue = os.path.join(self.path, "HLM.cue")
        if not os.path.exists(cue):
            return []
        tracks = []
        for line in open(cue, encoding="ascii", errors="replace"):
            t = line.strip()
            m = re.match(r"TRACK\s+(\d+)\s+(\S+)", t)
            if m:
                tracks.append({"no": int(m.group(1)), "mode": m.group(2), "lba": None})
                continue
            m = re.match(r"INDEX\s+01\s+(\d\d):(\d\d):(\d\d)", t)
            if m and tracks:
                tracks[-1]["lba"] = (int(m.group(1)) * 60 + int(m.group(2))) * 75 + int(m.group(3))
        total = 0
        binp = os.path.join(self.path, "HLM.bin")
        if os.path.exists(binp):
            total = os.path.getsize(binp) // 2352
        out = []
        for i, t in enumerate(tracks):
            if not t["mode"].startswith("AUDIO") or t["lba"] is None:
                continue
            end = None
            for nxt in tracks[i + 1:]:
                if nxt["lba"] is not None:
                    end = nxt["lba"]; break
            if end is None:
                end = total
            out.append({"no": t["no"], "lba": t["lba"],
                        "sectors": max(0, end - t["lba"]),
                        "secs": round((end - t["lba"]) * 2352 / 176400.0, 2)})
        return out

    def tracks(self):
        return {"tracks": self._cue_tracks()}

    def track_span(self, no):
        hit = next((t for t in self._cue_tracks() if t["no"] == int(no)), None)
        return hit

    def track(self, no):
        import re
        binp = os.path.join(self.path, "HLM.bin")
        if not os.path.exists(binp):
            return None
        hit = next((t for t in self._cue_tracks() if t["no"] == int(no)), None)
        if not hit:
            return None
        with open(binp, "rb") as f:
            f.seek(hit["lba"] * 2352)
            return f.read(hit["sectors"] * 2352)

    def listdir(self):
        dirs, files = [], 0
        for e in sorted(os.listdir(self.path)):
            full = os.path.join(self.path, e)
            if os.path.isdir(full):
                dirs.append(e)
            elif e.upper().endswith((".PAT", ".DAT", ".FON", ".SCR", ".PAL")):
                files += 1
        return {"path": self.path, "dirs": dirs, "files": files,
                "parent": os.path.dirname(self.path)}


class IsoSource:
    kind = "光盘镜像"

    def __init__(self, path):
        self.path = os.path.abspath(path)
        self.img = iso9660.open_image(path)

    def ok(self):
        return self.img.find("AREA.PAT") is not None

    def info(self):
        return {"game": self.path, "kind": self.kind, "ok": self.ok(),
                "sector": self.img.sector, "files": len(self.img.walk())}

    def head(self, name):
        hit = self.img.find(name)
        if not hit:
            return None
        lba, size, _ = hit
        magic = self.img.read_file(lba, min(4, size))
        return size, magic

    def read(self, name):
        return self.img.read_name(name)

    def listdir(self):
        return {"path": self.path, "dirs": [], "files": len(self.img.walk()),
                "parent": os.path.dirname(self.path)}

    def tracks(self):
        return {"tracks": []}

    def track(self, no):
        return None


def make_source(path):
    p = os.path.abspath(path)
    low = p.lower()
    if low.endswith((".cue", ".bin", ".iso")):
        return IsoSource(p)
    if os.path.isdir(p):
        return DirSource(p)
    if os.path.exists(p + ".cue"):
        return IsoSource(p + ".cue")
    return None


def autodetect():
    for path, kind in CANDIDATES:
        p = os.path.abspath(path)
        if kind == "iso" and os.path.exists(p):
            try:
                return IsoSource(p)
            except Exception:
                continue
        if kind == "dir" and os.path.isdir(p):
            s = DirSource(p)
            if s.ok():
                return s
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype="application/octet-stream"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj):
        return self._send(200, json.dumps(obj, ensure_ascii=False).encode(),
                          "application/json; charset=utf-8")

    def do_GET(self):
        global SOURCE
        raw = self.path
        path = unquote(raw.split("?")[0])
        query = raw.split("?", 1)[1] if "?" in raw else ""

        if path in ("/", "/index.html"):
            p = os.path.join(HERE, "source_viewer.html")
            if not os.path.exists(p):
                return self._send(404, b"missing", "text/plain")
            return self._send(200, open(p, "rb").read(), "text/html; charset=utf-8")

        if path.count("/") == 1 and path.endswith((".js", ".css", ".json", ".html")):
            name = os.path.basename(path)
            p = os.path.join(HERE, name)
            if os.path.exists(p):
                ctype = ("application/javascript" if name.endswith(".js")
                         else "text/css" if name.endswith(".css")
                         else "application/json" if name.endswith(".json")
                         else "text/html")
                return self._send(200, open(p, "rb").read(), ctype + "; charset=utf-8")

        if path.startswith("/app/"):
            name = os.path.basename(path[5:])
            p = os.path.join(HERE, name)
            if not os.path.exists(p):
                return self._send(404, b"not found", "text/plain")
            ctype = "application/javascript" if name.endswith(".js") else "text/plain"
            return self._send(200, open(p, "rb").read(), ctype + "; charset=utf-8")

        if path == "/api/info":
            return self._json(SOURCE.info() if SOURCE else {"ok": False, "game": ""})

        if path.startswith("/api/setdir"):
            params = dict(kv.split("=", 1) for kv in query.split("&") if "=" in kv)
            target = unquote(params.get("path", ""))
            src = make_source(target) if target else None
            if src:
                SOURCE = src
            return self._json((SOURCE.info() if SOURCE else {"ok": False, "game": target}))

        if path == "/api/list":
            params = dict(kv.split("=", 1) for kv in query.split("&") if "=" in kv)
            target = unquote(params.get("path", ""))
            s = DirSource(target) if target and os.path.isdir(target) else SOURCE
            if isinstance(s, DirSource):
                return self._json(s.listdir())
            return self._json({"path": "", "dirs": [], "files": 0, "parent": ""})

        if path.startswith("/head/"):
            name = path[6:].lstrip("/")
            if not SOURCE:
                return self._json({"exists": False})
            with LOCK:
                hit = SOURCE.head(name)
            if not hit:
                return self._json({"exists": False})
            size, magic = hit
            return self._json({"exists": True, "size": size,
                               "magic": magic.hex().upper()})

        if path == "/cdda":
            if not SOURCE:
                return self._json({"tracks": []})
            with LOCK:
                return self._json(SOURCE.tracks())

        if path.startswith("/cdda/") and path.lower().endswith(".wav"):
            import re as _re
            try:
                no = int(path[6:-4].strip("/"))
            except ValueError:
                return self._send(400, b"bad track", "text/plain")
            if not SOURCE or not hasattr(SOURCE, "track_span"):
                return self._send(404, b"no source", "text/plain")
            hit = SOURCE.track_span(no)
            if not hit:
                return self._send(404, b"no track", "text/plain")
            nbytes = hit["sectors"] * 2352
            hdr = wav_header(nbytes)
            total = len(hdr) + nbytes
            start, end = 0, total - 1
            m = _re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), total - 1)
                if start > end:
                    return self._send(416, b"bad range", "text/plain")
                self.send_response(206)
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, total))
            else:
                self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            pos = start
            try:
                if pos < len(hdr):
                    part = hdr[pos:min(len(hdr), end + 1)]
                    self.wfile.write(part)
                    pos += len(part)
                binp = os.path.join(SOURCE.path, "HLM.bin")
                left = end - pos + 1
                if left > 0 and os.path.exists(binp):
                    with open(binp, "rb") as f:
                        f.seek(hit["lba"] * 2352 + (pos - len(hdr)))
                        while left > 0:
                            b = f.read(min(1 << 18, left))
                            if not b:
                                break
                            self.wfile.write(b)
                            left -= len(b)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        if path.startswith("/cdda/"):
            try:
                no = int(path[6:].strip("/"))
            except ValueError:
                return self._send(400, b"bad track", "text/plain")
            if not SOURCE:
                return self._send(404, b"no source", "text/plain")
            with LOCK:
                data = SOURCE.track(no)
            if not data:
                return self._send(404, b"no track", "text/plain")
            return self._send(200, data, "application/octet-stream")

        if path.startswith("/game/"):
            name = path[6:].lstrip("/")
            if not SOURCE:
                return self._send(404, b"no source", "text/plain")
            with LOCK:
                data = SOURCE.read(name)
            if data is None:
                return self._send(404, b"not found", "text/plain")
            return self._send(200, data)

        return self._send(404, b"not found", "text/plain")


def main():
    global SOURCE
    if len(sys.argv) > 1:
        SOURCE = make_source(sys.argv[1])
    if not SOURCE:
        SOURCE = autodetect()
    if SOURCE:
        print("来源:", SOURCE.kind, SOURCE.path)
        print("AREA.PAT:", "有" if SOURCE.ok() else "无")
    else:
        print("未找到可用的游戏来源")
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print("打开:", url)
    try:
        import webbrowser
        webbrowser.open(url)
    except Exception:
        pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    main()

