"""Train an additional CAD symbol head, keeping the release checkpoints frozen."""
import json
import random
from pathlib import Path
from hashlib import sha256
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch
from torch.nn import functional as F
from train_cad_furniture import CACHE, FurnitureNet, batch, infer, load, score
from cad_furniture import production_model
from prepare_cad_furniture import fetch

MAPPING = {"bed":"bed","sofa":"sofa","chair":"chair","table":"table","tv_cabinet":"tv_console",
           "bedside_cupboard":"nightstand","wardrobe":"wardrobe","washing_machine":"washer_dryer",
           "sink":"sink","bath_tub":"bathtub","toilet":"toilet","gas_stove":"stove","refrigerator":"fridge",
           "desk":"desk","writing_desk":"desk","dryer":"washer_dryer","tv_stand":"tv_console",
           "electric_stove":"stove","fridge":"fridge"}
KINDS = list(dict.fromkeys(MAPPING.values()))


def supplement(splits,labels):
    """Add drawings of underrepresented fixtures without crossing drawing groups."""
    used = {r["path"] for rows in splits.values() for r in rows}
    reserved = {Path(r["path"]).stem.split("-")[0] for group in ("test","audit") for r in splits[group]}
    additions = []
    paths = sorted(labels,key=lambda path:sha256(("catalog/"+path).encode()).digest())
    for group,per_kind in (("train",75),("validation",16)):
        counts = {k:0 for k in KINDS[4:]}
        for path in paths:
            stem = Path(path).stem.split("-")[0]
            bucket = int(sha256(stem.encode()).hexdigest()[:8],16)%10
            if path in used or stem in reserved or (bucket>=2 if group=="validation" else bucket<2) or bucket==0:
                continue
            kinds = set(MAPPING.get(o["label"]) for o in labels[path]) & counts.keys()
            if not any(counts[k]<per_kind for k in kinds):
                continue
            for k in kinds:
                counts[k] += 1
            used.add(path)
            additions.append(path)
            splits[group].append(dict(path=path))
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(lambda path:fetch(path,CACHE/path),additions))


def train():
    rng = random.Random(1212)
    torch.manual_seed(1212)
    torch.set_num_threads(2)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    splits = json.loads((CACHE/"splits.json").read_bytes())
    labels = {s["filepath"]:s["ground_truth"]["detections"] for s in json.loads((CACHE/"samples.json").read_bytes())["samples"]}
    supplement(splits,labels)
    for rows in splits.values():
        for row in rows:
            row["boxes"] = [[MAPPING[o["label"]],*o["bounding_box"]] for o in labels[row["path"]] if o["label"] in MAPPING]
    seen = set()
    from PIL import Image
    for name in ("train","validation","test","audit"):
        unique = []
        for row in splits[name]:
            with Image.open(CACHE/row["path"]) as im:
                key = (im.size,sha256(im.convert("RGB").tobytes()).digest())
            if key not in seen:
                unique.append(row)
                seen.add(key)
        splits[name] = unique
    train_rows = load(splits["train"],KINDS)
    model = FurnitureNet(KINDS)
    previous = production_model()[0].state_dict()
    model.load_state_dict({k:v for k,v in previous.items() if not k.startswith("head.1.")},strict=False)
    model.to(device)
    opt = torch.optim.AdamW(model.parameters(),lr=.0014)
    epochs = 65
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt,epochs,eta_min=.00012)
    n = len(KINDS)
    for epoch in range(epochs):
        rng.shuffle(train_rows)
        for start in range(0,len(train_rows),16):
            im,truth,reg,mask = batch(train_rows[start:start+16],device,rng,n)
            out = model(im[:,None])
            p = out[:,:n].sigmoid().clamp(1e-5,1-1e-5)
            pos = truth==1
            heat = -(pos*(1-p)**2*p.log() + (~pos)*(1-truth)**4*p**2*(1-p).log()).sum()
            size = F.smooth_l1_loss(out[:,n:n+2],reg[:,:2],reduction="none")
            offset = (out[:,n+2:].sigmoid()-reg[:,2:]).abs()
            loss = (heat+((size+offset)*mask[:,None]).sum())/pos.sum().clamp_min(1)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),10)
            opt.step()
        schedule.step()
        print(epoch+1,flush=True)
    model.eval()
    cuts = [1.01]*n
    scores = {}
    for group in ("validation","test","audit"):
        pages = load(splits[group],KINDS)
        pred = [infer(model,im,1,[.12]*n,KINDS) for im,_ in pages]
        truth = [boxes for _,boxes in pages]
        scores[group] = {}
        for i,kind in enumerate(KINDS):
            if group=="validation":
                for cut in np.arange(.15,.96,.05):
                    tp,fp,_ = score(pred,truth,kind,cut,KINDS)
                    if tp>=3 and tp/(tp+fp)>=.85:
                        cuts[i] = round(float(cut),2)
                        break
            scores[group][kind] = score(pred,truth,kind,cuts[i],KINDS)
    target = CACHE/"catalog-candidate-v10"
    target.mkdir(exist_ok=False)
    torch.save(dict(model=model.cpu().state_dict(),kinds=KINDS,thresholds=cuts),target/"catalog_cad.pt")
    (target/"catalog_scores.json").write_text(json.dumps(dict(epochs=epochs,drawings={k:len(v) for k,v in splits.items()},
             thresholds=dict(zip(KINDS,cuts)),scores=scores),indent=2))


if __name__=="__main__":
    train()
