"""Reproduce the v15 resize choice using only the real validation partition.

The renderer and weights remain frozen. All audit and public pages are used
solely as fingerprint exclusions. No scoring of their labels happens here.
"""
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from PIL import Image
import torch

ML=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ML/"training"),str(ML)]
from build_unified import Index, fingerprints, references
from train_mixed import partitions, scan, KINDS, CACHE
from server import normalize_canvas, paper_rgb
from unified_symbols import pixels, decode, load_sheet
from evaluate_unified import metrics


def controls():
    index=Index()
    for group,_,(digest,hashes) in references():
        index.add(group,digest,hashes,reference=True)
    result=[]
    for row in partitions()["validation"][1]:
        path=CACHE/"window_study"/(row["key"]+".png")
        digest,hashes=fingerprints(cv2.imread(str(path)))
        if row["split"]!="validation" or not index.add(row["label"],digest,hashes):
            raise ValueError("overlapping validation control "+row["label"])
        with Image.open(path) as src:
            gray=np.asarray(normalize_canvas(paper_rgb(src))[0].convert("L"))
        truth=[dict(kind=KINDS[int(k)],cx=x,cy=y,width=w,height=h,negative=False,angle=None)
               for k,x,y,w,h in scan(row)[1]]
        result.append((gray,truth))
    return result


@torch.inference_mode()
def sweep():
    cv2.setNumThreads(1)
    torch.set_num_threads(1)
    model,kinds,cuts=load_sheet()
    inputs=controls()
    results=[]
    for size in (512,448,384,320,288):
        for mode in ("normal","blur","thin"):
            examples=[]
            for gray,truth in inputs:
                h,w=np.rint(np.array(gray.shape)*size/max(gray.shape)).astype(int)
                work=cv2.resize(gray,(w,h),interpolation=cv2.INTER_AREA)
                if mode=="blur":
                    work=cv2.GaussianBlur(work,(3,3),.65)
                if mode=="thin":
                    work=cv2.addWeighted(work,.65,cv2.dilate(work,np.ones((3,3),np.uint8)),.35,0)
                page=np.zeros(((h+7)//8*8,(w+7)//8*8),np.uint8)
                page[:h,:w]=pixels(work)
                found=decode(model(torch.from_numpy(page)[None,None].float()/255),kinds,.14)[0]
                for p in found:
                    for k in ("cx","cy","width","height"):
                        p[k]*=320/size
                examples.append(("real",truth,found))
            data=metrics(examples,cuts)["classes"]
            classes=[data[k] for k in KINDS[6:] if data[k]["support"]]
            results.append(dict(size=size,mode=mode,AP50=float(np.mean([q["AP50"] for q in classes])),
                                TP=sum(q["TP"] for q in classes),FP=sum(q["FP"] for q in classes)))
    (CACHE/"v15/resize-validation.json").write_text(json.dumps(results,indent=2))
    print("Best validation AP50",max(results,key=lambda o:o["AP50"]))


if __name__=="__main__":
    sweep()
