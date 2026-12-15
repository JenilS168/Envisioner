"""Summarize actual HTTP responses, editor round trips and labelled AntPlan boxes."""
import ast
from collections import Counter
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
from scipy.optimize import linear_sum_assignment

ROOT = Path(__file__).resolve().parents[1]/"training/external_cache"
RUNS = ROOT/"phase2"
VERSIONS = ["plan-symbols-11","plan-symbols-12"]


def read(file):
    return json.loads(file.read_bytes())


def reference_boxes():
    # Labels use uncropped SVG coordinates. Preserve every class in the denominator.
    names = ast.literal_eval(next(line.split(":",1)[1].strip() for line in
        (ROOT/"ant_classes.yaml").read_text(encoding="utf8").splitlines() if line.startswith("names:")))
    full = ET.parse(ROOT/"ant211.svg").getroot()
    width,height = float(full.get("width")),float(full.get("height"))
    left,top,w,h = map(float,ET.parse(ROOT/"ant211_cropped.svg").getroot().get("viewBox").split())
    aliases = {"TV stand":"tv_console","washing machine":"washer_dryer","island":"kitchen_island",
               "countertop":"kitchen_counter","bookcase":"bookshelf","coffee table":"coffee_table"}
    rows = []
    for index,x,y,a,b in np.loadtxt(ROOT/"ant211.txt"):
        name = names[int(index)]
        rows.append(dict(type=aliases.get(name,name),cx=x*width-left,cy=y*height-top,
                         width=a*width,height=b*height))
    return rows,w,h


def ant_score(raw):
    boxes,w,h = reference_boxes()
    assert (w,h)==(raw["input"]["original_width"],raw["input"]["original_height"])
    def iou(a,b):
        if a["type"]!=b["type"]:
            return 0
        shared = 1.
        for center,length in (("cx","width"),("cy","height")):
            start = max(o[center]-o[length]/2 for o in (a,b))
            end = min(o[center]+o[length]/2 for o in (a,b))
            shared *= max(0,end-start)
        return shared/(a["width"]*a["height"]+b["width"]*b["height"]-shared)
    found = raw["furniture_candidates"]
    matrix = np.array([[iou(a,b) for b in found] for a in boxes])
    rows,cols = linear_sum_assignment(np.where(matrix>=.5,1-matrix,1e6))
    hits = [boxes[i]["type"] for i,j in zip(rows,cols) if matrix[i,j]>=.5]
    return dict(matched=len(hits),reference=len(boxes),proposed=len(found),
                matched_classes=dict(Counter(hits)))


def summarize(version):
    base = RUNS/version
    results = read(base/"public30/results.json")
    stats = results["summary"]["candidate"].copy()
    for metric in ("wall_precision","wall_recall"):
        hit,total = stats[metric]
        stats[metric] = round(100*hit/total,4)
    stats.update(http_median=results["http_median"],http_p95=results["http_p95"])
    pages = {}
    for domain in ("public30","extra"):
        folder = base/domain
        seconds = ({p["plan"]:p["http_seconds"] for p in results["plans"]}
                   if domain=="public30" else read(folder/"times.json"))
        for key,time in seconds.items():
            raw = read(folder/(key+".raw.json"))
            geometry = read(folder/(key+".geometry.json"))
            assert (folder/(key+".glb")).stat().st_size>20
            assert not any("text unavailable" in w for w in raw["warnings"])
            dims = raw["scale_suggestions"]
            pages[key] = dict(domain=domain,seconds=round(time,3),tiles=raw["input"].get("detail_tiles",0),
                walls=len(raw["segments_original_px"]),dangling=raw["counts"]["graph_true_dangling"],
                doors=sum(o["type"]=="door" for o in raw["opening_candidates"]),
                windows=sum(o["type"]=="window" for o in raw["opening_candidates"]),
                labels=[p["name"] for p in raw["room_labels"]],dimensions=len(dims),
                vertical=sum(p["refLine"]["x1"]==p["refLine"]["x2"] for p in dims),
                furniture=len(raw["furniture_candidates"]),stairs=len(raw["stair_candidates"]),
                auto_furniture=geometry["furniture"],auto_stairs=geometry["stairs"],
                furniture_types=dict(Counter(p["type"] for p in raw["furniture_candidates"])),
                stair_types=dict(Counter(p.get("type","straight") for p in raw["stair_candidates"])))
            if key=="ant211":
                pages[key]["boxes"] = ant_score(raw)
    assert len(pages)==(50 if version==VERSIONS[-1] else 49)
    for metric in ("furniture","stairs","vertical","tiles"):
        stats["raw_"+metric] = sum(p[metric] for p in pages.values() if p["domain"]=="public30")
    for name,prefix in [("cubi","cc5k"),("resplan","resplan")]:
        sub = [r["candidate"] for r in results["plans"] if r["plan"].startswith(prefix)]
        stats[name] = {metric:np.sum([page[metric] for page in sub],axis=0).tolist()
                       for metric in ("rooms","doors","windows","dangling")}
    return dict(stats=stats,pages=pages)


def report():
    before,after = (summarize(version) for version in VERSIONS)
    rows = read(RUNS/VERSIONS[1]/"public30/results.json")["plans"]
    assert all(row["baseline"]==old["candidate"] and row["plan"]==old["plan"]
               for row,old in zip(rows,read(RUNS/VERSIONS[0]/"public30/results.json")["plans"]))
    result = dict(before=before,after=after,geometry=rows)
    (RUNS/VERSIONS[1]/"comparison.json").write_text(json.dumps(result,indent=2))
    for data in (before,after):
        print(data["stats"],data["pages"]["ant211"])
    return result


if __name__=="__main__":
    report()

