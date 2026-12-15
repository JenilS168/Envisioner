"""Train a shared anchor-free detector. Keep all v11 weights frozen."""
from hashlib import sha256
import json
import random
import sys
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F
from train_cad_furniture import CACHE, ML, FurnitureNet, load, batch, infer, score
from mixed_symbols import scan, drawing, decorate, KINDS

OUT=CACHE/"v12"
V11=CACHE/"v11"
WEIGHTS=OUT/"symbols.pt"


def partitions():
    cad=json.loads((V11/"catalog-split.json").read_bytes())
    study=json.loads((CACHE/"window_study/cases.json").read_bytes())
    public={d["key"] for d in json.loads((ML/"regression/public30/manifest.json").read_bytes())}
    groups={}
    seen=set()
    for group in ("train","validation","test"):
        scans=[a for a in study if a["source"]=="scan" and a["split"]==("audit" if group=="test" else group)]
        ids={("group",Path(r["path"]).stem.split("-")[0]) for r in cad[group]}
        ids.update(("pixel",r["digest"]) for r in cad[group])
        for row in scans:
            assert row["label"] not in public
            ids.add(("scan",row["label"]))
            ids.add(("pixel",sha256((CACHE/"window_study"/(row["key"]+".png")).read_bytes()).hexdigest()))
        assert seen.isdisjoint(ids)
        seen.update(ids)
        groups[group]=cad[group],scans
    return groups


def pages(groups,split):
    cad,scans=groups[split]
    rng=random.Random({"train":1261,"validation":1262,"test":1263}[split])
    synth=[drawing(rng) for _ in range(640 if split=="train" else 120)]
    return {"cad":load(cad,KINDS),"scan":[scan(r) for r in scans],"generated":synth}


def evaluate(model,sets,cuts=None):
    model.eval()
    data={}
    for name,examples in sets.items():
        preds=[infer(model,im,1,[.15]*len(KINDS),KINDS) for im,_ in examples]
        data[name]=preds,[labels for _,labels in examples]
    if cuts is None:
        cuts=[]
        for kind in KINDS:
            choices=[]
            for cut in np.arange(.2,.96,.05):
                # Calibrate on real examples only. Generated drawings cannot
                # compensate for poor precision on a different source.
                counts=[score(*data[name],kind,cut,KINDS) for name in ("cad","scan")]
                tp,fp,_=np.sum(counts,axis=0)
                if tp>=4 and tp>=.80*(tp+fp):
                    choices.append((tp,-fp,round(float(cut),2)))
            cuts.append(max(choices,default=(0,0,1.01))[2])
    metrics={name:{kind:score(*pair,kind,cut,KINDS) for kind,cut in zip(KINDS,cuts)} for name,pair in data.items()}
    return cuts,metrics


def run():
    OUT.mkdir(exist_ok=True)
    rng=random.Random(1260)
    torch.manual_seed(1260)
    torch.set_num_threads(2)
    groups=partitions()
    device="cuda" if torch.cuda.is_available() else "cpu"
    model=FurnitureNet(KINDS)
    if "--audit" in sys.argv:
        data=torch.load(WEIGHTS,weights_only=True,map_location="cpu")
        model.load_state_dict(data["model"])
        cuts,metrics=evaluate(model.to(device),pages(groups,"test"),data["cuts"])
        (OUT/"symbols-audit.json").write_text(json.dumps(metrics,indent=2))
        print(metrics)
        return
    original=torch.load(ML/"models/phase2/catalog_plus.pt",map_location="cpu",weights_only=True)
    assert original["kinds"]==KINDS[:-1]
    # Reuse all shared filters and the old boxes, add a fresh shower logit.
    state=original["model"]
    for key in ("head.1.weight","head.1.bias"):
        state[key]=torch.cat((state[key][:-4],model.state_dict()[key][-5:-4],state[key][-4:]))
    model.load_state_dict(state)
    model.to(device,memory_format=torch.channels_last)
    sets=pages(groups,"train")
    val=pages(groups,"validation")
    print("Train",[(k,len(v),sum(len(b) for _,b in v)) for k,v in sets.items()],flush=True)
    rows=sets["cad"]+sets["generated"]+sets["scan"]*5
    opt=torch.optim.AdamW(model.parameters(),lr=.0009)
    epochs=20
    sched=torch.optim.lr_scheduler.CosineAnnealingLR(opt,epochs,eta_min=.00008)
    n=len(KINDS)
    best=-1
    history=[]
    for epoch in range(1,epochs+1):
        model.train()
        rng.shuffle(rows)
        for j in range(0,len(rows),24):
            examples=[(decorate(a,rng) if rng.random()<.4 else a,b) for a,b in rows[j:j+24]]
            im,truth,reg,mask=batch(examples,device,rng,n)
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
            if "--feasibility_test" in sys.argv:
                print("Single batch finite",float(loss.detach()),device)
                return
        sched.step()
        print("Epoch",epoch,float(loss.detach()),flush=True)
        if epoch%4:
            continue
        cuts,metrics=evaluate(model,val)
        quality=sum(v[0]-v[1] for name in ("cad","scan") for v in metrics[name].values())
        history.append(dict(epoch=epoch,cuts=cuts,scores=metrics))
        print(quality,cuts,flush=True)
        if quality>best:
            torch.save(dict(model=model.state_dict(),kinds=KINDS,cuts=cuts,epoch=epoch),WEIGHTS)
            best=quality
        (OUT/"symbols-validation.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    run()
