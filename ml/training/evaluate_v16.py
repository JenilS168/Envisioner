"""Evaluate the v16 joint head. Calibration is disjoint from test and audit."""
import json
import sys
import cv2
import numpy as np
import torch
from train_v16 import OUT, KINDS, original, layouts, digest, provenance, SheetNet
from evaluate_unified import predictions, calibrate, metrics
from fixture_replay import LEGACY, load_train, resize, partitions, decode, pixels

POLISH="--polish" in sys.argv
WEIGHT=OUT/("polished_v16.pt" if POLISH else "unified_v16.pt")


def validation_scans(net):
    examples=[]
    for row in partitions()["validation"][1]:
        image,boxes=load_train(row)
        h,w=image.shape
        small=resize(image,448)
        view=np.zeros(tuple((i+7)//8*8 for i in small.shape),np.uint8)
        view[:len(small),:small.shape[1]]=pixels(small)
        found=decode(net(torch.from_numpy(view)[None,None].float()/255),KINDS,.14)[0]
        for p in found:
            for k in ("cx","cy","width","height"):
                p[k]*=(w/small.shape[1] if k in ("cx","width") else h/len(small))*320/max(w,h)
        truth=[dict(kind=LEGACY[int(k)],cx=x,cy=y,width=a,height=b,negative=False,angle=None)
               for k,x,y,a,b in boxes]
        examples.append(("real",truth,found))
    return examples


@torch.inference_mode()
def run(test):
    cv2.setNumThreads(1)
    torch.set_num_threads(3)
    split="test" if test else "validation"
    bundle=torch.load(WEIGHT if test else OUT/("polished.pt" if POLISH else "trained.pt"),map_location="cpu",weights_only=True)
    assert all(bundle[k]==v for k,v in provenance().items()) and bundle["kinds"]==KINDS
    net=SheetNet(len(KINDS)).eval()
    net.load_state_dict(bundle["state"])
    sets={"generated":predictions(net,split,original.rows),"layouts":predictions(net,split,layouts.rows)}
    if not test:
        proxy=sets["generated"]+sets["layouts"]
        cuts=calibrate(proxy)
        # On real fixed appliances require at least the synthetic cut and
        # limit isolated false positives using the disjoint scan validation set.
        sets["scans"]=validation_scans(net)
        from evaluate_unified import match
        _,det=match(sets["scans"])
        for kind in LEGACY[6:]:
            candidates=[]
            for t in range(25,100):
                keep=[h[0] for s,h,*_ in det[kind] if s>=t/100]
                if len(keep)>=4 and sum(keep)>=.70*len(keep):
                    candidates.append((sum(keep),sum(keep)-len(keep),-t))
            if candidates:
                cuts[kind]=max(cuts[kind],-max(candidates)[-1]/100)
        bundle["cuts"]=cuts
        torch.save(bundle,WEIGHT)
    results={}
    for name,examples in sets.items():
        result=metrics(examples,bundle["cuts"])
        keys=LEGACY[6:] if name=="scans" else KINDS
        supported=[result["classes"][k] for k in keys if result["classes"][k]["support"]]
        for field in ("AP50","AP"):
            result["all"]["m"+field]=round(sum(a[field] for a in supported)/len(supported),5)
        if name=="scans":
            result={"classes":{k:result["classes"][k] for k in keys},
                    "all":{k:v for k,v in result["all"].items() if k.startswith("mAP")}}
        result.update(pages=len(examples),epoch=bundle["epoch"],sha256=digest(WEIGHT))
        print(split,name,result["all"],flush=True)
        results[name]=result
    (OUT/(("polish_" if POLISH else "")+split+".json")).write_text(json.dumps(results,indent=2))


if __name__=="__main__":
    if [arg for arg in sys.argv[1:] if arg!="--polish"] not in (["--calibrate"],["--test"]):
        raise SystemExit("Use --calibrate or --test")
    run("--test" in sys.argv)
