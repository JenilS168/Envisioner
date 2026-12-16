"""Compare installed Phase 2 HTTP conversions with the frozen v12 editor exports."""
import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request, urlopen
from PIL import Image
import numpy as np

import score

HERE = Path(__file__).resolve().parent
ML = HERE.parents[1]
sys.path.insert(0,str(ML))
from test_server import _multipart_body


def run(port):
    cache = score.CACHE
    previous = cache.parent/"phase2/plan-symbols-12-frozen/public30"
    out = cache.parent/"phase2/plan-symbols-13/public30"
    key_path = cache.parent/"window_study/public30/keys.json"
    keys = json.loads(key_path.read_bytes())
    endpoint = f"http://127.0.0.1:{port}"
    version = json.load(urlopen(endpoint+"/health"))["pipeline_version"]
    if version=="plan-symbols-12":
        out,previous=previous,cache.parent/"phase2/plan-symbols-11/public30"
    else:
        assert version=="plan-symbols-13"
    out.mkdir(parents=True,exist_ok=True)
    times = []
    for key in keys:
        path = cache/(key+".png")
        body,ct = _multipart_body("image",path.name,path.read_bytes(),"image/png")
        start = time.perf_counter()
        req = Request(endpoint+"/convert",body,{"Content-Type":ct})
        with urlopen(req,timeout=240) as resp:
            raw = resp.read()
        times.append(time.perf_counter()-start)
        (out/(key+".raw.json")).write_bytes(raw)
        print(key,round(times[-1],2),flush=True)
    subprocess.run(["node","ml/regression/public30/export.mjs",str(out),str(key_path)],
                   cwd=ML.parent,check=True)
    rows = []
    for key,seconds in zip(keys,times):
        with Image.open(cache/(key+".png")) as image:
            gt = score.reference(dict(key=key.split(".")[0]),key,image)
        row = dict(plan=key,http_seconds=seconds)
        for label,folder in (("baseline",previous),("candidate",out)):
            pred = json.loads((folder/(key+".geometry.json")).read_bytes())
            raw = json.loads((folder/(key+".raw.json")).read_bytes())
            row[label] = dict(wall_recall=score.wall_coverage(gt["walls"],pred["walls"]),
                              wall_precision=score.wall_coverage(pred["walls"],gt["walls"]),
                              rooms=score.rooms(gt["rooms"],pred["rooms"]),
                              doors=score.openings(gt["openings"],pred["openings"],"door"),
                              windows=score.openings(gt["openings"],pred["openings"],"window"),
                              dangling=raw["counts"]["graph_true_dangling"],
                              furniture=pred["furniture"],stairs=pred["stairs"],
                              labels=len(raw.get("room_labels",[])),dimensions=len(raw.get("scale_suggestions",[])))
        rows.append(row)
    summary = {}
    for version in ("baseline","candidate"):
        summary[version] = {k:np.sum([r[version][k] for r in rows],axis=0).tolist() for k in rows[0][version]}
        summary[version]["passes"] = sum(
            all(len(set(r[version][k]))==1 for k in ("rooms","doors","windows"))
            and min(score.fraction(r[version][k]) for k in ("wall_recall","wall_precision"))>=.95 for r in rows)
    results = dict(summary=summary,http_median=float(np.median(times)),http_p95=float(np.percentile(times,95)),plans=rows)
    (out/"results.json").write_text(json.dumps(results,indent=2))
    print(json.dumps(summary))


if __name__=="__main__":
    run(int(sys.argv[1]))
