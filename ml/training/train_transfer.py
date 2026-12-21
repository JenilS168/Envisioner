"""Adapt the frozen joint head. Only validation loss selects the epoch."""
from hashlib import sha256
import json
import sys
import time

import cv2
import torch

import build_unified as original
from scan_pages import ML, OUT, ROOT, rows
from train_unified import dataset, objective, SheetNet, KINDS

BASE = ML/"models/phase2/unified_v14.pt"
BASE_SHA = "427e81553b783982a9e3b97c0d91c064cf73089980dc6ab1082ac5b8bb838a91"


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def provenance():
    return dict(corpus=digest(original.ROOT/"audit.json"), adaptation=digest(ROOT/"audit.json"), base=BASE_SHA)


def train(dry=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    torch.manual_seed(15015)
    if digest(BASE)!=BASE_SHA:
        raise ValueError("Changed v14 checkpoint")
    data=torch.load(BASE,weights_only=True,map_location="cpu")
    if data["kinds"]!=KINDS or data["corpus"]!=provenance()["corpus"]:
        raise ValueError("Changed class order or replay corpus")
    device="cuda" if torch.cuda.is_available() else "cpu"
    net=SheetNet(len(KINDS)).to(device,memory_format=torch.channels_last)
    net.load_state_dict(data["state"])
    batch,epochs=48,20
    def pair(split,limit):
        a=dataset(split,device,limit,rows,64)
        b=dataset(split,device,limit,original.rows,64)
        return [torch.cat(parts) for parts in zip(a,b)]
    images,labels=pair("train",24 if dry else 2400)
    val=pair("validation",24 if dry else 300)
    print(device,len(images),len(val[0]),flush=True)
    opt=torch.optim.AdamW(net.parameters(),lr=.0006)
    schedule=torch.optim.lr_scheduler.OneCycleLR(opt,.0006,epochs=epochs,
                                                  steps_per_epoch=len(images)//batch,pct_start=.1)
    best=float("inf")
    history=[]
    for epoch in range(epochs):
        start=time.monotonic()
        net.train()
        for ids in torch.randperm(len(images),device=device).split(batch):
            x=images[ids].float()/255
            x=x*torch.empty(len(ids),1,1,1,device=device).uniform_(.72,1.12)
            with torch.autocast("cuda",dtype=torch.bfloat16,enabled=device=="cuda"):
                pred=net(x)
            loss=objective(pred.float(),labels[ids])
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),10,error_if_nonfinite=True)
            opt.step()
            schedule.step()
            if dry:
                print("Finite training step",loss.detach().item())
                return
        net.eval()
        with torch.inference_mode():
            losses=[len(x)*objective(net(x.float()/255),y) for x,y in zip(*(a.split(batch) for a in val))]
            score=(sum(losses)/len(val[0])).item()
        history.append(dict(epoch=epoch+1,validation=score,seconds=round(time.monotonic()-start,2)))
        print(history[-1],flush=True)
        if score<best:
            best=score
            torch.save(dict(state=net.state_dict(),kinds=KINDS,epoch=epoch+1,**provenance()), OUT/"trained.pt")
        (OUT/"history.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    train("--feasibility_test" in sys.argv)
