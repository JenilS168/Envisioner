"""Evaluate unassisted joint-head transfer on the fixed real-scan audit.
This is an offline ablation, without semantic masks, filtering or v13 heads.
"""
import json
from pathlib import Path
import sys

import cv2
import numpy as np
import torch
from PIL import Image

ML=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ML/"training"),str(ML)]
from train_mixed import partitions, CACHE, KINDS as LEGACY, scan
from evaluate_unified import metrics
from server import paper_rgb, normalize_canvas
from unified_symbols import sheet_items, load_sheet


def run():
    cv2.setNumThreads(1)
    torch.set_num_threads(1)
    _,_,cuts=load_sheet()
    examples=[]
    ids=[]
    for row in partitions()["test"][1]:
        ids.append(row["label"])
        with Image.open(CACHE/"window_study"/(row["key"]+".png")) as src:
            image,_=normalize_canvas(paper_rgb(src))
        scale=320/max(image.size)
        truth=[]
        for kind,x,y,w,h in scan(row)[1]:
            truth.append(dict(kind=LEGACY[int(kind)],cx=x,cy=y,width=w,height=h,negative=False,angle=None))
        predictions=sheet_items(np.asarray(image.convert("L")))
        for p in predictions:
            for key in ("cx","cy","width","height"):
                p[key]*=scale
        examples.append(("real",truth,predictions))
    report=metrics(examples,cuts)["classes"]
    classes={k:{m:v for m,v in report[k].items() if m!="correct_rotation"} for k in LEGACY[6:]}
    labelled=[row for row in classes.values() if row["support"]]
    counts=[sum(c[k] for c in classes.values()) for k in ("TP","FP","FN")]
    result=dict(layouts=ids,classes=classes,total=counts,
                mAP50=float(np.mean([c["AP50"] for c in labelled])),
                mAP=float(np.mean([c["AP"] for c in labelled])),
                score_floor=.14)
    path=CACHE/"v15"/"joint-transfer.json"
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(result,indent=2))
    print(counts,result["mAP50"],result["mAP"])


if __name__=="__main__":
    run()
