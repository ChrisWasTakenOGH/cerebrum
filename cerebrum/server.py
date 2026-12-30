#!/usr/bin/env python3
"""Cerebrum: your storage as a living brain.

Every file in the folders you list in cerebrum.json becomes a neuron on a real human cortex
(FreeSurfer fsaverage). Opening, writing, creating and deleting files fires them live.

HTTP (default 127.0.0.1:8790):
  /               the WebGL app (static/)
  /api/index      every indexed file of every source (gzip JSON; see FORMAT)
  /api/events     Server-Sent Events: file touches, agent events, metrics
  /api/stats      counts per source, events per minute
  /api/ls         live directory listing of a local source   (?src=id&path=rel/dir)
  /api/preview    what the inspection plate shows for a file  (?src=id&path=rel/file)
  /api/raw        the file itself, with Range support          (?src=id&path=rel/file)
  /api/open       POST {"src","path"}: open with the desktop default app (only when "open" is on)

Sources (cerebrum.json "sources"): any folder this machine can read: a home folder, a second
drive, a USB disk, a NAS share mounted over SMB or NFS. Each is scanned at start and every
"rescan_minutes", then watched live:
  watch "inotify"  Linux kernel events (instant; local disks only)
  watch "poll"     rescan and compare every "poll_seconds" (network shares, macOS, Windows)
  watch "auto"     inotify on Linux local disks, poll everywhere else
  watch "off"      index only

Remote feeds: anything that writes JSON lines to the ingest socket (default
$XDG_RUNTIME_DIR/cerebrum.sock, mode 600). See tools/cerebrum-feed.py. Messages:
  {"type":"index", "source":{...FORMAT...}}
  {"type":"ev", "events":[{"s":src,"p":path,"o":op,"a":"agent"?,"l":label?}]}
  {"type":"metric", "data":{"name": value}}

FORMAT of a source: {"id","label","root","dirs":[[parent,name],...],"files":[[dir,name,size,mtime],...]}
(dirs[0] is the root with parent -1). Paths, sizes and times only: file contents are read
only when you open the inspection plate for one file.

Python 3.9+ standard library only.
"""
import argparse, gzip, hmac, http.server, ipaddress, json, mimetypes, os, re, socket, socketserver, struct
import subprocess, sys, threading, time
from collections import deque
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
STATIC = (HERE.parent / "static").resolve()

DEFAULTS = {
    "bind": "127.0.0.1",
    "port": 8790,
    "token": "",               # required when bind is not loopback; or set CEREBRUM_TOKEN
    "hosts": [],               # extra Host headers to accept (e.g. "cerebrum.lan:8790")
    "open": None,              # allow /api/open (xdg-open/open/start); default: only on loopback
    "socket": "",              # ingest socket path; "" = $XDG_RUNTIME_DIR/cerebrum.sock; "off" = none
    "rescan_minutes": 30,
    "poll_seconds": 120,
    "max_files": 1_500_000,
    "skip": [".ssh", ".gnupg", "keyrings", ".pki", ".git", "node_modules", "__pycache__", ".cache"],
    "sources": [{"id": "home", "label": "HOME", "path": "~", "watch": "auto", "reads": True}],
}
SEALED = re.compile(r"(^\.env|\.key$|\.pem$|\.p12$|\.pfx$|\.kdbx$|^id_(rsa|ed25519|ecdsa|dsa)|secret|token|passw|"
                    r"credential|cookies|login data|\.auth$|wallet)", re.I)
TEXT_MAX = 256 * 1024
RATE_CAP = 400          # events per second, all sources together

CFG = {}
SOURCES_CFG = []        # normalized local sources
SKIP = set()
lock = threading.Lock()
SOURCES = {}            # id -> source dict (FORMAT)
METRICS = {}
BACKLOG = deque(maxlen=400)
RATE = deque(maxlen=20000)
clients = []


# ── config ───────────────────────────────────────────────────────────────────
def load_config(path):
    cfg = json.loads(json.dumps(DEFAULTS))
    if path:
        with open(path) as f:
            cfg.update(json.load(f))
    env = os.environ
    if env.get("CEREBRUM_BIND"): cfg["bind"] = env["CEREBRUM_BIND"]
    if env.get("CEREBRUM_PORT"): cfg["port"] = int(env["CEREBRUM_PORT"])
    if env.get("CEREBRUM_TOKEN"): cfg["token"] = env["CEREBRUM_TOKEN"]
    if env.get("CEREBRUM_HOSTS"): cfg["hosts"] = cfg["hosts"] + env["CEREBRUM_HOSTS"].split(",")
    seen, out = set(), []
    for s in cfg["sources"]:
        sid = re.sub(r"[^a-z0-9_-]", "", str(s.get("id", "")).lower())[:24]
        if not sid or sid in seen:
            sys.exit(f"cerebrum: every source needs a unique id (a-z, 0-9, - or _): {s}")
        seen.add(sid)
        root = os.path.realpath(os.path.expanduser(str(s.get("path", ""))))
        watch = s.get("watch", "auto")
        if watch not in ("auto", "inotify", "poll", "off"):
            sys.exit(f"cerebrum: source {sid}: watch must be auto, inotify, poll or off")
        if watch == "auto":
            watch = "inotify" if sys.platform.startswith("linux") and not is_network_fs(root) else "poll"
        if watch == "inotify" and not sys.platform.startswith("linux"):
            watch = "poll"
        only = s.get("only") or None
        out.append({"id": sid, "root": root, "label": str(s.get("label") or sid.upper())[:40], "only": only,
                    "reads": bool(s.get("reads", True)), "watch": watch, "color": s.get("color")})
    cfg["_sources"] = out
    loop = is_loopback(cfg["bind"])
    if cfg["open"] is None:
        cfg["open"] = loop
    if not loop and not cfg["token"] and env.get("CEREBRUM_CONTAINER") != "1":
        sys.exit("cerebrum: bind is not loopback, so a token is required (\"token\" in cerebrum.json or CEREBRUM_TOKEN)")
    return cfg


def is_loopback(host):
    if host in ("localhost",):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def is_network_fs(path):
    """True when path sits on an SMB/NFS/FUSE mount (inotify does not see changes made elsewhere)."""
    try:
        best, kind = "", ""
        with open("/proc/self/mounts") as f:
            for line in f:
                parts = line.split()
                mnt = parts[1].replace("\\040", " ")
                if (path == mnt or path.startswith(mnt.rstrip("/") + "/")) and len(mnt) >= len(best):
                    best, kind = mnt, parts[2]
        return kind in ("nfs", "nfs4", "cifs", "smb3", "smbfs", "sshfs", "fuse.sshfs", "fuse.rclone", "9p", "davfs", "fuse.gvfsd-fuse")
    except OSError:
        return False


# ── events ───────────────────────────────────────────────────────────────────
_last = {}
_bucket = [0.0, 0]


def emit(ev, throttle=1.0):
    now = time.time()
    key = (ev.get("s"), ev.get("p"), ev.get("o"))
    if throttle and now - _last.get(key, 0) < throttle:
        return
    _last[key] = now
    if now - _bucket[0] >= 1:
        _bucket[0], _bucket[1] = now, 0
    _bucket[1] += 1
    if _bucket[1] > RATE_CAP:
        return
    if len(_last) > 50000:
        _last.clear()
    ev["t"] = round(now, 3)
    with lock:
        BACKLOG.append(ev)
        RATE.append((now, ev.get("s")))
        for q, flag in clients:
            if len(q) < 5000:
                q.append(ev)
            flag.set()


def broadcast(msg):
    with lock:
        for q, flag in clients:
            q.append(msg)
            flag.set()


# ── local index ──────────────────────────────────────────────────────────────
def scan(src):
    root, only = src["root"], src["only"]
    dirs, files = [[-1, ""]], []
    stack = [(0, root)]
    if only:
        stack, made = [], {"": 0}
        for rel in only:
            parent = ""
            for part in rel.strip("/").split("/"):
                key = parent + "/" + part if parent else part
                if key not in made:
                    dirs.append([made[parent], part])
                    made[key] = len(dirs) - 1
                parent = key
            if os.path.isdir(os.path.join(root, rel)):
                stack.append((made[rel.strip("/")], os.path.join(root, rel)))
    while stack and len(files) < CFG["max_files"]:
        di, path = stack.pop()
        try:
            it = os.scandir(path)
        except OSError:
            continue
        with it:
            for e in it:
                if e.name in SKIP:
                    continue
                try:
                    if e.is_symlink():
                        continue
                    if e.is_dir(follow_symlinks=False):
                        dirs.append([di, e.name])
                        stack.append((len(dirs) - 1, e.path))
                    elif e.is_file(follow_symlinks=False):
                        st = e.stat(follow_symlinks=False)
                        files.append([di, e.name, st.st_size, int(st.st_mtime)])
                except OSError:
                    continue
    return {"id": src["id"], "label": src["label"], "root": root, "dirs": dirs, "files": files,
            "local": True, "color": src["color"], "scanned": int(time.time())}


def flat(s):
    """{relpath: (size, mtime)} for one scanned source."""
    dirs = s["dirs"]
    dp = [""] * len(dirs)
    for i, (p, name) in enumerate(dirs):
        dp[i] = "" if p < 0 else (dp[p] + "/" + name if dp[p] else name)
    return {(dp[d] + "/" + n if dp[d] else n): (size, mt) for d, n, size, mt in s["files"]}


def set_source(s):
    with lock:
        SOURCES[s["id"]] = s
    broadcast({"k": "index", "s": s["id"], "files": len(s["files"])})


def index_gz():
    with lock:
        srcs = list(SOURCES.values())
        metrics = dict(METRICS)
    order = [s["id"] for s in SOURCES_CFG]
    raw = json.dumps({"sources": srcs, "order": order, "metrics": metrics}, separators=(",", ":")).encode()
    return gzip.compress(raw, 5)


def local_loop():
    while True:
        for src in SOURCES_CFG:
            if os.path.isdir(src["root"]):
                set_source(scan(src))
            else:
                print(f"cerebrum: {src['id']}: {src['root']} is not reachable (unplugged or not mounted?)", flush=True)
        time.sleep(max(1, CFG["rescan_minutes"]) * 60)


def poll_loop(src):
    """Watch by comparison: for network shares and systems without inotify."""
    prev = flat(scan(src)) if os.path.isdir(src["root"]) else None
    while True:
        time.sleep(max(10, CFG["poll_seconds"]))
        if not os.path.isdir(src["root"]):
            continue
        s = scan(src)
        cur = flat(s)
        if prev is not None:
            n = 0
            for p in cur.keys() - prev.keys():
                emit({"s": src["id"], "p": p, "o": "create"}, 0); n += 1
            for p in prev.keys() - cur.keys():
                emit({"s": src["id"], "p": p, "o": "delete"}, 0); n += 1
            for p in cur.keys() & prev.keys():
                if cur[p] != prev[p]:
                    emit({"s": src["id"], "p": p, "o": "write"}, 0); n += 1
            if n:
                set_source(s)
        prev = cur


# ── inotify (Linux) ──────────────────────────────────────────────────────────
IN_ACCESS, IN_MODIFY, IN_CLOSE_WRITE, IN_MOVED_FROM, IN_MOVED_TO = 0x1, 0x2, 0x8, 0x40, 0x80
IN_CREATE, IN_DELETE, IN_DELETE_SELF, IN_Q_OVERFLOW, IN_IGNORED, IN_ISDIR = 0x100, 0x200, 0x400, 0x4000, 0x8000, 0x40000000
MASK = IN_ACCESS | IN_MODIFY | IN_CLOSE_WRITE | IN_MOVED_FROM | IN_MOVED_TO | IN_CREATE | IN_DELETE | IN_DELETE_SELF
OPS = [(IN_CREATE, "create"), (IN_DELETE, "delete"), (IN_MOVED_FROM, "move"), (IN_MOVED_TO, "move"),
       (IN_CLOSE_WRITE, "write"), (IN_MODIFY, "write"), (IN_ACCESS, "read")]


class Watcher(threading.Thread):
    def __init__(self, srcs):
        super().__init__(daemon=True)
        import ctypes, ctypes.util
        self.libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6", use_errno=True)
        self.fd = self.libc.inotify_init1(os.O_CLOEXEC)
        if self.fd < 0:
            raise OSError("inotify_init1 failed")
        self.wd, self.masks, self.srcs, self.full = {}, {}, srcs, False

    def add_tree(self, sid, root, top, mask):
        stack = [top]
        while stack:
            d = stack.pop()
            w = self.libc.inotify_add_watch(self.fd, d.encode(), mask)
            if w < 0:
                import ctypes, errno
                if ctypes.get_errno() == errno.ENOSPC and not self.full:      # others (no permission, gone) just skip that folder
                    self.full = True
                    print("cerebrum: out of inotify watches; raise fs.inotify.max_user_watches or use \"watch\": \"poll\"", flush=True)
                continue
            self.wd[w] = (sid, root, d)
            try:
                with os.scandir(d) as it:
                    for e in it:
                        if e.name not in SKIP and e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
            except OSError:
                pass

    def run(self):
        for src in self.srcs:
            mask = MASK if src["reads"] else MASK & ~IN_ACCESS
            self.masks[src["id"]] = mask
            for top in ([os.path.join(src["root"], o) for o in src["only"]] if src["only"] else [src["root"]]):
                if os.path.isdir(top):
                    self.add_tree(src["id"], src["root"], top, mask)
        hdr = struct.calcsize("iIII")
        while True:
            try:
                buf = os.read(self.fd, 1 << 16)
            except OSError:
                time.sleep(0.5)
                continue
            i = 0
            while i + hdr <= len(buf):
                wd, mask, _cookie, ln = struct.unpack_from("iIII", buf, i)
                name = buf[i + hdr:i + hdr + ln].split(b"\0", 1)[0].decode(errors="replace")
                i += hdr + ln
                if mask & IN_Q_OVERFLOW:
                    continue
                info = self.wd.get(wd)
                if not info:
                    continue
                if mask & (IN_IGNORED | IN_DELETE_SELF):
                    self.wd.pop(wd, None)
                    continue
                sid, root, d = info
                if name in SKIP:
                    continue
                full = os.path.join(d, name) if name else d
                if mask & IN_ISDIR and mask & (IN_CREATE | IN_MOVED_TO):
                    self.add_tree(sid, root, full, self.masks.get(sid, MASK))
                op = next((o for bit, o in OPS if mask & bit), None)
                rel = os.path.relpath(full, root)
                if op:
                    emit({"s": sid, "p": "" if rel == "." else rel, "o": op, "d": 1 if mask & IN_ISDIR else 0},
                         throttle=2.0 if op in ("read", "write") else 0.2)


# ── ingest socket (remote feeds) ─────────────────────────────────────────────
class Ingest(socketserver.StreamRequestHandler):
    def handle(self):
        for line in self.rfile:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            t = m.get("type")
            if t == "index" and isinstance(m.get("source"), dict) and m["source"].get("id"):
                s = m["source"]
                if any(c["id"] == s["id"] for c in SOURCES_CFG):
                    continue                    # a feed may not replace a local source
                s["local"] = False
                set_source(s)
            elif t == "ev":
                for ev in m.get("events", [])[:2000]:
                    if isinstance(ev, dict) and ev.get("s"):
                        emit(ev, throttle=0.5)
            elif t == "metric" and isinstance(m.get("data"), dict):
                with lock:
                    METRICS.update(m["data"])
                broadcast({"k": "metric", "data": m["data"]})


def ingest_loop(path):
    if not hasattr(socket, "AF_UNIX"):
        return
    class UnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        daemon_threads = True
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    old = os.umask(0o177)
    try:
        srv = UnixServer(path, Ingest)
    except OSError as e:
        print(f"cerebrum: no ingest socket at {path}: {e}", flush=True)
        return
    finally:
        os.umask(old)
    os.chmod(path, 0o600)
    print(f"cerebrum: ingest socket {path}", flush=True)
    srv.serve_forever()


# ── HTTP ─────────────────────────────────────────────────────────────────────
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
         ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".bin": "application/octet-stream",
         ".txt": "text/plain; charset=utf-8"}


def local_path(sid, rel):
    src = next((s for s in SOURCES_CFG if s["id"] == sid), None)
    if not src:
        return None
    root, only = src["root"], src["only"]
    p = os.path.realpath(os.path.join(root, rel or ""))
    inside = p == root or p.startswith(root.rstrip(os.sep) + os.sep)
    if inside and only and p != root:
        r = os.path.relpath(p, root)
        inside = any(r == o or r.startswith(o + os.sep) or o.startswith(r + os.sep) for o in only)
    if inside and p != root and any(x in SKIP for x in os.path.relpath(p, root).split(os.sep)):
        inside = False
    return p if inside else None


def sealed(p):
    parts = p.split(os.sep)
    return any(x in SKIP for x in parts) or bool(SEALED.search(parts[-1]))


def preview(p):
    st = os.stat(p)
    mime = mimetypes.guess_type(p)[0] or ""
    info = {"size": st.st_size, "mtime": int(st.st_mtime), "mime": mime}
    if sealed(p):
        return {**info, "kind": "sealed"}
    if os.path.isdir(p):
        return {**info, "kind": "dir"}
    for k in ("image", "video", "audio"):
        if mime.startswith(k + "/"):
            return {**info, "kind": k}
    if mime == "application/pdf":
        return {**info, "kind": "pdf"}
    try:
        with open(p, "rb") as f:
            head = f.read(TEXT_MAX)
    except OSError as e:
        return {**info, "kind": "locked", "why": e.strerror}
    if b"\0" not in head[:8192]:
        for enc in ("utf-8", "latin-1"):
            try:
                return {**info, "kind": "text", "text": head.decode(enc), "cut": st.st_size > TEXT_MAX}
            except UnicodeDecodeError:
                pass
    return {**info, "kind": "binary", "hex": head[:768].hex()}


def open_with_default(p):
    cmd = {"darwin": ["open", p], "win32": ["cmd", "/c", "start", "", p]}.get(sys.platform, ["xdg-open", p])
    subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def j(self, obj, code=200):
        self.send(code, json.dumps(obj).encode())

    def allowed(self, q=None):
        """Host check (no DNS-rebinding reads of local files) and, when set, the token."""
        if self.headers.get("Host") not in HOSTS:
            return False
        tok = CFG["token"]
        if not tok:
            return True
        given = ""
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            given = auth[7:]
        if not given and self.headers.get("Cookie"):
            c = SimpleCookie(self.headers["Cookie"]).get("cerebrum_token")
            given = c.value if c else ""
        if not given and q:
            given = q.get("token", [""])[0]
        return hmac.compare_digest(given.encode(), tok.encode())

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if not self.allowed(q):
            return self.send(403, b"forbidden", "text/plain")
        if CFG["token"] and q.get("token"):          # first visit with ?token=: keep it in a cookie, drop it from the URL
            self.send_response(303)
            self.send_header("Set-Cookie", f"cerebrum_token={CFG['token']}; Path=/; HttpOnly; SameSite=Strict")
            self.send_header("Location", u.path or "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if u.path in ("/api/preview", "/api/raw"):
            p = local_path(q.get("src", [""])[0], q.get("path", [""])[0])
            if not p or not os.path.exists(p):
                return self.j({"kind": "missing"}, 404)
            if u.path == "/api/preview":
                try:
                    return self.j(preview(p))
                except OSError as e:
                    return self.j({"kind": "locked", "why": e.strerror})
            if sealed(p) or not os.path.isfile(p):
                return self.send(403, b"sealed", "text/plain")
            return self.raw(p)
        if u.path == "/api/index":
            return self.send(200, index_gz(), extra={"Content-Encoding": "gzip"})
        if u.path == "/api/stats":
            now = time.time()
            with lock:
                per = {}
                for t, s in RATE:
                    if now - t < 60:
                        per[s] = per.get(s, 0) + 1
                counts = {k: len(v["files"]) for k, v in SOURCES.items()}
                labels = {k: v["label"] for k, v in SOURCES.items()}
                metrics = dict(METRICS)
            return self.j({"files": counts, "labels": labels, "per_min": per, "metrics": metrics, "open": CFG["open"]})
        if u.path == "/api/ls":
            p = local_path(q.get("src", [""])[0], q.get("path", [""])[0])
            if not p or not os.path.isdir(p):
                return self.j({"error": "not found"}, 404)
            out = []
            try:
                with os.scandir(p) as it:
                    for e in it:
                        if e.name in SKIP:
                            continue
                        try:
                            st = e.stat(follow_symlinks=False)
                            out.append([e.name, e.is_dir(follow_symlinks=False), st.st_size, int(st.st_mtime)])
                        except OSError:
                            pass
            except OSError:
                return self.j({"error": "locked"}, 403)
            return self.j({"entries": sorted(out, key=lambda x: (not x[1], x[0].lower()))})
        if u.path == "/api/events":
            return self.sse()
        rel = u.path.lstrip("/")
        f = (STATIC / ((rel + "index.html") if (not rel or rel.endswith("/")) else rel)).resolve()
        if not (str(f) + os.sep).startswith(str(STATIC) + os.sep) or not f.is_file():
            return self.send(404, b"not found", "text/plain")
        self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))

    def raw(self, p):
        try:
            size = os.path.getsize(p)
            f = open(p, "rb")
        except OSError:
            return self.send(403, b"locked", "text/plain")
        with f:
            start, end, code = 0, size - 1, 200
            m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
            if m and size:
                start = int(m.group(1) or 0)
                end = min(int(m.group(2)) if m.group(2) else size - 1, size - 1)
                code = 206
            self.send_response(code)
            self.send_header("Content-Type", mimetypes.guess_type(p)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(max(0, end - start + 1)))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "sandbox")   # never run a served file as a page
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q, flag = deque(), threading.Event()
        with lock:
            q.extend(list(BACKLOG)[-120:])
            clients.append((q, flag))
        try:
            while True:
                flag.wait(15)
                flag.clear()
                batch = []
                with lock:
                    while q:
                        batch.append(q.popleft())
                payload = ("data: " + json.dumps(batch, separators=(",", ":")) + "\n\n") if batch else ": ping\n\n"
                self.wfile.write(payload.encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with lock:
                clients.remove((q, flag))

    def do_POST(self):
        if not self.allowed():
            return self.j({"error": "forbidden"}, 403)
        origin = self.headers.get("Origin")
        if origin is not None and urlparse(origin).netloc not in HOSTS:
            return self.j({"error": "forbidden"}, 403)
        n = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(min(n, 65536)) or b"{}")
        except ValueError:
            return self.j({"error": "bad json"}, 400)
        if self.path == "/api/open":
            if not CFG["open"]:
                return self.j({"error": "open is off"}, 403)
            p = local_path(body.get("src", ""), body.get("path", ""))
            if not p or not os.path.exists(p):
                return self.j({"error": "not found"}, 404)
            open_with_default(p)
            return self.j({"ok": True})
        self.j({"error": "unknown"}, 404)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


HOSTS = set()


def main():
    global CFG, SOURCES_CFG, SKIP, HOSTS
    ap = argparse.ArgumentParser(description="Cerebrum: your storage as a living brain")
    ap.add_argument("-c", "--config", default=os.environ.get("CEREBRUM_CONFIG", ""),
                    help="path to cerebrum.json (default: ./cerebrum.json if present, else your home folder)")
    ap.add_argument("--print-config", action="store_true", help="show the resolved config and exit")
    a = ap.parse_args()
    path = a.config or ("cerebrum.json" if os.path.exists("cerebrum.json") else "")
    CFG = load_config(path)
    SOURCES_CFG, SKIP = CFG["_sources"], set(CFG["skip"])
    port = CFG["port"]
    HOSTS = {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"} | set(CFG["hosts"])
    if a.print_config:
        print(json.dumps({k: v for k, v in CFG.items() if k != "token"} | {"token": "set" if CFG["token"] else ""}, indent=2))
        return
    if not os.path.isfile(STATIC / "assets" / "brain.bin"):
        print("cerebrum: static/assets/brain.bin is missing; build it with tools/build-brain.py", flush=True)
    threading.Thread(target=local_loop, daemon=True).start()
    ino = [s for s in SOURCES_CFG if s["watch"] == "inotify"]
    if ino:
        try:
            Watcher(ino).start()
        except OSError:
            for s in ino:
                s["watch"] = "poll"
    for s in SOURCES_CFG:
        if s["watch"] == "poll":
            threading.Thread(target=poll_loop, args=(s,), daemon=True).start()
    sock = CFG["socket"] or os.path.join(os.environ.get("XDG_RUNTIME_DIR") or "/tmp", "cerebrum.sock")
    if sock != "off":
        threading.Thread(target=ingest_loop, args=(sock,), daemon=True).start()
    for s in SOURCES_CFG:
        print(f"cerebrum: source {s['id']:<10} {s['root']}  (watch: {s['watch']})", flush=True)
    fam = socket.AF_INET6 if ":" in CFG["bind"] else socket.AF_INET
    Server.address_family = fam
    srv = Server((CFG["bind"], port), H)
    show = "127.0.0.1" if CFG["bind"] in ("0.0.0.0", "::") else CFG["bind"]
    print(f"cerebrum: open http://{show}:{port}/", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
