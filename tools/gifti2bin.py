#!/usr/bin/env python3
"""Convert FreeSurfer fsaverage (TemplateFlow, den-164k) pial surfaces + sulcal depth to brain.bin for Cerebrum.

brain.bin (little-endian): magic 'CRBR', u32 hemispheres(2); per hemisphere: u32 nv, u32 nt,
f32[nv*3] positions (Cerebrum frame: x right, y up, z front; scaled), u32[nt*3] triangles, f32[nv] sulc.
usage: gifti2bin.py <dir with tpl-fsaverage_hemi-{L,R}_den-164k_{pial.surf,sulc.shape}.gii> <out brain.bin>
"""
import base64, struct, sys, zlib, xml.etree.ElementTree as ET
from array import array

DT = {"NIFTI_TYPE_FLOAT32": "f", "NIFTI_TYPE_INT32": "i", "NIFTI_TYPE_UINT8": "B"}

def arrays(path):
    out = []
    for da in ET.parse(path).getroot().iter("DataArray"):
        data = da.find("Data").text.strip()
        raw = base64.b64decode(data)
        if da.get("Encoding") == "GZipBase64Binary":
            raw = zlib.decompress(raw)
        a = array(DT[da.get("DataType")]); a.frombytes(raw)
        if da.get("Endian") == "BigEndian":
            a.byteswap()
        out.append((da.get("Intent"), a))
    return out

d, dst = sys.argv[1], sys.argv[2]
hemis = []
for h in "LR":
    surf = arrays(f"{d}/tpl-fsaverage_hemi-{h}_den-164k_pial.surf.gii")
    pos = next(a for i, a in surf if i == "NIFTI_INTENT_POINTSET")
    tri = next(a for i, a in surf if i == "NIFTI_INTENT_TRIANGLE")
    sulc = arrays(f"{d}/tpl-fsaverage_hemi-{h}_den-164k_sulc.shape.gii")[0][1]
    hemis.append((pos, tri, sulc))
allp = [v for p, _, _ in hemis for v in p]
xs, ys, zs = allp[0::3], allp[1::3], allp[2::3]
c = [(min(v) + max(v)) / 2 for v in (xs, ys, zs)]
S = 2.9 / (max(ys) - min(ys))                # anterior-posterior length -> 2.9 units
with open(dst, "wb") as f:
    f.write(b"CRBR" + struct.pack("<I", 2))
    for pos, tri, sulc in hemis:
        nv, nt = len(pos) // 3, len(tri) // 3
        out = array("f")
        for k in range(nv):
            x, y, z = pos[3 * k] - c[0], pos[3 * k + 1] - c[1], pos[3 * k + 2] - c[2]
            out.extend((x * S, z * S, y * S))         # RAS -> (right, up, front)
        f.write(struct.pack("<II", nv, nt)); f.write(out.tobytes())
        f.write(array("I", tri).tobytes()); f.write(array("f", sulc).tobytes())
print(dst, "scale", round(S, 5), "bbox mm", [round(max(v) - min(v), 1) for v in (xs, ys, zs)])
