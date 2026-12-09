"""Compare a window candidate to the shipped opening pipeline, after editor host assignment."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import numpy as np
from PIL import Image
import torch

from prepare_window_strips import CACHE, ML, PUBLIC
sys.path.insert(0,str(ML))
sys.path.insert(0,str(ML/"regression/public30"))
import score
import server
import window_strips
from cad_furniture import paper_rgb


def study_cases(split):
    cases = json.loads((CACHE/"cases.json").read_text())
    return [c for source in ("res","cubi","scan")
            for c in [v for v in cases if v["split"]==split and v["source"]==source][:12]]


def process(cases, image_dir, output, public):
    base_dir, new_dir = output/"baseline", output/"candidate"
    for folder in (base_dir,new_dir):
        folder.mkdir(parents=True,exist_ok=True)
    model = window_strips.strip_network()
    model.load_state_dict(torch.load(CACHE/"window_strips.pt", map_location="cpu",weights_only=True))
    model.eval()
    torch.set_num_threads(4)
    with patch.object(window_strips,"classifier",return_value=model):
        for case in cases:
            key = case["key"]
            path = image_dir/(key+".png")
            base_file = base_dir/(key+".raw.json")
            if public:
                raw = json.loads((image_dir/(key+".raw.json")).read_bytes())
            elif base_file.exists():
                raw = json.loads(base_file.read_bytes())
            else:
                if server._model is None:
                    server._device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
                    server._checkpoint_path = str(ML/"models/envisioner_review.pkl")
                    server._model = server.load_model(server._checkpoint_path,server._device)
                # Both sides start with the same graph and original openings.
                # The disjoint study here measures openings. These independent
                # symbol passes run after wall/opening extraction in the server.
                # The public benchmark below uses archived full-pipeline results.
                with (patch.object(server,"refine_windows",side_effect=lambda items,*_:items,create=True),
                      patch.object(server,"detect_furniture",return_value=[]),
                      patch.object(server,"suggestions",return_value=[]),
                      patch.object(server,"detect_stairs",return_value=[])):
                    raw = server.run_inference(path.read_bytes(),path.name)
            base_file.write_text(json.dumps(raw))
            with Image.open(path) as im:
                gray = np.asarray(paper_rgb(im).convert("L"))
            scale = 512/max(gray.shape)
            updated = window_strips.refine_windows(raw["opening_candidates"],raw["segments_original_px"],gray,scale)
            (new_dir/(key+".raw.json")).write_text(json.dumps(dict(raw,opening_candidates=updated)))
    key_file = output/"keys.json"
    key_file.write_text(json.dumps([c["key"] for c in cases]))
    for folder in (base_dir,new_dir):
        subprocess.run(["node","ml/regression/public30/export.mjs",str(folder),str(key_file)],
                       cwd=ML.parent,check=True,stdout=subprocess.DEVNULL)
    results = []
    for c in cases:
        key = c["key"]
        if public:
            with Image.open(image_dir/(key+".png")) as im:
                gt = score.reference(dict(key=c["label"]),key,im)["openings"]
        else:
            rec = json.loads((CACHE/(c["label"]+".json")).read_bytes())
            with Image.open(image_dir/(key+".png")) as im:
                factor = c.get("svg_side",max(im.size))/max(im.size)
            gt = [dict(type=o["type"],center=np.array(o["center"])*factor,start=w["start"],end=w["end"])
                  for w in rec["walls"] for o in w["openings"]]
        row = dict(key=key,source=c["source"])
        for version,folder in (("baseline",base_dir),("candidate",new_dir)):
            pred = json.loads((folder/(key+".geometry.json")).read_bytes())
            row[version] = {k:score.openings(gt,pred["openings"],k) for k in ("window","door")}
            if version=="candidate":
                old = json.loads((base_dir/(key+".geometry.json")).read_bytes())
                assert all(pred[k]==old[k] for k in ("walls","rooms","furniture","stairs"))
        results.append(row)
    (output/"results.json").write_text(json.dumps(results,indent=2))
    for source in sorted({r["source"] for r in results}):
        for kind in ("window","door"):
            print(source,kind,*[np.sum([r[version][kind] for r in results if r["source"]==source],axis=0).tolist()
                               for version in ("baseline","candidate")])


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("split",choices=["validation","audit","public30"])
    args = parser.parse_args()
    public = args.split=="public30"
    if public:
        base = json.loads((ML/"regression/public30/manifest.json").read_text())
        cases = [dict(key=c["key"]+(".scan" if c["source"]=="cubi" else ""),label=c["key"],
                      source="scan" if c["source"]=="cubi" else "res") for c in base]
    else:
        cases = study_cases(args.split)
    process(cases,PUBLIC if public else CACHE,CACHE/args.split,public)
