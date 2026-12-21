"""Frozen prediction protocol. --calibrate opens only validation. --test reads frozen cuts."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
import math
import sys
import cv2
import numpy as np
import torch

from build_unified import ML, ROOT, OUT, rows
from vector_pages import KINDS, STYLES, STAIRS, DOORS, WINDOWS, FURNITURE
sys.path.insert(0,str(ML))
from unified_symbols import SheetNet, pixels, decode

WEIGHT=OUT/"unified_v14.pt"
IOUS=np.arange(50,100,5)/100


def box(o):
    if "polygon" in o:
        p=np.array(o["polygon"])
        return np.r_[p.min(0),p.max(0)]
    x,y,w,h=[o[k] for k in ("cx","cy","width","height")]
    return np.array([x-w/2,y-h/2,x+w/2,y+h/2])


def predictions(net,split,source=rows):
    batch=[]
    examples=[]
    def flush():
        x=np.stack([pixels(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)) for im,_ in batch])
        with torch.inference_mode():
            result=decode(net(torch.from_numpy(x[:,None]).float()/255),KINDS)
        for (_,row),detections in zip(batch,result):
            examples.append((row["style"],row["objects"],detections))
        batch.clear()
    for im,row in source(split):
        batch.append((im,row))
        if len(batch)==24:
            flush()
    if batch:
        flush()
    return examples


def match(examples):
    """Greedy, one to one, descending confidence within (page, class), per IoU."""
    truth=defaultdict(int)
    det=defaultdict(list)
    for style,labels,preds in examples:
        lookup=defaultdict(list)
        for o in labels:
            if not o["negative"]:
                lookup[o["kind"]].append(o)
                truth[o["kind"]]+=1
        used=[set() for _ in IOUS]
        for p in preds:
            k=p["kind"]
            a=box(p)
            candidates=[]
            for o in lookup[k]:
                b=box(o)
                wh=np.maximum(0,np.minimum(a[2:],b[2:])-np.maximum(a[:2],b[:2]))
                inter=wh.prod()
                iou=inter/((a[2:]-a[:2]).prod()+(b[2:]-b[:2]).prod()-inter)
                if iou>=.5:
                    candidates.append((iou,o))
            candidates.sort(key=lambda pair:-pair[0])
            hits=[]
            direction=False
            for j,t in enumerate(IOUS):
                hit=next((o for iou,o in candidates if iou>=t and id(o) not in used[j]),None)
                hits.append(hit is not None)
                if hit is not None:
                    used[j].add(id(hit))
                    if j==0:
                        direction=p["angle"]==hit["angle"]
            det[k].append((p["score"],hits,direction,p["orientation"],style))
    return truth,det


def calibrate(examples):
    # Require the 95% Wilson lower bound to exceed .90. Directional stairs
    # need both a correct class/box and a verified quarter-turn.
    _,det=match(examples)
    cuts={}
    for k in KINDS:
        choices=[]
        for cut in range(25,100):
            rows=[h[0] and (k not in STAIRS or d) for s,h,d,r,_ in det[k]
                  if s>=cut/100 and (k not in STAIRS or r>=.8)]
            n=len(rows)
            if n<40:
                continue
            p=sum(rows)/n
            z=1.96
            lower=(p+z*z/(2*n)-z*math.sqrt((p*(1-p)+z*z/(4*n))/n))/(1+z*z/n)
            if lower>=.90:
                choices.append((sum(rows),sum(rows)-n,cut/100))
        cuts[k]=max(choices,default=(0,0,1.01))[2]
    return cuts


def metrics(examples,cuts):
    truth,det=match(examples)
    data={}
    for k in KINDS:
        found=sorted(det[k],key=lambda p:-p[0])
        hits=np.array([x[1] for x in found],dtype=float).reshape(-1,len(IOUS))
        tp=hits.cumsum(0)
        p=tp/np.arange(1,len(hits)+1)[:,None]
        r=tp/max(1,truth[k])
        aps=np.array([np.where(r>=t,p,0).max(axis=0,initial=0) for t in np.linspace(0,1,101)]).mean(0)
        selected=[(h[0],d) for s,h,d,rot,_ in found if s>=cuts[k] and (k not in STAIRS or rot>=.8)]
        ok=sum(h for h,d in selected)
        data[k]=dict(support=truth[k],cut=cuts[k],AP50=round(aps[0],5),AP=round(aps.mean(),5),
                     TP=ok,FP=len(selected)-ok,FN=truth[k]-ok,
                     precision=round(ok/len(selected),5) if selected else None,
                     recall=round(ok/max(1,truth[k]),5),correct_rotation=sum(h and d for h,d in selected))
    def aggregate(keys):
        def total(field):
            return sum(data[k][field] for k in keys)
        tp,fp,fn=map(total,("TP","FP","FN"))
        return dict(mAP50=round(total("AP50")/len(keys),5),mAP=round(total("AP")/len(keys),5),
                    TP=tp,FP=fp,FN=fn,precision=round(tp/max(1,tp+fp),5),recall=round(tp/max(1,tp+fn),5),
                    rotations=total("correct_rotation"))
    return dict(classes=data,all=aggregate(KINDS),loose=aggregate(FURNITURE[:6]+("desk",)),
                fixed=aggregate(FURNITURE[6:15]+("washer_dryer",)),doors=aggregate(DOORS),
                windows=aggregate(WINDOWS),stairs=aggregate(STAIRS))


def evaluate(split):
    cv2.setNumThreads(1)
    torch.set_num_threads(3)
    weight=OUT/"trained.pt" if split=="validation" else WEIGHT
    bundle=torch.load(weight,map_location="cpu",weights_only=True)
    assert bundle["kinds"]==KINDS and bundle["corpus"]==sha256((ROOT/"audit.json").read_bytes()).hexdigest()
    net=SheetNet(len(KINDS)).eval()
    net.load_state_dict(bundle["state"])
    examples=predictions(net,split)
    if split=="validation":
        bundle["cuts"]=calibrate(examples)
        torch.save(bundle,WEIGHT)
    result=metrics(examples,bundle["cuts"])
    result.update(epoch=bundle["epoch"],split=split,sha256=sha256(WEIGHT.read_bytes()).hexdigest(),
                  styles={style:metrics([row for row in examples if row[0]==style],bundle["cuts"])["all"]
                          for style in STYLES})
    (OUT/(split+".json")).write_text(json.dumps(result,indent=2))
    print(split,result["epoch"],result["all"],result["stairs"])


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    args=parser.add_mutually_exclusive_group(required=True)
    args.add_argument("--calibrate",action="store_true")
    args.add_argument("--test",action="store_true")
    evaluate("validation" if parser.parse_args().calibrate else "test")
