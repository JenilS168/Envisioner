"""Train a lightweight wall/door/window detector on the ResPlan-FP training split."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import tarfile
import time
from urllib.request import urlopen
import shutil

import cv2
import numpy as np
import torch

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from plan_bands import PlanBands

CACHE = ML/"training/external_cache/v11"
URL = "https://huggingface.co/datasets/Tristan12138/resplan-fp/resolve/6c1feb7592621280b68fe752e2118b2908e189c3/"
FILES = {"train.jsonl":"b80e5d364fb6c39a4f5325d1944bc4f48e13b4e84ea6b6f995aa013a17758e62",
         "images_train.tar":"72605073685362d9a1580e9425309e2a45f33d0b839d8140260a678a6a6a308d"}


def labels(walls):
    target = np.zeros((6,256,256),np.uint8)
    for wall in walls:
        x,y = wall["start"]
        u,v = wall["end"]
        vertical = int(abs(u-x)<abs(v-y))
        if min(abs(u-x),abs(v-y))>.26*max(abs(u-x),abs(v-y)):
            continue
        def draw(i,a,b,c,d):
            cv2.line(target[i],(round(a/4),round(b/4)),(round(c/4),round(d/4)),1<<i,2)
        draw(vertical,x,y,u,v)
        for mark in wall["openings"]:
            a,b = mark["center"]
            r = mark["width"]/2
            dx,dy = (0,r) if vertical else (r,0)
            draw((2 if mark["type"]=="door" else 4)+vertical,a-dx,b-dy,a+dx,b+dy)
    return np.bitwise_or.reduce(target,axis=0)


def prepare():
    CACHE.mkdir(exist_ok=True,parents=True)
    for name,digest in FILES.items():
        path = CACHE/name
        if not path.exists():
            temp = path.with_suffix(".partial")
            with urlopen(URL+name,timeout=90) as r,temp.open("wb") as f:
                shutil.copyfileobj(r,f)
            temp.replace(path)
        if sha256(path.read_bytes()).hexdigest()!=digest:
            raise ValueError("Unexpected data hash for "+name)
    excluded = {r["id"] for r in json.loads((ML/"regression/public30/manifest.json").read_bytes())}
    rows = {r["image"]:r for r in map(json.loads,(CACHE/"train.jsonl").read_bytes().splitlines())}
    splits = dict(train=[],validation=[],holdout=[])
    seen = set()
    data = np.lib.format.open_memmap(CACHE/"bands.npy","w+",np.uint8,(len(rows),2,256,256))
    with tarfile.open(CACHE/"images_train.tar") as archive:
        for item in archive:
            if not item.isfile() or item.name not in rows:
                continue
            row = rows.pop(item.name)
            if row["id"] in excluded:
                continue
            image = cv2.imdecode(np.frombuffer(archive.extractfile(item).read(),np.uint8),0)
            assert image.shape==(256,256) and row["frame"]==1024
            digest = sha256(image).hexdigest()
            if digest in seen:
                continue
            i=len(seen)
            seen.add(digest)
            data[i,0]=255-image
            data[i,1]=labels(row["gt"]["walls"])
            bucket=int(digest[:8],16)%100
            split="holdout" if bucket<5 else "validation" if bucket<10 else "train"
            splits[split].append(dict(index=i,id=row["id"],digest=digest))
            if i%2500==0:
                print("Prepared",i,flush=True)
    if rows:
        raise ValueError("Missing plan images")
    data.flush()
    (CACHE/"bands-split.json").write_text(json.dumps(splits))
    print({k:len(v) for k,v in splits.items()})


def run(args):
    torch.manual_seed(1142)
    torch.set_num_threads(2)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    gpu = device.type=="cuda"
    data = torch.from_numpy(np.load(CACHE/"bands.npy",mmap_mode="c")).to(device)
    splits=json.loads((CACHE/"bands-split.json").read_bytes())
    def ids(group):
        return torch.tensor([p["index"] for p in splits[group]],device=device)
    train=ids("train")
    val=ids("validation")
    model=PlanBands().to(device,memory_format=torch.channels_last)
    optimizer=torch.optim.AdamW(model.parameters(),lr=.002,fused=gpu)
    schedule=torch.optim.lr_scheduler.CosineAnnealingLR(optimizer,args.epochs,eta_min=.00015)
    bits=(1<<torch.arange(6,device=device))[None,:,None,None]
    weight=torch.tensor([2,2,6,6,6,6],device=device)[:,None,None]
    def batch(indices,augment=False,step=0):
        sample=data.index_select(0,indices)
        if augment:
            if step%2:
                sample=sample.flip(-1)
            if step%4<2:
                sample=sample.flip(-2)
            if step%8<4:
                sample=sample.transpose(-2,-1)
        x=sample[:,:1].float()/255
        y=(sample[:,1:2].bitwise_and(bits)!=0).float()
        if augment:
            if step%8<4:
                y=y.view(-1,3,2,256,256).flip(2).view(-1,6,256,256)
            x=x*(.68+.48*torch.rand(len(x),1,1,1,device=device))+.055*torch.rand(len(x),1,1,1,device=device)
        return x.contiguous(memory_format=torch.channels_last),y

    @torch.inference_mode()
    def measure(group):
        model.eval()
        counts = torch.zeros((3,6),device=device,dtype=torch.float64)
        for indices in group.split(48):
            x,y=batch(indices)
            pred=model(x).sigmoid()>.63
            counts+=torch.stack([(pred*y).sum((0,2,3)),pred.sum((0,2,3)),y.sum((0,2,3))])
        hit,offered,total=counts.cpu().numpy().reshape(3,3,2).sum(2)
        return dict(zip(("wall","door","window"),(2*hit/(offered+total)).tolist()))
    if args.evaluate:
        model.load_state_dict(torch.load(CACHE/"plan_bands.pt",map_location=device,weights_only=True))
        print("Holdout",measure(ids("holdout")))
        return
    best=-1
    history=[]
    for epoch in range(args.epochs):
        t=time.perf_counter()
        model.train()
        for step,indices in enumerate(train[torch.randperm(len(train),device=device)].split(args.batch)):
            x,y=batch(indices,True,step)
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type=device.type,dtype=torch.bfloat16,enabled=gpu):
                logits=model(x)
            loss=torch.nn.functional.binary_cross_entropy_with_logits(logits.float(),y,pos_weight=weight)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),3)
            optimizer.step()
            if step==0 or step%100==0:
                print("Batch",step,"loss",float(loss.detach()),"elapsed",round(time.perf_counter()-t,2),flush=True)
                if not torch.isfinite(loss):
                    raise ValueError("Unstable model")
            if args.feasibility_test:
                print("Passed single-batch check on",device,"without writing weights")
                return
        schedule.step()
        score=measure(val)
        print("Epoch",epoch+1,score,"seconds",round(time.perf_counter()-t,2),flush=True)
        history.append(score)
        if sum(score.values())>best:
            best=sum(score.values())
            torch.save(model.state_dict(),CACHE/"plan_bands.pt")
        (CACHE/"bands-scores.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--prepare",action="store_true")
    p.add_argument("--feasibility_test",action="store_true")
    p.add_argument("--evaluate",action="store_true")
    p.add_argument("--epochs",type=int,default=8)
    p.add_argument("--batch",type=int,default=48)
    args=p.parse_args()
    if args.prepare:
        prepare()
    else:
        run(args)
