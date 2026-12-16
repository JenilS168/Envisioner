"""Offline, full-pipeline fixture score on the unused mixed-detector scan partition."""
import json
from pathlib import Path
import sys

import cv2
import numpy as np
import torch

ML=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ML/"training"),str(ML)]
from train_mixed import partitions, CACHE, KINDS, scan, score
OUT=ML/"training/external_cache/v13"
import onnx_cpu
import server


def audit():
    torch.set_num_threads(1)
    cv2.setNumThreads(1)
    server._device=torch.device("cpu")
    server._checkpoint_path=str(ML/"models/envisioner_review.pkl")
    server._model=onnx_cpu.structural_predictor(server._checkpoint_path)
    scans=partitions()["test"][1]
    truth=[]
    predictions=[]
    accepted=[]
    OUT.mkdir(exist_ok=True,parents=True)
    for row in scans:
        image=CACHE/"window_study"/(row["key"]+".png")
        raw=server.run_inference(image.read_bytes(),image.name)
        truth.append(scan(row)[1])
        factor=320/max(raw["input"]["original_"+axis] for axis in ("width","height"))
        items=[]
        for obj in raw["furniture_candidates"]:
            item=dict(obj)
            for key in ("cx","cy","width","height"):
                item[key]*=factor
            items.append(item)
        predictions.append(items)
        accepted.append([p for p in items if not p.get("needs_review",True)])
        print(row["label"],len(truth[-1]),len(items),len(accepted[-1]),flush=True)
    # Only fixed fixtures are labelled in these SVGs. Do not score loose
    # furniture and do not count a counter as a sink (the box is different).
    result={}
    for name,found in (("proposed",predictions),("selected",accepted)):
        counts={kind:score(found,truth,kind,0,KINDS) for kind in KINDS[6:]}
        result[name]=dict(classes=counts,total=np.sum(list(counts.values()),axis=0).tolist())
    result["layouts"]=[row["label"] for row in scans]
    print(result,flush=True)
    (OUT/"scan-pipeline-audit.json").write_text(json.dumps(result,indent=2))


if __name__=="__main__":
    audit()
