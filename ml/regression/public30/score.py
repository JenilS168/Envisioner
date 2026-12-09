"""Compare editor geometry and reference vectors in a common 1024-unit frame."""
import base64
import io
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy.optimize import linear_sum_assignment

HERE = Path(__file__).resolve().parent
CACHE = HERE.parents[1] / "training/external_cache/public30"


def wall_coverage(source, target):
    """Fraction of source wall length covered by similarly oriented target walls."""
    length_hit = length_total = 0.0
    target = np.array(target).reshape(-1, 2, 2)
    v = target[:, 1] - target[:, 0]
    norm = np.linalg.norm(v, axis=1)
    for a, b in np.asarray(source):
        vec = b-a
        length = np.linalg.norm(vec)
        if length == 0:
            continue
        length_total += length
        eligible = (norm > 0) & (abs(v @ vec) >= np.cos(np.deg2rad(15))*norm*length)
        if not eligible.any():
            continue
        n = int(np.ceil(length / 2))
        points = a + ((np.arange(n)+0.5)/n)[:, None]*vec
        delta = points[:, None, :] - target[eligible, 0]
        t = ((delta*v[eligible]).sum(-1)/norm[eligible]**2).clip(0, 1)
        dist = np.linalg.norm(delta-t[:, :, None]*v[eligible], axis=2)
        length_hit += length * (dist.min(axis=1) <= 12).mean()
    return [float(length_hit), float(length_total)]


def matches(cost, allowed):
    if cost.size == 0:
        return 0
    rows, cols = linear_sum_assignment(np.where(allowed, cost, 1e6))
    return int(allowed[rows, cols].sum())


def openings(gt, pred, kind):
    def unpack(items):
        items = [o for o in items if o["type"] == kind]
        center = np.array([o["center"] for o in items]).reshape(-1, 2)
        axis = np.array([np.subtract(o["end"], o["start"]) for o in items]).reshape(-1, 2)
        return center, np.degrees(np.arctan2(axis[:, 1], axis[:, 0]))
    a, theta = unpack(gt)
    b, phi = unpack(pred)
    distance = np.linalg.norm(a[:, None] - b, axis=-1)
    angles = np.abs((theta[:, None] - phi + 90) % 180 - 90)
    return [matches(distance, (angles <= 15) & (distance <= 20)), len(a), len(b)]


def rooms(gt, pred):
    def mask(poly):
        canvas = np.zeros((256, 256), np.uint8)
        if len(poly) >= 3:
            cv2.fillPoly(canvas, [np.rint(np.asarray(poly)/4).astype(np.int32)], 1)
        return canvas
    a, b = list(map(mask, gt)), list(map(mask, pred))
    iou = np.zeros((len(a), len(b)))
    for i, ref in enumerate(a):
        for j, prediction in enumerate(b):
            iou[i, j] = (ref & prediction).sum() / max(1, (ref | prediction).sum())
    return [matches(1-iou, iou >= 0.75), len(a), len(b)]


def reference(case, key, image):
    record = json.loads((CACHE / (case["key"]+".gt.json")).read_bytes())
    # The original scan and SVG share pixel coordinates but can have different
    # page margins. The benchmark divided SVG coordinates by the SVG long edge.
    factor = 1.0
    if key.endswith(".scan"):
        svg = ET.parse(CACHE/(case["key"]+".svg")).getroot()
        x, y, w, h = map(float, svg.get("viewBox").split())
        assert x == y == 0
        factor = max(w, h) / max(image.size)
    def scaled(p):
        return (np.array(p)*factor).tolist()
    walls, hosted = [], []
    for w in record["gt"]["walls"]:
        a, b = scaled(w["start"]), scaled(w["end"])
        walls.append([a, b])
        for o in w["openings"]:
            hosted.append(dict(type=o["type"], center=scaled(o["center"]), start=a, end=b))
    return dict(walls=walls, openings=hosted, rooms=[scaled(r["polygon"]) for r in record["gt"]["rooms"]])


def fraction(pair):
    return pair[0]/pair[1] if pair[1] else 0.0


def preview(image, gt, pred):
    image.thumbnail((340, 300))
    scale = max(image.size)/1024
    panels = []
    for geometry in [None, gt, pred]:
        panel = image.copy()
        if geometry is not None:
            panel = Image.blend(panel, Image.new("RGB", panel.size, "white"), 0.72)
            draw = ImageDraw.Draw(panel)
            for a, b in geometry["walls"]:
                draw.line(tuple(v*scale for v in [*a, *b]), fill="#13446a", width=2)
            for o in geometry["openings"]:
                x, y = np.array(o["center"])*scale
                draw.ellipse((x-2, y-2, x+2, y+2), fill="#b94000" if o["type"]=="door" else "#008073")
        panels.append(panel)
    sheet = Image.new("RGB", (3*image.width+12, image.height), "#ecece8")
    for i, panel in enumerate(panels):
        sheet.paste(panel, (i*(image.width+6), 0))
    data = io.BytesIO()
    sheet.save(data, format="PNG")
    return base64.b64encode(data.getvalue()).decode("ascii")


def main():
    cases = json.loads((HERE/"manifest.json").read_bytes())
    results, articles = [], []
    for case in cases:
        keys = [case["key"]+".scan", case["key"]] if case["source"]=="cubi" else [case["key"]]
        for key in keys:
            pred = json.loads((CACHE/(key+".geometry.json")).read_bytes())
            with Image.open(CACHE/(key+".png")) as src:
                image = src.convert("RGB")
            gt = reference(case, key, image)
            r = dict(key=key, source=case["source"], band=case["band"], primary=key==keys[0],
                     wall_recall=wall_coverage(gt["walls"], pred["walls"]),
                     wall_precision=wall_coverage(pred["walls"], gt["walls"]),
                     door=openings(gt["openings"],pred["openings"],"door"),
                     window=openings(gt["openings"],pred["openings"],"window"),
                     room=rooms(gt["rooms"],pred["rooms"]),
                     imported_furniture=pred["furniture"], imported_stairs=pred["stairs"])
            r["pass"] = (min(fraction(r["wall_precision"]), fraction(r["wall_recall"])) >= 0.95
                         and all(len(set(r[k]))==1 for k in ("door","window","room")))
            results.append(r)
            if not r["primary"]:
                continue
            counts = " · ".join(f'{k.title()}s {r[k][0]}/{r[k][1]} matched, {r[k][2]-r[k][0]} extra'
                                for k in ("door","window","room"))
            folder = "../../training/external_cache/public30/"
            articles.append(f'<article><h2>{key}</h2><p>Wall coverage {fraction(r["wall_recall"]):.0%}. {counts}.</p>'
                            f'<img alt="Input, reference walls and openings, Envisioner result" src="data:image/png;base64,{preview(image,gt,pred)}">'
                            f'<p><a href="{folder}{key}.envisioner.json">Editable project</a> · '
                            f'<a href="{folder}{key}.glb">3D export</a></p></article>')
    (HERE/"scores.json").write_text(json.dumps(results, indent=2)+"\n")
    primary = [r for r in results if r["primary"]]
    cards = "".join(articles)
    table = []
    for title, entries in [("Original scans",[r for r in primary if r["source"]=="cubi"]),
                           ("ResPlan renderings",[r for r in primary if r["source"]=="res"]),
                           ("All plans",primary)]:
        values = []
        for key in ("wall_recall", "wall_precision"):
            values.append(f'{fraction(np.sum([r[key] for r in entries],axis=0)):.1%}')
        for key in ("door","window","room"):
            hit, expected, predicted = np.sum([r[key] for r in entries],axis=0)
            values.append(f"{hit}/{expected} ({predicted-hit} extra)")
        table.append('<tr>'+''.join(f'<td>{v}</td>' for v in [title,*values])+'</tr>')
    passes = sum(r["pass"] for r in primary)
    html = f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Envisioner public plan benchmark</title><style>body{{max-width:1050px;margin:3rem auto;padding:0 1rem;font:16px/1.5 system-ui;color:#182e36;background:#fafaf7}}article{{border-top:1px solid #abbcc0;padding:1rem 0}}img{{display:block;max-width:100%;height:auto}}td,th{{padding:0.4rem;text-align:left;border-bottom:1px solid #ccc}}table{{border-collapse:collapse}}a{{color:#115a79}}</style>
<h1>30 public floor plans</h1><p>All 30 exported to 3D. {passes} passed the full structural check under the tolerances below. All comparisons use default imports with no manual edits.</p>
<table><thead><tr><th>Input</th><th>Reference wall length found</th><th>Predicted length supported</th><th>Doors matched</th><th>Windows matched</th><th>Rooms matched</th></tr></thead><tbody>{''.join(table)}</tbody></table>
<p><strong>Furniture spot check from the plan-symbols-6 baseline.</strong> Plan 7037 shows beds in four bedrooms and six chairs at the dining table. The first conversion placed the dining table and two living-room chairs. It missed the bedroom beds and all six dining chairs. The reference sets do not provide comprehensive movable-furniture and stair labels, so a whole-batch accuracy figure for those categories is unavailable. <a href="../../training/external_cache/public30/cc5k_7037.scan.png">View the furnished source drawing</a>.</p>
<p>Each drawing shows the input, published reference and Envisioner result from left to right. Blue lines show walls. Orange dots mark doors and green dots mark windows. The project and 3D links open files in the adjacent benchmark cache.</p>
<details><summary>Selection, scoring and limits</summary><p>The test used 18 original CubiCasa scans and 12 clean ResPlan renderings, sampled reproducibly from low, middle and high wall-count groups in each public test split. Paired annotation renderings of the 18 scans were exported separately and appear only in the scores file. The structural network was pretrained on CubiCasa data. This run used the installed plan-symbols-6 pipeline without retraining.</p>
<p>Each image's longer edge was assigned 16 metres for conversion. Absolute dimensions and heights were not evaluated. Wall samples must lie within 1.17% of the image long edge with a direction difference of at most 15°. Openings match one-to-one by type, centre distance up to 1.95% of the long edge and wall direction within 15°. Rooms match one-to-one if polygons overlap by at least 75% intersection over union. A full pass requires at least 95% of wall length in both directions and every marked door, window and room matched, with zero extras. This screen approximates structural edit needs. The reference omits some visible features, and the test does not establish furniture or stair accuracy across styles.</p>
<p>Original scans by Kalervo et al. <a href="https://zenodo.org/records/2613548">CubiCasa5K</a>. Structural labels and benchmark renderings by He Zhang. <a href="https://huggingface.co/datasets/Tristan12138/cubicasa5k-skv4">CubiCasa skv4</a> · <a href="https://huggingface.co/datasets/Tristan12138/resplan-fp">ResPlan-FP</a>. Derived preview overlays are for local evaluation. Consult the linked sources for terms.</p></details>{cards}</html>"""
    (HERE/"report.html").write_text(html, encoding="utf-8")
    print("Structural passes:", passes)
    print(*table, sep="\n")


if __name__ == "__main__":
    main()
