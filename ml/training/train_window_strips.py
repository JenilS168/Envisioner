"""Fit the strip classifier and select a checkpoint by drawing-disjoint validation loss."""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image
import torch
from torch.nn import functional as F

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from window_strips import processing_image, sample_strip, strip_network
from cad_furniture import paper_rgb
from prepare_window_strips import CACHE


def examples(cases, split, rng):
    inputs, targets = [], []
    for case in cases:
        if case["split"] != split:
            continue
        with Image.open(CACHE/(case["key"]+".png")) as image:
            gray = np.asarray(paper_rgb(image).convert("L"))
        annotation = json.loads((CACHE/(case["label"]+".json")).read_text())
        for repeat in range(3 if split=="train" else 1):
            side = max(gray.shape)
            scale = (512*rng.uniform(.81,1.20) if repeat else 512)/side
            frame_scale = case.get("svg_side",side)*scale/1024
            work = processing_image(gray,scale)
            for wall in annotation["walls"]:
                a,b = np.array([wall["start"],wall["end"]])*frame_scale
                length = np.linalg.norm(b-a)
                if length < 12:
                    continue
                axis = (b-a)/length
                offset = rng.uniform(-3,3) if repeat else 0
                strip = sample_strip(work,a,axis,length,offset)
                labels = np.full(strip.shape[1],-100,np.int64)
                labels[18:-18] = 0
                t = np.arange(strip.shape[1])-18
                for o in wall["openings"]:
                    center = (np.array(o["center"])*frame_scale-a) @ axis
                    selected = (abs(t-center)<=o["width"]*frame_scale/2) & (labels!=-100)
                    labels[selected] = 2 if o["type"]=="window" else 1
                # Padding is context only; avoid scoring artificial cut edges.
                for i in range(0,strip.shape[1]-36,92):
                    block = strip[:,i:i+128]
                    y = labels[i:i+128].copy()
                    y[:18] = -100
                    if len(y)==128:
                        y[-18:] = -100
                    if (y!=-100).any():
                        inputs.append(np.pad(block,((0,0),(0,128-block.shape[1])),constant_values=255))
                        targets.append(np.pad(y,(0,128-len(y)),constant_values=-100))
    return torch.from_numpy(np.stack(inputs)), torch.from_numpy(np.stack(targets))


def train():
    rng = np.random.default_rng(7417)
    torch.manual_seed(7417)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.set_num_threads(4)
    cases = json.loads((CACHE/"cases.json").read_text())
    train_x,train_y = examples(cases,"train",rng)
    val_x,val_y = examples(cases,"validation",rng)
    print("training and validation strips",len(train_x),len(val_x),device,flush=True)
    model = strip_network().to(device)
    optimizer = torch.optim.AdamW(model.parameters(),lr=.0015)
    best = float("inf")
    for epoch in range(1,19):
        model.train()
        for ids in torch.randperm(len(train_x)).split(192):
            x = 1-train_x[ids].to(device,dtype=torch.float32)/255
            y = train_y[ids].to(device)
            if rng.random()<.5:
                x = x.flip((1,))
            if rng.random()<.5:
                x,y = x.flip((2,)),y.flip((1,))
            x = (x*rng.uniform(.75,1.18)+rng.uniform(-.04,.08)).clamp(0,1)
            loss = F.cross_entropy(model(x),y)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
        model.eval()
        total, count = 0, 0
        with torch.inference_mode():
            for x,y in zip(val_x.split(192),val_y.split(192)):
                predictions = model(1-x.to(device,dtype=torch.float32)/255)
                total += F.cross_entropy(predictions,y.to(device),reduction="sum").item()
                count += int((y!=-100).sum())
        loss = total/count
        if loss < best:
            best = loss
            torch.save({k:v.cpu() for k,v in model.state_dict().items()},CACHE/"window_strips.pt")
        print(epoch,round(loss,5),flush=True)


if __name__ == "__main__":
    train()
