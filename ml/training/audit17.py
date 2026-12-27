"""Calibrate on validation and score untouched groups with oriented IoU."""
from collections import Counter,defaultdict
from pathlib import Path
import json,math,sys
from hashlib import sha256
import cv2
import numpy as np
import torch

from pages17 import ROOT, ML, SOURCE, SHA, SPLITS, Index, references, fingerprints, digest, groups
from train17 import Fields,data,batch,checkpoint
from fields17 import CLASSES,decode,nms,WEIGHTS

def check_data(adapt=False):
    meta=json.loads((ROOT/"data.json").read_bytes())
    if digest(SOURCE)!=SHA or meta["source"]!=SHA:raise ValueError("annotation hash")
    index=Index()
    refs={}
    for name,path,(v,h) in references():
        refs[path]=v
        index.add(name,v,h,reference=True)
    if refs!=meta["references"]:raise ValueError("changed controls")
    allowed={k for k,_ in groups()}
    counts={}
    splits=dict(SPLITS)
    if adapt:
        splits["adapt"]=splits["train"]
        meta["splits"]["adapt"]=json.loads((ROOT/"adapt.json").read_bytes())
        train={row["group"] for row in meta["splits"]["train"]}
        if {row["group"] for row in meta["splits"]["adapt"]}!=train:raise ValueError("replay groups")
    for split,n in splits.items():
        hist=Counter()
        labels=Counter()
        if len(meta["splits"][split])!=n:raise ValueError("wrong split size")
        arrays=[np.load(ROOT/f"{split}_{name}.npy",mmap_mode="r") for name in ("images","fields","objects")]
        for row,img,field,objects in zip(meta["splits"][split],*arrays,strict=True):
            key=row["group"]
            pixel,h=fingerprints(cv2.cvtColor(img,cv2.COLOR_GRAY2BGR))
            label="adapt/"+key if split=="adapt" else key
            if key not in allowed or not index.add(label,pixel,h) or pixel!=row["pixels"] or row["phash"]!=h[0]:
                raise ValueError("duplicate, reserved or changed page "+key)
            if sha256(field.tobytes()+objects.tobytes()).hexdigest()!=row["targets"]:
                raise ValueError("changed annotation "+key)
            hist[row["style"]]+=1
            labels.update(CLASSES[int(t)-1] for t in objects[:,0] if t)
        if len(hist)!=24 or set(labels)!=set(CLASSES):raise ValueError("missing styles/classes")
        counts[split]=dict(layouts=n,styles=len(hist),instances=labels)
    return counts

def assess(net,split,limits=None):
    device=next(net.parameters()).device
    samples=data(split,device)
    gt=Counter()
    matches=defaultdict(list)
    pos=np.zeros(3)
    for ids in torch.arange(len(samples[0]),device=device).split(4):
        x,t,o=batch(samples,ids,1024,False)
        with torch.no_grad():g,p=net(x)
        mask=g[:,0]>0
        pos+=np.array([(mask&t[:,0].bool()).sum().item(),mask.sum().item(),t[:,0].sum().item()])
        for pred,truth in zip(p.cpu().numpy(),o.cpu().numpy()):
            boxes=defaultdict(list)
            for k,u,v,w,h,c,s,*_ in truth.tolist():
                if not k:continue
                name=CLASSES[int(k)-1]
                gt[name]+=1
                boxes[name].append(((u,v),(w,h),math.degrees(math.atan2(s,c))))
            for row in nms(decode(pred)):
                name=row["kind"]
                a=((row["cx"],row["cy"]),(row["w"],row["h"]),row["rotation"])
                best=0
                for i,b in enumerate(boxes[name]):
                    _,pts=cv2.rotatedRectangleIntersection(a,b)
                    if pts is None:continue
                    intersection=cv2.contourArea(cv2.convexHull(pts))
                    iou=intersection/(math.prod(a[1])+math.prod(b[1])-intersection)
                    if iou>best:best,idx=iou,i
                if best>=.5:boxes[name].pop(idx)
                matches[name].append((row["score"],best>=.5))
    report={}
    for k in CLASSES:
        det=sorted(matches[k],reverse=True)
        cum=np.cumsum([t for _,t in det])
        prec=cum/np.arange(1,len(cum)+1)
        recall=cum/max(1,gt[k])
        ap=float(np.mean([prec[recall>=p].max(initial=0) for p in np.linspace(0,1,101)]))
        if limits is None:
            best=(-1,.9)
            for cut in np.arange(.16,.9,.02):
                n=sum(s>=cut for s,_ in det)
                if n<5:continue
                f=2*cum[n-1]/(gt[k]+n)
                best=max(best,(f,round(float(cut),2)))
            cut=best[1]
        else:cut=limits[k]
        n=sum(s>=cut for s,_ in det)
        tp=int(cum[n-1]) if n else 0
        report[k]=dict(AP50=ap,support=gt[k],TP=tp,FP=n-tp,FN=gt[k]-tp,cut=cut)
    return dict(classes=report,AP50=float(np.mean([v["AP50"] for v in report.values()])),
                wall_precision=pos[0]/max(1,pos[1]),wall_recall=pos[0]/pos[2])

def run():
    import shutil
    cv2.setNumThreads(1)
    torch.set_num_threads(1)
    adapt="--adapt" in sys.argv
    counts=check_data(adapt)
    print({k:v["layouts"] for k,v in counts.items()},flush=True)
    net=Fields().eval().to("cuda" if torch.cuda.is_available() else "cpu")
    bundle=torch.load(checkpoint(adapt),map_location="cpu",weights_only=True)
    net.load_state_dict(bundle["state"])
    fields=json.loads((ROOT/"export.json").read_bytes())
    bands=json.loads((ROOT/"band_export.json").read_bytes())
    if fields.get("weights")!=digest(checkpoint(adapt)):raise ValueError("exported checkpoint mismatch")
    if adapt and not (fields["adapt"]==bundle["adapt"]==digest(ROOT/"adapt.json")):raise ValueError("adaptation")
    if fields["data"]!=digest(ROOT/"data.json") or bundle["data"]!=fields["data"]:raise ValueError("corpus")
    validation=assess(net,"validation")
    cuts={k:d["cut"] for k,d in validation["classes"].items()}
    test=assess(net,"test",cuts)
    print(validation["AP50"],test["AP50"],test["wall_precision"],test["wall_recall"])
    (ROOT/"metrics.json").write_text(json.dumps(dict(counts=counts,validation=validation,test=test),indent=2))
    WEIGHTS.mkdir(exist_ok=True)
    for name,rec in (("fields.onnx",fields),("bands.onnx",bands)):
        if rec["sha256"]!=digest(ROOT/name):raise ValueError(name)
        shutil.copyfile(ROOT/name,WEIGHTS/name)
    (WEIGHTS/"config.json").write_bytes((json.dumps(dict(classes=CLASSES,cuts=cuts,structure=fields,clean=bands,
        source=SHA,corpus=counts,metrics=digest(ROOT/"metrics.json")),indent=2)+"\n").encode())
    (WEIGHTS/"SHA256SUMS").write_bytes("".join(f"{digest(WEIGHTS/name)}  {name}\n"
                         for name in ("fields.onnx","bands.onnx","config.json")).encode())
if __name__=="__main__":
    run()
