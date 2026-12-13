"""One-to-one same-class box evaluation of the production furniture pipeline."""
import ast
import hashlib
import xml.etree.ElementTree as ET
import json
from pathlib import Path
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from cad_furniture import KINDS, paper_rgb, suggestions
from furniture_detection import detect_furniture
from prepare_cad_furniture import CACHE
from train_cad_furniture import score


def ant_reference():
    label_line = next(line for line in (CACHE/"ant_classes.yaml").read_text().splitlines()
                      if line.startswith("names:"))
    names = ast.literal_eval(label_line.split(":",1)[1].strip())
    full = ET.parse(CACHE/"ant211.svg").getroot()
    x0,y0,cw,ch = map(float,ET.parse(CACHE/"ant211_cropped.svg").getroot().get("viewBox").split())
    width,height = float(full.get("width")),float(full.get("height"))
    boxes = []
    for line in (CACHE/"ant211.txt").read_text().splitlines():
        index,cx,cy,w,h = map(float,line.split())
        kind = names[int(index)]
        if kind in ("coffee table","side table","dressing table"): kind = "table"
        if kind == "armchair": kind = "chair"
        if kind in KINDS:
            boxes.append([kind,((cx-w/2)*width-x0)/cw,((cy-h/2)*height-y0)/ch,w*width/cw,h*height/ch])
    return dict(path="ant211.png",boxes=boxes)


def predictions(rows, previous):
    import dense_symbols
    from furniture_detection import templates
    from furniture_detection import merge_suggestions
    dense_symbols.WEIGHTS = ML_MODELS / ("dense_symbols_v1.npz" if previous else "dense_symbols_v2.npz")
    for cached in (templates,dense_symbols.filters,dense_symbols.grouped_filters,dense_symbols.appearances,dense_symbols.detail_bank):
        cached.cache_clear()
    def predict(row):
        with Image.open(CACHE/row["path"]) as source:
            image = paper_rgb(source)
        original = detect_furniture(image)
        items = original if previous else merge_suggestions(original,suggestions(image))
        boxes = []
        for kind,x,y,w,h in row["boxes"]:
            lo,hi = np.clip([x,y],0,1), np.clip([x+w,y+h],0,1)
            dims = np.array(image.size)
            boxes.append([KINDS.index(kind), *((lo+hi)/2*dims), *((hi-lo)*dims)])
        return items,np.array(boxes).reshape(-1,5)
    # Share immutable filters; avoid spawning nested OpenCV worker pools.
    templates()
    dense_symbols.filters()
    with ThreadPoolExecutor(max_workers=3) as executor:
        return tuple(zip(*executor.map(predict,rows)))


ML_MODELS = Path(__file__).resolve().parents[1] / "models"


def evaluate(rows):
    results = {}
    for name in ("previous","updated"):
        pred,truth = predictions(rows, name == "previous")
        results[name] = {}
        for key,items in (("all",pred),("default",[[p for p in page if not p.get("needs_review")] for page in pred])):
            results[name][key] = {kind:score(items,truth,kind) for kind in KINDS}
    return results


def independent_audit(splits):
    def content_key(row):
        with Image.open(CACHE/row["path"]) as source:
            rgb = paper_rgb(source)
            return rgb.size,hashlib.sha256(rgb.tobytes()).hexdigest()

    seen = {content_key(row) for name in ("train","validation","test") for row in splits[name]}
    independent = []
    for row in splits["audit"]:
        key = content_key(row)
        if key not in seen:
            independent.append(row)
            seen.add(key)
    return {"drawings":[row["path"] for row in independent], "scores":evaluate(independent)}


if __name__ == "__main__":
    import torch
    import cv2
    cv2.setNumThreads(1)
    torch.set_num_threads(1)
    splits = json.loads((CACHE/"splits.json").read_bytes())
    audit_path = Path(__file__).with_name("independent_furniture_audit.json")
    audit_path.write_text(json.dumps(independent_audit(splits),indent=2)+"\n")
    if "--audit-only" in sys.argv:
        print(audit_path)
        sys.exit(0)
    result = {"cad_drawings":len(splits["test"]),"metric":"TP, FP, FN at same-class IoU >= 0.50",
              "cad":evaluate(splits["test"])}
    result["audit_drawings"] = len(splits["audit"])
    result["audit"] = evaluate(splits["audit"])
    if (CACHE/"ant211.txt").is_file():
        result["ant211"] = evaluate([ant_reference()])
    out = Path(__file__).with_name("furniture_evaluation.json")
    out.write_text(json.dumps(result,indent=2)+"\n")
    print(out.read_text())
