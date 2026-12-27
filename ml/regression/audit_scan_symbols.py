"""Offline, full-pipeline fixture score on the unused mixed-detector scan partition."""
import json
import math
from contextlib import nullcontext
from pathlib import Path
import sys
from unittest.mock import patch

import cv2
import numpy as np
import torch

ML=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ML/"training"),str(ML)]
from train_mixed import partitions, CACHE, KINDS, scan, score
OUT=ML/"training/external_cache/v16"
import onnx_cpu
import server


def decoded_boxes(rows,scale):
    """Observe the same rotated NMS output before the class and interior filters."""
    from v17_contract import FURNITURE
    boxes=[]
    for row in rows:
        if row["kind"] not in FURNITURE:continue
        angle=math.radians(row["rotation"])
        c,s=abs(math.cos(angle)),abs(math.sin(angle))
        boxes.append(dict(type=row["kind"],score=row["score"],
                          cx=row["cx"]*scale,cy=row["cy"]*scale,
                          width=(row["w"]*c+row["h"]*s)*scale,
                          height=(row["h"]*c+row["w"]*s)*scale))
    return boxes


def coverage(items,boxes):
    """Count labeled targets with a plausible localization before classification.

    This is an optimistic diagnostic. A single detection can cover two targets,
    so this is never used in the release score.
    """
    from train_cad_furniture import iou
    totals=dict(any_class=0,correct_class=0)
    for cls,*b in boxes:
        if cls<6:continue
        target=np.asarray(b)
        matches=[item["type"] for item in items if
                 iou(np.array([item[k] for k in ("cx","cy","width","height")]),target)>=.5]
        totals["any_class"]+=bool(matches)
        totals["correct_class"]+=KINDS[int(cls)] in matches
    return totals


def audit():
    global OUT
    torch.set_num_threads(1)
    cv2.setNumThreads(1)
    server._device=torch.device("cpu")
    server._checkpoint_path=str(ML/"models/envisioner_review.pkl")
    if "--v17" in sys.argv:
        import server17 as pipeline
        OUT=ML/"training/external_cache/v17"
    else:
        server._model=onnx_cpu.structural_predictor(server._checkpoint_path)
        pipeline=server
    scans=partitions()["test"][1]
    truth=[]
    predictions=[]
    accepted=[]
    decoded=[]
    OUT.mkdir(exist_ok=True,parents=True)
    for row in scans:
        image=CACHE/"window_study"/(row["key"]+".png")
        # Observe the public path without replacing its decisions or running it twice.
        observe=(patch.object(pipeline,"objects",wraps=pipeline.objects)
                 if "--v17" in sys.argv else nullcontext())
        with observe as observed:
            raw=pipeline.run_inference(image.read_bytes(),image.name)
        truth.append(scan(row)[1])
        factor=320/max(raw["input"]["original_"+axis] for axis in ("width","height"))
        if observed is not None:
            decoded.append(decoded_boxes(observed.call_args.args[0],factor))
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
    stages={"proposed":predictions,"selected":accepted}
    if decoded:stages["after_nms"]=decoded
    for name,found in stages.items():
        counts={kind:score(found,truth,kind,0,KINDS) for kind in KINDS[6:]}
        result[name]=dict(classes=counts,total=np.sum(list(counts.values()),axis=0).tolist())
    result["layouts"]=[row["label"] for row in scans]
    if "--v17" in sys.argv:
        from hashlib import sha256
        result["manifest"]=sha256((ML/"models/v17/SHA256SUMS").read_bytes()).hexdigest()
        details=[coverage(items,boxes) for items,boxes in zip(decoded,truth,strict=True)]
        result["localization_coverage"]={k:sum(r[k] for r in details) for k in details[0]}
    print(result,flush=True)
    (OUT/"scan-pipeline-audit.json").write_text(json.dumps(result,indent=2))


if __name__=="__main__":
    audit()
