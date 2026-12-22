"""Balanced v16 transfer with linear warm-up and cosine decay."""
import json
import sys
import time
import cv2
import numpy as np
import torch
from torch.optim.lr_scheduler import CosineAnnealingLR, LinearLR, SequentialLR
import build_unified as original
import scan_pages as layouts
from fixture_replay import BASE, PARENT, LEGACY, digest, OUT, KINDS
from train_unified import dataset, objective, SheetNet


def provenance():
    return dict(parent=PARENT,tiles=digest(OUT/"tiles.json"),corpus=digest(original.ROOT/"audit.json"),
                layouts=digest(layouts.ROOT/"audit.json"))


def tile_rows(split):
    meta=json.loads((OUT/"tiles.json").read_bytes())
    tiles=np.load(OUT/"tiles.npy",mmap_mode="r")
    for img,row in zip(tiles,meta["tiles"],strict=True):
        if (row["group"]=="pack")!=(split=="packs"):continue
        yield cv2.cvtColor(img,cv2.COLOR_GRAY2BGR),row


def train(dry=False,polish=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    torch.manual_seed(16016)
    if digest(BASE)!=PARENT:raise ValueError("changed v15")
    device="cuda" if torch.cuda.is_available() else "cpu"
    net=SheetNet(len(KINDS)).to(device,memory_format=torch.channels_last)
    parent=OUT/"trained.pt" if polish else BASE
    net.load_state_dict(torch.load(parent,weights_only=True,map_location="cpu")["state"])
    partial=torch.tensor([k in LEGACY[6:] for k in KINDS],device=device)
    sources=[(original.rows,"train",24),(layouts.rows,"train",12),
             (tile_rows,"packs",4),(tile_rows,"real",8)]
    if polish:
        # Reduce reuse of the small annotated scan pool after adaptation.
        sources=[(src,split,n) for (src,split,_),n in zip(sources,(28,16,2,2))]
    prefix="polished" if polish else "trained"
    groups=[dataset(split,device,n if dry else None,source,64) for source,split,n in sources]
    validation=[dataset("validation",device,48 if dry else None,src,64) for src in [original.rows,layouts.rows]]
    print(device,[len(g[0]) for g in groups],flush=True)
    opt=torch.optim.AdamW(net.parameters(),lr=.00024 if polish else .00065)
    steps=1 if dry else (150 if polish else 200)
    epochs=15 if polish else 34
    warm=steps*3
    lr=SequentialLR(opt,[LinearLR(opt,start_factor=.08,total_iters=warm),
                         CosineAnnealingLR(opt,steps*epochs-warm,eta_min=.000012)],milestones=[warm])
    best=float("inf")
    history=[]
    for epoch in range(epochs):
        start=time.monotonic()
        net.train()
        batches=[]
        for (images,_),(_,_,n) in zip(groups,sources):
            ids=torch.randperm(len(images),device=device)
            batches.append(ids.repeat(1+steps*n//len(images))[:steps*n].view(steps,n))
        for ids in zip(*batches):
            x,y=[torch.cat([pair[k][idx] for pair,idx in zip(groups,ids)]) for k in range(2)]
            x=x.float()/255*torch.empty(len(x),1,1,1,device=device).uniform_(.77,1.09)
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda",dtype=torch.bfloat16,enabled=device=="cuda"):
                logits=net(x)
            loss=objective(logits.float(),y,sources[-1][-1],partial)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),10,error_if_nonfinite=True)
            opt.step()
            lr.step()
            if dry:
                print("Finite update",loss.item())
                return
        net.eval()
        with torch.inference_mode():
            vals=[sum(len(x)*objective(net(x.float()/255),y) for x,y in zip(a.split(48),b.split(48))).item()/len(a)
                  for a,b in validation]
        # Equal validation weight, scaled by the starting difficulty of each domain.
        if not history:initial=vals
        score=sum(v/u for v,u in zip(vals,initial))
        history.append(dict(epoch=epoch+1,validation=vals,score=score,seconds=round(time.monotonic()-start,2)))
        print(history[-1],flush=True)
        if score<best:
            best=score
            torch.save(dict(state=net.state_dict(),epoch=epoch+1,kinds=KINDS,stage=prefix,**provenance()),OUT/(prefix+".pt"))
        (OUT/("polish_history.json" if polish else "history.json")).write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    train("--feasibility_test" in sys.argv,"--polish" in sys.argv)
