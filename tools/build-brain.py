#!/usr/bin/env python3
"""Rebuild static/assets/brain.bin from FreeSurfer fsaverage (TemplateFlow).

The repo already ships brain.bin; run this only to rebuild it from the original data.
usage: python3 tools/build-brain.py   (downloads 4 files, about 40 MB, into a temp folder)
"""
import os, subprocess, sys, tempfile, urllib.request
from pathlib import Path

BASE = "https://templateflow.s3.amazonaws.com/tpl-fsaverage/"
NAMES = [f"tpl-fsaverage_hemi-{h}_den-164k_{k}.gii" for h in "LR" for k in ("pial.surf", "sulc.shape")]
here = Path(__file__).resolve().parent
out = here.parent / "static" / "assets" / "brain.bin"
with tempfile.TemporaryDirectory() as d:
    for n in NAMES:
        print("download", n, flush=True)
        urllib.request.urlretrieve(BASE + n, os.path.join(d, n))
    subprocess.run([sys.executable, str(here / "gifti2bin.py"), d, str(out)], check=True)
print("wrote", out)
