"""Replay 21 local Phase 2 cases and validate every GLB."""
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

from PIL import Image

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from test_server import _multipart_body

CACHE = ML/"training/external_cache"


def cases():
    result = dict(ant211=CACHE/"ant211.png",color=ML/"fixtures/plan_a_colored_residential.jpg",
                  shaded=ML/"fixtures/shaded_family_plan.png")
    for folder,keys in [("complex",["compact","garage","stairs","color"]),("symbol",["compact","stepped"]),
                        ("style",["plan"+str(i) for i in range(1,8)])]:
        for key in keys:
            result[folder+"-"+key] = ML/"regression"/(folder+"_review")/(key+".png")
    for size in (1500,3500,4000):
        with Image.open(result["color"]) as im:
            path = CACHE/("stress"+str(size)+".png")
            im.resize(tuple(round(n*size/max(im.size)) for n in im.size)).save(path)
            result[path.stem] = path
    with Image.open(result["shaded"]) as im:
        path = CACHE/"family_upscaled.png"
        im.resize(tuple(round(n*2000/max(im.size)) for n in im.size)).save(path)
        result[path.stem]=path
    with Image.open(result["stress4000"]) as im:
        page=Image.new("L",(4000,4000),255)
        page.paste(im.convert("L"),((4000-im.width)//2,0))
        path=CACHE/"square16mp.png"
        page.save(path)
        result[path.stem]=path
    return result


def run(port):
    endpoint = f"http://127.0.0.1:{port}"
    version = json.load(urlopen(endpoint+"/health",timeout=10))["pipeline_version"]
    if version not in ("plan-symbols-12","plan-symbols-13"):
        raise ValueError(version)
    out = CACHE/"phase2"/(version+"-frozen" if version=="plan-symbols-12" else version)/"extra"
    out.mkdir(exist_ok=True,parents=True)
    times = {}
    for key,path in cases().items():
        mime = "image/png" if path.suffix==".png" else "image/jpeg"
        body,ct = _multipart_body("image",path.name,path.read_bytes(),mime)
        start = time.perf_counter()
        req = Request(endpoint+"/convert",body,{"Content-Type":ct})
        with urlopen(req,timeout=240) as response:
            raw = response.read()
        times[key] = round(time.perf_counter()-start,3)
        (out/(key+".raw.json")).write_bytes(raw)
        print(key,times[key],json.loads(raw)["counts"]["graph_true_dangling"],flush=True)
    (out/"times.json").write_text(json.dumps(times))
    (out/"keys.json").write_text(json.dumps(list(times)))
    subprocess.run(["node","ml/regression/public30/export.mjs",str(out),str(out/"keys.json")],
                   cwd=ML.parent,check=True)


if __name__=="__main__":
    run(int(sys.argv[1]))

