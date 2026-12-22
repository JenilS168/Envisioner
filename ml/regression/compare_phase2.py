"""Summarize actual HTTP responses, editor round trips and labelled AntPlan boxes."""
import ast
from collections import Counter
import json
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
from scipy.optimize import linear_sum_assignment

ROOT = Path(__file__).resolve().parents[1]/"training/external_cache"
RUNS = ROOT/"phase2"
VERSIONS = ["plan-symbols-15","plan-symbols-16"]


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


def ant_score(raw,auto=False):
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
    found = [p for p in raw["furniture_candidates"] if not auto or not p.get("needs_review",False)]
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
                wall_source=raw["input"]["wall_source"],timings=raw["timings"],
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
                pages[key]["auto_boxes"] = ant_score(raw,auto=True)
    assert len(pages)==51
    for metric in ("furniture","stairs","vertical","tiles"):
        stats["raw_"+metric] = sum(p[metric] for p in pages.values() if p["domain"]=="public30")
    for name,prefix in [("cubi","cc5k"),("resplan","resplan")]:
        sub = [r["candidate"] for r in results["plans"] if r["plan"].startswith(prefix)]
        stats[name] = {metric:np.sum([page[metric] for page in sub],axis=0).tolist()
                       for metric in ("rooms","doors","windows","dangling")}
        for metric in ("wall_precision","wall_recall"):
            hit,total=np.sum([page[metric] for page in sub],axis=0)
            stats[name][metric]=round(float(100*hit/total),4)
        stats[name]["passes"]=sum(all(len(set(s[k]))==1 for k in ("rooms","doors","windows"))
            and all(s[k][0]>=.95*s[k][1] for k in ("wall_precision","wall_recall")) for s in sub)
    return dict(stats=stats,pages=pages)


def report():
    before,after = (summarize(version) for version in VERSIONS)
    rows = read(RUNS/VERSIONS[1]/"public30/results.json")["plans"]
    assert all(row["baseline"]==old["candidate"] and row["plan"]==old["plan"]
               for row,old in zip(rows,read(RUNS/VERSIONS[0]/"public30/results.json")["plans"]))
    result = dict(before=before,after=after,geometry=rows)
    (RUNS/VERSIONS[1]/"comparison.json").write_text(json.dumps(result,indent=2))
    # Independent from the speed target. A faster run may still fail parity.
    assert len(rows)==30 and len(after["pages"])==51 and set(before["pages"])==set(after["pages"])
    assert after["stats"]["raw_stairs"]==0
    assert sum(k.startswith("resplan") and p["wall_source"]=="plan_bands"
               for k,p in after["pages"].items())==12
    for row in rows:
        if row["plan"].startswith("resplan"):
            assert row["candidate"]==row["baseline"],row["plan"]
    cubi=after["stats"]["cubi"]
    baseline=before["stats"]["cubi"]
    assert after["stats"]["passes"]>=before["stats"]["passes"]
    assert cubi["passes"]>=baseline["passes"]
    assert cubi["dangling"]<baseline["dangling"]
    assert cubi["windows"][2]-cubi["windows"][0]<baseline["windows"][2]-baseline["windows"][0]
    assert cubi["doors"][2]-cubi["doors"][0]<baseline["doors"][2]-baseline["doors"][0]
    assert sum(p["domain"]=="public30" and p["dimensions"]>0 for p in after["pages"].values())>3
    assert after["pages"]["style-plan5"]["dangling"]<before["pages"]["style-plan5"]["dangling"]
    protected={"cc5k_1319.scan":("rooms",),"cc5k_287.scan":("rooms",),
               "cc5k_7606.scan":("rooms",),"cc5k_5100.scan":("doors","windows")}
    for row in rows:
        for key in protected.get(row["plan"],()):
            assert row["baseline"][key]==row["candidate"][key],(row["plan"],key)
        if row["plan"]=="cc5k_2035.scan":
            assert row["candidate"]["dangling"]<=3
    assert cubi["wall_precision"]>=baseline["wall_precision"]
    assert cubi["wall_recall"]>=baseline["wall_recall"]
    for metric in ("rooms","windows","doors"):
        assert cubi[metric][1]==baseline[metric][1]
        assert cubi[metric][0]>=baseline[metric][0]
    for key in ("shaded","family_upscaled","style-plan5","style-plan6"):
        raw=read(RUNS/VERSIONS[1]/"extra"/(key+".raw.json"))
        flight,=raw["stair_candidates"]
        assert flight["type"]==("u_shape" if key=="style-plan6" else "straight"),key
        assert flight.get("needs_review") or flight.get("direction_verified"),key
        if key.startswith("style-"):
            assert flight.get("direction_verified"),key
    assert after["pages"]["ant211"]["boxes"]["matched"]>=before["pages"]["ant211"]["boxes"]["matched"]
    for key in ("color","stress1500","stress3500","stress4000","square16mp"):
        raw=read(RUNS/VERSIONS[1]/"extra"/(key+".raw.json"))
        assert sorted(r["name"] for r in raw["room_labels"])==["Bedroom","Bedroom","Hall"],key
        assert any(s["refLine"]["x1"]==s["refLine"]["x2"] and abs(s["refLengthMeters"]-12.8016)<.01
                   for s in raw["scale_suggestions"]),key
    for data in (before,after):
        print(data["stats"],data["pages"]["ant211"])
    if "--require-targets" in sys.argv:
        assert after["stats"]["passes"]>before["stats"]["passes"],"Public30 strict pass rate did not increase"
        assert cubi["passes"]>baseline["passes"],"CubiCasa strict pass rate did not increase"
    return result


if __name__=="__main__":
    report()

