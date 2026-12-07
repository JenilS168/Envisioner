"""Fetch a deterministic, drawing-group-separated subset of FloorPlanCAD.

Fan et al., ICCV 2021. Source and attribution in ml/RELEASE.md.
Images and annotations stay in the local training cache.
"""
import hashlib
import json
import random
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REV = "b48e3b1932f987d053ab887f113b0a62959e943d"
BASE = f"https://huggingface.co/datasets/Voxel51/FloorPlanCAD/resolve/{REV}/"
CACHE = Path(__file__).resolve().parent / "external_cache"
KINDS = ("bed", "sofa", "table", "chair")


def fetch(name, target, base=BASE):
    if target.is_file():
        return
    for attempt in range(4):
        try:
            with urllib.request.urlopen(base + name, timeout=45) as response:
                content = response.read()
            if name.endswith(".png") and not content.startswith(b"\x89PNG\r\n\x1a\n"):
                raise ValueError("Invalid PNG for " + name)
            tmp = target.with_suffix(".part")
            tmp.write_bytes(content)
            tmp.replace(target)
            return
        except OSError:
            if attempt == 3:
                raise
            time.sleep(1 + attempt)


def prepare():
    CACHE.mkdir(exist_ok=True)
    labels = CACHE / "samples.json"
    fetch("samples.json", labels)
    if hashlib.sha256(labels.read_bytes()).hexdigest() != "c312b0078a23543f748926235cb94e690828f9c9c62c92f500c0dfb48e9fca67":
        raise ValueError("Annotation archive does not match pinned dataset")
    pools = {name: [] for name in ("train", "validation", "test")}
    for sample in json.loads(labels.read_bytes())["samples"]:
        path = sample["filepath"]
        if not re.fullmatch(r"data/\d+-\d+\.png", path):
            continue
        group = Path(path).stem.split("-")[0]
        bucket = int(hashlib.sha256(group.encode()).hexdigest()[:8], 16) % 10
        split = "test" if bucket == 0 else "validation" if bucket == 1 else "train"
        boxes = [[o["label"], *o["bounding_box"]] for o in sample["ground_truth"]["detections"]
                 if o["label"] in KINDS and min(o["bounding_box"][2:]) > 0]
        pools[split].append(dict(path=path, group=group, boxes=boxes))
    rng = random.Random(61206)
    result = {}
    for split, pool in pools.items():
        rng.shuffle(pool)
        quota = 100 if split == "train" else 12
        selected = {}
        for kind in (*KINDS, None):
            matches = [s for s in pool if (any(b[0] == kind for b in s["boxes"])
                                           if kind else not s["boxes"])]
            selected.update((s["path"], s) for s in matches[:quota])
        result[split] = list(selected.values())
    # The first 37 test drawings exposed a false-import regression. Reserve
    # additional drawing groups for the subsequent release verification.
    observed = {s["group"] for s in result["test"]}
    untouched = [s for s in pools["test"] if s["group"] not in observed]
    audit = {}
    for kind in (*KINDS,None):
        matches = [s for s in untouched if (any(b[0]==kind for b in s["boxes"])
                                            if kind else not s["boxes"])]
        audit.update((s["path"],s) for s in matches[:6])
    result["audit"] = list(audit.values())
    (CACHE / "data").mkdir(exist_ok=True)
    paths = [s["path"] for rows in result.values() for s in rows]
    with ThreadPoolExecutor(max_workers=6) as executor:
        list(executor.map(lambda name: fetch(name, CACHE / name), paths))
    (CACHE / "splits.json").write_text(json.dumps(result))
    ant_base = "https://huggingface.co/datasets/OldDelorean/AntPlan/resolve/9df530ccd37596c118589da140e33b48e4a82909/"
    for remote,local in (("examples/floorplan_211.png","ant211.png"),
                         ("examples/floorplan_211.svg","ant211_cropped.svg"),
                         ("svg/floorplan_211.svg","ant211.svg"),
                         ("labels/furniture/floorplan_211.txt","ant211.txt"),("data.yaml","ant_classes.yaml")):
        fetch(remote,CACHE/local,ant_base)
    print({name: len(rows) for name, rows in result.items()})


if __name__ == "__main__":
    prepare()
