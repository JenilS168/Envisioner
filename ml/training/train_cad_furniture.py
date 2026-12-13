"""Train on drawing groups, select review thresholds on validation groups only."""
import json
import math
import random
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image
from torch.nn import functional as F

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))
from cad_furniture import FurnitureNet, KINDS, SIZE, STRIDE, infer, plan_input
from prepare_cad_furniture import CACHE


def load(rows, kinds=KINDS):
    examples = []
    for row in rows:
        with Image.open(CACHE / row["path"]) as image:
            canvas, scale = plan_input(image)
            dims = np.array([image.width, image.height]) * scale
        boxes = []
        for kind, x, y, w, h in row["boxes"]:
            lo, hi = np.clip([x,y],0,1)*dims, np.clip([x+w,y+h],0,1)*dims
            if min(hi-lo) >= 2:
                boxes.append([kinds.index(kind), *((hi+lo)/2), *(hi-lo)])
        examples.append((canvas, np.array(boxes, dtype=np.float32).reshape(-1,5)))
    return examples


def batch(examples, device, rng, class_count=4):
    mapsize = SIZE // STRIDE
    imgs, heat, geom, mask = [], [], [], []
    for canvas, boxes in examples:
        turn = rng.randrange(4)
        im = np.rot90(canvas, turn).copy()
        boxes = boxes.copy()
        for _ in range(turn):
            boxes[:,1:5] = np.column_stack([boxes[:,2], SIZE-boxes[:,1], boxes[:,4], boxes[:,3]])
        if rng.random() < .5:
            im = im[:, ::-1]
            boxes[:,1] = SIZE-boxes[:,1]
        # Vary printed scale, contrast and margins while keeping the labels aligned.
        zoom = rng.uniform(.75,1.22)
        offset = np.array([rng.uniform(-12,12),rng.uniform(-12,12)]) + (1-zoom)*SIZE/2
        im = cv2.warpAffine(im, np.column_stack([np.eye(2)*zoom,offset]), (SIZE,SIZE), borderValue=255)
        boxes[:,1:3] = boxes[:,1:3]*zoom + offset
        boxes[:,3:5] *= zoom
        img = (1-im.astype(np.float32)/255)*rng.uniform(.55,1.25) + rng.uniform(0,.1)
        imgs.append(img)
        target = np.zeros((class_count,mapsize,mapsize), np.float32)
        reg = np.zeros((4,mapsize,mapsize),np.float32)
        obj = np.zeros((mapsize,mapsize),bool)
        for kind, cx, cy, w, h in boxes:
            cx,cy,w,h = np.array([cx,cy,w,h])/STRIDE
            if not (0 <= cx < mapsize and 0 <= cy < mapsize):
                continue
            x,y = int(cx),int(cy)
            dx,dy = np.ogrid[max(-2,-y):min(3,mapsize-y),max(-2,-x):min(3,mapsize-x)]
            region = target[int(kind),max(y-2,0):y+3,max(x-2,0):x+3]
            np.maximum(region,np.exp(-(dx*dx+dy*dy)/1.5),out=region)
            reg[:,y,x] = math.log(w),math.log(h),cx-x,cy-y
            obj[y,x] = True
        heat.append(target)
        geom.append(reg)
        mask.append(obj)
    return [torch.from_numpy(np.stack(values)).to(device) for values in (imgs,heat,geom,mask)]


def iou(a,b):
    left = np.maximum(a[:2]-a[2:]/2,b[:2]-b[2:]/2)
    right = np.minimum(a[:2]+a[2:]/2,b[:2]+b[2:]/2)
    area = np.maximum(right-left,0).prod()
    return area / max(1e-8, a[2:].prod()+b[2:].prod()-area)


def score(predictions, truth, kind, cutoff=0, kinds=KINDS):
    tp = fp = fn = 0
    for items, boxes in zip(predictions,truth,strict=True):
        remaining = [b[1:] for b in boxes if b[0] == kinds.index(kind)]
        for item in sorted(items,key=lambda p:p.get("score",1),reverse=True):
            if item["type"] != kind or item.get("score",1)<cutoff:
                continue
            xywh = np.array([item[k] for k in ("cx","cy","width","height")])
            overlaps = [iou(xywh,b) for b in remaining]
            if overlaps and max(overlaps)>=.5:
                remaining.pop(int(np.argmax(overlaps)))
                tp+=1
            else:
                fp+=1
        fn+=len(remaining)
    return [tp,fp,fn]


def train():
    torch.manual_seed(61206)
    rng = random.Random(61206)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(4)
    splits = json.loads((CACHE/"splits.json").read_bytes())
    train_set, val = (load(splits[key]) for key in ("train","validation"))
    model = FurnitureNet().to(device)
    opt = torch.optim.AdamW(model.parameters(),lr=.002)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt,65,eta_min=.00012)
    for epoch in range(65):
        rng.shuffle(train_set)
        for start in range(0,len(train_set),12):
            images, truth, reg, mask = batch(train_set[start:start+12],device,rng)
            out = model(images[:,None])
            p = out[:,:4].sigmoid().clamp(1e-5,1-1e-5)
            pos = truth == 1
            heat_loss = -(pos*(1-p)**2*p.log() + (~pos)*(1-truth)**4*p**2*(1-p).log()).sum()
            size = F.smooth_l1_loss(out[:,4:6],reg[:,:2],reduction="none")
            offset = (out[:,6:].sigmoid()-reg[:,2:]).abs()
            loss = (heat_loss + ((size+offset)*mask[:,None]).sum()) / pos.sum().clamp_min(1)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),10)
            opt.step()
        schedule.step()
        if epoch%10==0: print("epoch",epoch+1,"loss",float(loss.detach()),flush=True)
    calibrate(model,val)


def calibrate(model, val):
    model.eval()
    predictions = [infer(model,im,1,[.1]*4) for im,_ in val]
    truth = [boxes for _,boxes in val]
    thresholds, automatic = [], []
    for kind in KINDS:
        choices, strong = [], []
        for cut in np.arange(.15,.96,.05):
            tp,fp,fn = score(predictions,truth,kind,cut)
            if tp >= 10 and tp/(tp+fp) >= .97:
                strong.append((tp,-fp,round(float(cut),2)))
            if tp >= 3 and tp/(tp+fp) >= .75:
                choices.append((tp,-fp,round(float(cut),2)))
        automatic.append(max(strong)[2] if strong else 1.01)
        thresholds.append(max(choices)[2] if choices else 1.01)
    output = CACHE / "cad_furniture_candidate.pt"
    torch.save(dict(model=model.cpu().state_dict(), thresholds=thresholds, automatic=automatic),output)
    print("Candidate saved to",output)
    print("automatic thresholds",automatic)
    print("validation thresholds",dict(zip(KINDS,thresholds)),flush=True)
    print("validation TP/FP/FN",{k:score(predictions,truth,k,t) for k,t in zip(KINDS,thresholds)})


if __name__ == "__main__":
    train()
