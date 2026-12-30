# Cerebrum

Your storage as a living brain. Every file on the drives you choose becomes a neuron on a real
human cortex (FreeSurfer fsaverage). When files are read, written, created or deleted, their
neurons fire live. Hover any dot to see the file, click it to preview it, or search for any file.

- Plug in any storage: your home folder, extra drives, USB disks, or NAS shares mounted over SMB/NFS.
- Python 3.9+ standard library only. No install step and no build step.
- Private by default: it listens on 127.0.0.1, checks the Host header, hides secret-looking files
  (keys, tokens, `.env`, `.ssh`…), and reads file contents only when you open a preview.

## Quick start

```sh
git clone <this repo> cerebrum && cd cerebrum
cp cerebrum.example.json cerebrum.json     # then edit "sources"
python3 cerebrum/server.py                 # open http://127.0.0.1:8790/
```

With no `cerebrum.json` it shows your home folder.

## Adding storage

Each entry in `"sources"` is one folder:

| key | meaning |
|---|---|
| `id` | short unique name (a-z, 0-9, `-`, `_`) |
| `label` | what the legend shows |
| `path` | any folder this machine can read (`~` works) |
| `watch` | `auto` (default), `inotify` (Linux, local disks), `poll` (rescan and compare every `poll_seconds`; use for NAS shares, macOS, Windows) or `off` |
| `reads` | also show file reads (default `true`; turn off for busy drives) |
| `only` | index only these subfolders, e.g. `["etc", "var/log"]` |
| `color` | dot colour, e.g. `"#c8b0ff"` (default: from the theme) |

A NAS share: mount it first (for example `/mnt/nas/photos` over SMB or NFS), then add it with
`"watch": "poll"`. `auto` picks poll on network mounts by itself.

On Linux with large trees, you may need more inotify watches:
`sudo sysctl fs.inotify.max_user_watches=1048576`.

## Other machines (remote feeds)

`tools/cerebrum-feed.py` scans a folder on any machine and streams its file list into the
ingest socket (`$XDG_RUNTIME_DIR/cerebrum.sock`, mode 600). Nothing listens on the network.

```sh
ssh nas 'python3 - /volume1/photos --id photos --watch 300' < tools/cerebrum-feed.py \
  | socat - UNIX-CONNECT:$XDG_RUNTIME_DIR/cerebrum.sock
```

Remote sources appear in the brain and in search, but you cannot open or preview their files.
Other programs can also send events (`{"type":"ev",...}`) and metrics (`{"type":"metric","data":{"cpu":0.4}}`);
see the top of `cerebrum/server.py`.

## Run it all the time

- systemd (Linux): `deploy/cerebrum.service` (a user unit).
- Docker: edit `docker-compose.yml` (volumes) and `cerebrum.docker.json`, then `docker compose up -d`.
  Storage is mounted read-only and the port is published on 127.0.0.1 only.

## Viewing from another device

Keep it on 127.0.0.1 and use an SSH tunnel (`ssh -L 8790:127.0.0.1:8790 host`). If you do bind
to a LAN address, Cerebrum refuses to start without a `token`. Open
`http://host:8790/?token=…` once and the browser keeps it in a cookie. Add the address you use
to `"hosts"`. Do not put it on the public internet: it can show your files.

## Controls

`1`–`4` switch views (cortex, andromeda, genome, singularity) · `/` search · `Esc` close ·
WATCH IT GROW · SPLIT APART · theme button.

## Credits

- Brain surface: FreeSurfer fsaverage via TemplateFlow, licensed under the FreeSurfer license
  (`static/assets/LICENSE-fsaverage.txt`). Rebuild it with `python3 tools/build-brain.py`.
- three.js (MIT).
