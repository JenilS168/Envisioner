"""Train on original sheets only. Validation selects checkpoint. Test is never opened."""
from hashlib import sha256
import json
import sys
import time

import numpy as np
import torch
from torch.nn import functional as F
import cv2

from build_unified import ML, OUT, ROOT, rows
from vector_pages import KINDS, STAIRS
sys.path.insert(0,str(ML))
from unified_symbols import SheetNet, pixels

WEIGHT=OUT/"trained.pt"


def dataset(split,device,limit=None,source=rows,capacity=40):
    images=[]
    targets=[]
    for im,row in source(split):
        images.append(pixels(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)))
        target=np.zeros((capacity,9),dtype=np.float32)
        for j,o in enumerate(row["objects"]):
            if o["negative"]:
                continue
            p=np.array(o["polygon"])
            center=p.mean(axis=0)/4
            size=np.log((p.max(axis=0)-p.min(axis=0))/16)
            target[j]=[*np.floor(center),*size,*(center%1),o["angle"]//90,
                       KINDS.index(o["kind"]),2 if o["kind"] in STAIRS else 1]
        targets.append(target)
        if len(images)==limit:
            break
    return torch.as_tensor(np.stack(images)[:,None],device=device),torch.as_tensor(np.stack(targets),device=device)


def objective(out,t,partial=0,fixture_classes=None):
    i,j=torch.where(t[:,:,8]>0)
    v=t[i,j]
    x,y=v[:,:2].long().T
    z=out[i,:,y,x]
    heat=out[:,0]
    # CenterNet style focal loss with a single positive cell per object.
    pos=z[:,0]
    neg=heat.sigmoid().square()*F.softplus(heat)
    if partial:
        # The real scan SVGs annotate fixed fixtures only. Do not punish a
        # predicted door, window or loose object just because it is unlabelled.
        mask=fixture_classes[out[-partial:,9:].detach().argmax(1)]
        neg=torch.cat((neg[:-partial],neg[-partial:]*mask))
    centers=(neg.sum()+(pos.sigmoid().neg().add(1).square()*F.softplus(-pos)-neg[i,y,x]).sum())/len(v)
    box=F.smooth_l1_loss(z[:,1:3],v[:,2:4],beta=.1)+F.l1_loss(z[:,3:5].sigmoid(),v[:,4:6])
    angle=F.cross_entropy(z[:,5:9],v[:,6].long(),reduction="none")
    cls=F.cross_entropy(z[:,9:],v[:,7].long())
    weights=v[:,8]
    if partial:
        # No rotation targets are available for the real fixture polygons.
        weights=weights*(i<len(out)-partial)
    return centers+cls+3*box+.38*(weights*angle).mean()


def run(dry=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    torch.manual_seed(14014)
    device="cuda" if torch.cuda.is_available() else "cpu"
    model=SheetNet(len(KINDS)).to(device,memory_format=torch.channels_last)
    opt=torch.optim.AdamW(model.parameters(),lr=.002)
    print(device,sum(p.numel() for p in model.parameters()),flush=True)
    batch=48
    epochs=32
    train=dataset("train",device,batch if dry else None)
    val=dataset("validation",device,batch if dry else None)
    lr=torch.optim.lr_scheduler.OneCycleLR(opt,.003,epochs=epochs,steps_per_epoch=len(train[0])//batch,pct_start=.09)
    best=float("inf")
    history=[]
    for epoch in range(epochs):
        start=time.monotonic()
        model.train()
        for ids in torch.randperm(len(train[0]),device=device).split(batch):
            inputs=train[0][ids].float()/255
            # Vary line contrast without moving targets or copying drawings.
            inputs=inputs*torch.empty(len(ids),1,1,1,device=device).uniform_(.68,1.12)
            with torch.autocast("cuda",dtype=torch.bfloat16,enabled=device=="cuda"):
                out=model(inputs)
            loss=objective(out.float(),train[1][ids])
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),10,error_if_nonfinite=True)
            opt.step()
            lr.step()
            if dry:
                print("Finite training step",float(loss.detach()))
                return
        model.eval()
        with torch.no_grad():
            metrics=[objective(model(x.float()/255),y) for x,y in zip(val[0].split(batch),val[1].split(batch))]
            metric=torch.stack(metrics).mean().item()
        history.append(dict(epoch=epoch+1,val=metric,seconds=round(time.monotonic()-start,2)))
        print(history[-1],flush=True)
        if metric<best:
            best=metric
            torch.save(dict(state=model.state_dict(),kinds=KINDS,epoch=epoch+1,
                            corpus=sha256((ROOT/"audit.json").read_bytes()).hexdigest()),WEIGHT)
        (OUT/"history.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    run("--feasibility_test" in sys.argv)
