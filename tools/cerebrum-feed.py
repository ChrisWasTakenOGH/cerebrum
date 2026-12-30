#!/usr/bin/env python3
"""Feed another machine's storage into Cerebrum.

Scans a folder and prints one {"type":"index"} line, then (with --watch N) rescans every N
seconds and prints {"type":"ev"} lines for what changed. Pipe it into the Cerebrum ingest socket:

  # same machine (a folder you do not want Cerebrum to open or preview):
  python3 cerebrum-feed.py /srv/media --id media | socat - UNIX-CONNECT:$XDG_RUNTIME_DIR/cerebrum.sock
  # another machine, over SSH (nothing listens on the network):
  ssh nas 'python3 - /volume1/photos --id photos --watch 300' < cerebrum-feed.py \\
      | socat - UNIX-CONNECT:$XDG_RUNTIME_DIR/cerebrum.sock

Remote sources show up in the brain and the search, but their files cannot be opened or
previewed from Cerebrum (it only has their names, sizes and dates).
Python 3.6+ standard library only.
"""
import argparse, json, os, sys, time

ap = argparse.ArgumentParser()
ap.add_argument("path")
ap.add_argument("--id", required=True, help="short id: a-z, 0-9, - or _")
ap.add_argument("--label", default="")
ap.add_argument("--watch", type=int, default=0, help="rescan every N seconds and send changes (0 = once)")
ap.add_argument("--skip", default=".ssh,.gnupg,.git,node_modules,__pycache__,@eaDir,#recycle,.Trash-1000")
a = ap.parse_args()
skip = set(x for x in a.skip.split(",") if x)
root = os.path.realpath(a.path)


def scan():
    dirs, files, stack = [[-1, ""]], [], [(0, root)]
    while stack:
        di, path = stack.pop()
        try:
            it = os.scandir(path)
        except OSError:
            continue
        with it:
            for e in it:
                if e.name in skip:
                    continue
                try:
                    if e.is_symlink():
                        continue
                    if e.is_dir(follow_symlinks=False):
                        dirs.append([di, e.name]); stack.append((len(dirs) - 1, e.path))
                    elif e.is_file(follow_symlinks=False):
                        st = e.stat(follow_symlinks=False)
                        files.append([di, e.name, st.st_size, int(st.st_mtime)])
                except OSError:
                    continue
    return {"id": a.id, "label": a.label or a.id.upper(), "root": root, "dirs": dirs, "files": files}


def flat(s):
    dp = [""] * len(s["dirs"])
    for i, (p, n) in enumerate(s["dirs"]):
        dp[i] = "" if p < 0 else (dp[p] + "/" + n if dp[p] else n)
    return {(dp[d] + "/" + n if dp[d] else n): (sz, mt) for d, n, sz, mt in s["files"]}


def send(obj):
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n"); sys.stdout.flush()


s = scan(); send({"type": "index", "source": s}); prev = flat(s)
while a.watch > 0:
    time.sleep(a.watch)
    s = scan(); cur = flat(s)
    evs = [{"s": a.id, "p": p, "o": "create"} for p in cur.keys() - prev.keys()]
    evs += [{"s": a.id, "p": p, "o": "delete"} for p in prev.keys() - cur.keys()]
    evs += [{"s": a.id, "p": p, "o": "write"} for p in cur.keys() & prev.keys() if cur[p] != prev[p]]
    if evs:
        send({"type": "index", "source": s})
        for i in range(0, len(evs), 2000):
            send({"type": "ev", "events": evs[i:i + 2000]})
    prev = cur
