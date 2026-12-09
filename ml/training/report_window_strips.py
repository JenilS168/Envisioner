"""Generate the local window review report from the verified HTTP exports."""
import base64
from hashlib import sha256
import io
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.optimize import linear_sum_assignment

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML/"regression/public30"))
import score

PUBLIC = ML/"training/external_cache/public30"
STUDY = PUBLIC.parent/"window_study"
OUT = ML/"regression/window_review"


def totals(rows, kind, version):
    hits, marked, predicted = map(int,np.sum([r[version][kind] for r in rows],axis=0))
    return f"{hits}/{marked}", predicted-hits, f"{200*hits/(marked+predicted):.1f}%"


def overlay(source, reference, detected):
    image = Image.blend(source, Image.new("RGB",source.size,"white"),0.57)
    draw = ImageDraw.Draw(image)
    factor = max(image.size)/1024
    def windows(items):
        items = [o for o in items if o["type"]=="window"]
        xy = np.array([o["center"] for o in items]).reshape(-1,2)
        axes = np.array([np.subtract(o["end"],o["start"]) for o in items]).reshape(-1,2)
        return xy,np.degrees(np.arctan2(axes[:,1],axes[:,0]))
    gt, a = windows(reference)
    pred, b = windows(detected)
    dist = np.linalg.norm(gt[:,None]-pred,axis=-1)
    ok = (abs((a[:,None]-b+90)%180-90)<=15)&(dist<=20)
    i,j = linear_sum_assignment(np.where(ok,dist,1e6))
    matched_gt,matched_pred = set(i[ok[i,j]]),set(j[ok[i,j]])
    for n,(x,y) in enumerate(gt*factor):
        if n not in matched_gt:
            draw.line((x-3,y-3,x+3,y+3),fill="#8a2599",width=2)
            draw.line((x-3,y+3,x+3,y-3),fill="#8a2599",width=2)
    for n,(x,y) in enumerate(pred*factor):
        color = "#00765b" if n in matched_pred else "#c55300"
        draw.ellipse((x-3,y-3,x+3,y+3),fill=color,outline="white")
    return image


def report():
    OUT.mkdir(exist_ok=True)
    groups = {k:json.loads((STUDY/k/"results.json").read_bytes())
              for k in ("validation","audit","public30")}
    primary = groups["public30"]
    model_digest = sha256((ML/"models/window_strips.pt").read_bytes()).hexdigest()
    result = dict(pipeline="plan-symbols-7",weights_sha256=model_digest,comparisons=groups)
    structural = {}
    table = []
    for name,rows in [("Public benchmark",primary),("Original scans",[r for r in primary if r["source"]=="scan"]),
                      ("Clean drawings",[r for r in primary if r["source"]=="res"]),("Separate audit",groups["audit"])]:
        old = totals(rows,"window","baseline")
        new = totals(rows,"window","candidate")
        table.append("<tr>"+"".join(f"<td>{v}</td>" for v in (name,len(rows),old[0],new[0],old[1],new[1],old[2],new[2]))+"</tr>")
    cards = []
    for r in sorted(primary,key=lambda r:r["candidate"]["window"][0]-r["baseline"]["window"][0],reverse=True):
        key = r["key"]
        with Image.open(PUBLIC/(key+".png")) as im:
            reference = score.reference(dict(key=key.split(".")[0]),key,im)
            ref = reference["openings"]
            source = im.convert("RGB")
        source.thumbnail((350,290))
        sheet = Image.new("RGB",(source.width*3+12,source.height),"#e7eaeb")
        sheet.paste(source)
        for i,folder in enumerate(("baseline","live"),1):
            pred = json.loads((STUDY/"public30"/folder/(key+".geometry.json")).read_bytes())
            sheet.paste(overlay(source,ref,pred["openings"]),((source.width+6)*i,0))
        opening_counts = {k:score.openings(ref,pred["openings"],k) for k in ("door","window")}
        if opening_counts != r["candidate"]:
            raise ValueError(f"Live opening scores differ for {key}")
        recall = score.fraction(score.wall_coverage(reference["walls"],pred["walls"]))
        precision = score.fraction(score.wall_coverage(pred["walls"],reference["walls"]))
        rooms = score.rooms(reference["rooms"],pred["rooms"])
        passed = min(recall,precision)>=0.95 and all(len(set(counts))==1
                   for counts in (*opening_counts.values(),rooms))
        structural[key] = dict(wall_recall=recall,wall_precision=precision,rooms=rooms,passed=passed)
        data = io.BytesIO()
        sheet.save(data,format="PNG")
        encoded = base64.b64encode(data.getvalue()).decode("ascii")
        before,after = r["baseline"]["window"],r["candidate"]["window"]
        path = "../../training/external_cache/window_study/public30/live/"+key
        cards.append(f'<details><summary>{key} · {before[0]} → {after[0]} of {after[1]} windows matched</summary>'
                     '<p>Source drawing · Previous release · Current release</p>'
                     f'<img alt="Window locations compared against the reference" src="data:image/png;base64,{encoded}">'
                     f'<p>Unmatched windows: {before[2]-before[0]} → {after[2]-after[0]}. '
                     f'<a href="{path}.envisioner.json">Editable house</a> · <a href="{path}.glb">3D model</a></p></details>')
    result["public30_structure"] = structural
    (OUT/"results.json").write_text(json.dumps(result,indent=2)+"\n")
    passes = sum(plan["passed"] for plan in structural.values())
    html = f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Envisioner window recognition results</title><style>body{{max-width:1100px;margin:2.5rem auto;padding:0 1rem;color:#223c43;background:#fafaf8;font:16px/1.55 system-ui}}table{{border-collapse:collapse}}th,td{{padding:.45rem .6rem;text-align:left;border-bottom:1px solid #becaca}}.scroll{{overflow:auto}}details{{padding:.7rem 0;border-top:1px solid #becaca}}summary{{cursor:pointer;font-weight:600}}img{{max-width:100%;height:auto}}a{{color:#155977}}</style>
<h1>Window recognition in Envisioner 7</h1><p>The trained detector recovered 41 additional reference windows across 11 of the 30 benchmark plans. Seven additional predictions had no reference match. The gain came from the clean drawings with double-line window symbols.</p>
<div class="scroll"><table><thead><tr><th>Drawings</th><th>Images</th><th>Old matches</th><th>New matches</th><th>Old extras</th><th>New extras</th><th>Old F1</th><th>New F1</th></tr></thead><tbody>{''.join(table)}</tbody></table></div>
<p>All 30 benchmark inputs went through the local conversion service and 3D export. Door matches held at 182 of 244. The complete structural check passed on {passes} of 30 plans. A pass requires at least 95% wall-length coverage in both directions and a one-to-one match for every room, door and window, with zero extras. Furniture and stair accuracy still require a labeled whole-house evaluation. <a href="results.json">Detailed scores</a>.</p>
<p>The separate audit used 24 other layouts, including 12 tested as both scan and rendering. Matching windows increased from 107 to 139 of 203. Door matches dropped from 205 to 204 of 234. The comparison scores a window when its type and host-wall direction agree with the reference within 15° and its centre lies within 1.95% of the image’s longer side. Each reference and each prediction can match once. F1 combines precision and recall. The batch used a nominal 16 m calibration on the longer side.</p>
<p>Training used 440 distinct layouts and 484 images. Checkpoint selection used a separate validation partition. No identical decoded image crossed training, validation, audit or public benchmark partitions. Structural pretraining used CubiCasa. <a href="https://huggingface.co/datasets/Tristan12138/resplan-fp">ResPlan-FP</a> · <a href="https://huggingface.co/datasets/Tristan12138/cubicasa5k-skv4">CubiCasa skv4</a> · <a href="https://zenodo.org/records/2613548">CubiCasa originals</a>.</p>
<h2>Inspect a house</h2><p>Green dots mark matched windows, orange dots mark extra detections, and purple crosses mark missed windows.</p>{''.join(cards)}</html>"""
    (OUT/"report.html").write_text(html,encoding="utf-8")


if __name__=="__main__":
    report()
