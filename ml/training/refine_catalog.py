"""Fine-tune the frozen catalog head in an isolated local research run."""
import argparse
import json
from collections import Counter
from hashlib import sha256
from pathlib import Path
import random
import time

from PIL import Image
import numpy as np
import torch
from torch.nn import functional as F

from train_catalog_recognition import MAPPING
from train_cad_furniture import ML, CACHE, FurnitureNet, batch, load, infer, score
from dense_symbols import overlaps
from cad_furniture import fixture_supported

OUT=CACHE/"v11"
ORIGINAL=ML/"models/phase2/catalog_cad.pt"


def prepare(download):
    import re
    from concurrent.futures import ThreadPoolExecutor
    from prepare_cad_furniture import fetch
    raw=(CACHE/"samples.json").read_bytes()
    if sha256(raw).hexdigest()!="c312b0078a23543f748926235cb94e690828f9c9c62c92f500c0dfb48e9fca67":
        raise ValueError("Invalid annotations")
    groups={"train":[],"validation":[],"test":[]}
    for item in json.loads(raw)["samples"]:
        path=item["filepath"]
        if not re.fullmatch(r"data/\d+-\d+\.png",path):
            continue
        boxes=[[MAPPING[b["label"]],*b["bounding_box"]] for b in item["ground_truth"]["detections"]
               if b["label"] in MAPPING and min(b["bounding_box"][2:])>0]
        if not boxes and not (CACHE/path).exists():
            continue
        stem=Path(path).stem.split("-")[0]
        k=int(sha256(stem.encode()).hexdigest()[:8],16)%10
        groups["test" if k==0 else "validation" if k==1 else "train"].append(dict(path=path,boxes=boxes))
    if download:
        with ThreadPoolExecutor(5) as pool:
            list(pool.map(lambda name:fetch(name,CACHE/name),[r["path"] for rows in groups.values() for r in rows]))
    # The old models used the same hash buckets. Preserve train priority when
    # filtering identical images across drawings so old training data cannot leak.
    seen=set()
    for key,rows in groups.items():
        filtered=[]
        for row in rows:
            with Image.open(CACHE/row["path"]) as picture:
                digest=sha256(picture.convert("RGB").tobytes()).hexdigest()
            if digest not in seen:
                seen.add(digest)
                filtered.append(dict(**row,digest=digest))
        groups[key]=filtered
        print(key,len(filtered),Counter(b[0] for r in filtered for b in r["boxes"]),flush=True)
    (OUT/"catalog-split.json").write_text(json.dumps(groups))
    return groups


def evaluate(model,pages,kinds,thresholds=None):
    model.eval()
    predictions=[infer(model,im,1,[.12]*len(kinds),kinds) for im,_ in pages]
    truth=[boxes for _,boxes in pages]
    summary={}
    for i,kind in enumerate(kinds):
        if thresholds is None:
            options=[]
            for cut in range(15,100,5):
                tp,fp,fn=score(predictions,truth,kind,cut/100,kinds)
                if tp>=5 and tp/(tp+fp)>=.85:
                    options.append((tp,-fp,cut/100))
            threshold=max(options,default=(0,0,1.01))[2]
        else:
            threshold=thresholds[i]
        summary[kind]=dict(cut=threshold,counts=score(predictions,truth,kind,threshold,kinds))
    return summary


def run(args):
    OUT.mkdir(exist_ok=True)
    rng=random.Random(1143)
    torch.manual_seed(1143)
    torch.set_num_threads(2)
    device="cuda" if torch.cuda.is_available() else "cpu"
    original=torch.load(ORIGINAL,weights_only=True,map_location="cpu")
    kinds=original["kinds"]
    n=len(kinds)
    model=FurnitureNet(kinds)
    model.load_state_dict(original["model"])
    model.to(device,memory_format=torch.channels_last)
    if args.evaluate:
        groups=json.loads((OUT/"catalog-split.json").read_bytes())
        pages=load(groups["test"],kinds)
        result={}
        candidate=torch.load(OUT/"catalog.pt",weights_only=True,map_location="cpu")
        for version,weights in (("v10",original),("candidate",candidate)):
            model.load_state_dict(weights["model"])
            result[version]=evaluate(model,pages,kinds,weights["thresholds"])
            print(version,result[version])
        # Measure only the two supplemental heads in their runtime order,
        # before the other furniture, shape and stair checks in the editor.
        merged=[[] for _ in pages]
        for name,weights,allow in (("original_review",original,{"table","wardrobe","sink"}),
                ("combined_review",candidate,{"table","wardrobe","sink","toilet"})):
            model.load_state_dict(weights["model"])
            cuts=[v if kind in allow else 1.01 for kind,v in zip(kinds,weights["thresholds"],strict=True)]
            for (im,_),objects in zip(pages,merged,strict=True):
                for item in infer(model,im,1,cuts,kinds):
                    if name=="combined_review" and not fixture_supported(im,1,item):
                        continue
                    if not any(overlaps(other,item) for other in objects):
                        objects.append(item)
            result[name]={k:score(merged,[boxes for _,boxes in pages],k,0,kinds) for k in kinds}
        (OUT/"catalog-test.json").write_text(json.dumps(result,indent=2))
        return
    groups=prepare(args.download)
    rows=load(groups["train"],kinds)
    val=load(groups["validation"],kinds)
    opt=torch.optim.AdamW(model.parameters(),lr=.00064)
    sched=torch.optim.lr_scheduler.CosineAnnealingLR(opt,args.epochs,eta_min=.00007)
    best=-1
    history=[]
    for epoch in range(1,args.epochs+1):
        start=time.perf_counter()
        model.train()
        rng.shuffle(rows)
        for j in range(0,len(rows),24):
            im,truth,reg,mask=batch(rows[j:j+24],device,rng,n)
            out=model(im[:,None])
            p=out[:,:n].sigmoid().clamp(1e-5,1-1e-5)
            pos=truth==1
            heat=-(pos*(1-p)**2*p.log()+(~pos)*(1-truth)**4*p**2*(1-p).log()).sum()
            size=F.smooth_l1_loss(out[:,n:n+2],reg[:,:2],reduction="none")
            offset=(out[:,n+2:].sigmoid()-reg[:,2:]).abs()
            loss=(heat+((size+offset)*mask[:,None]).sum())/pos.sum().clamp_min(1)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),10,error_if_nonfinite=True)
            opt.step()
            if args.feasibility_test:
                print("Single batch passed",float(loss.detach()),device)
                return
        sched.step()
        if epoch%4 and epoch!=args.epochs:
            continue
        scores=evaluate(model,val,kinds)
        matched=sum(x["counts"][0] for x in scores.values())
        history.append(dict(epoch=epoch,validation=scores))
        print(epoch,"matched",matched,"seconds",round(time.perf_counter()-start,2),flush=True)
        if matched>best:
            best=matched
            torch.save(dict(model=model.state_dict(),kinds=kinds,thresholds=[scores[k]["cut"] for k in kinds],
                            epoch=epoch),OUT/"catalog.pt")
        (OUT/"catalog-history.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--download",action="store_true")
    p.add_argument("--evaluate",action="store_true")
    p.add_argument("--feasibility_test",action="store_true")
    p.add_argument("--epochs",type=int,default=28)
    run(p.parse_args())
