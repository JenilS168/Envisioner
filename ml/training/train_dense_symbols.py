"""Fit linear discriminants on color gradients and mine background windows on development plans."""
import sys
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))
from dense_symbols import CELL, WEIGHTS, gradients, pyramid

ROOT = ML / "regression/style_review"
RNG = np.random.default_rng(2911)
# Source-panel crop coordinates. These drawings are development regressions.
BOXES = {
    1: [("bed",90,312,100,370,150), ("bed",180,83,311,131,374),
        ("bed",90,307,304,369,351), ("sofa",90,134,150,160,216),
        ("sofa",0,86,123,134,149), ("table",90,197,72,250,139)],
    4: [("bed",270,29,46,82,85), ("table",0,141,51,185,93),
        ("sofa",0,47,191,91,213), ("sofa",270,30,211,51,256)],
    5: [("bed",0,43,42,95,101), ("bed",270,17,251,76,301)],
    6: [("bed",180,52,27,89,74), ("bed",180,180,27,216,74),
        ("bed",90,84,143,130,179), ("sofa",0,51,145,83,161),
        ("sofa",0,92,228,133,244)],
    7: [("bed",0,75,29,100,83), ("bed",0,167,29,194,84),
        ("bed",270,20,160,74,206), ("sofa",270,135,239,159,297),
        ("table",0,321,181,367,210), ("table",0,325,258,377,281)],
}


def exemplars():
    for number, boxes in BOXES.items():
        page = Image.open(ROOT/f"plan{number}.png").convert("RGB")
        for kind,angle,l,t,r,b in boxes:
            source = "additional" if number in (6,7) else "review"
            yield kind,angle,np.array(page.crop((l,t,r,b))),source
    for p in sorted((ML/"symbols").glob("*.png")):
        angles = {"bed":180,"bed_side":270,"bed_plan":270,"sofa":180,"sofa_plan":90,"table":90}
        yield p.stem.split("_")[0], angles.get(p.stem,0), np.array(Image.open(p).convert("RGB")),"legacy"
    # Architectural line drawings sometimes show just an outline, pillows and a blanket seam.
    for width, pillows in ((30,1),(47,2)):
        for blanket in (False,True):
            drawing = np.full((59,width+4,3),255,np.uint8)
            def rectangle(x1,y1,x2,y2):
                cv2.rectangle(drawing,(x1,y1),(x2,y2),(110,110,110),1,cv2.LINE_AA)
            rectangle(2,2,width+1,56)
            for index in range(pillows):
                left = 5 + index*(width//pillows)
                rectangle(left,5,left+width//pillows-7,17)
            if blanket:
                cv2.line(drawing,(3,21),(width,21),(135,135,135),1)
            yield "bed",0,drawing,"synthetic"
    for count in (2,3):
        drawing = np.full((50,54,3),255,np.uint8)
        for top in (2,36):
            for i in range(count):
                x = round(9 + i*33/(count-1))
                cv2.rectangle(drawing,(x-4,top),(x+5,top+10),(115,115,115),1)
        cv2.rectangle(drawing,(2,12),(51,36),(90,90,90),1)
        yield "table",0,drawing,"synthetic"


def background_maps():
    result = []
    for number in range(1,8):
        im = Image.open(ROOT/f"plan{number}.png").convert("RGB")
        for feat,scale in pyramid(im):
            blocked = np.zeros(feat.shape[:2], np.uint8)
            for _,_,l,t,r,b in BOXES.get(number, []):
                blocked[int(t*scale/CELL):int(np.ceil(b*scale/CELL)),int(l*scale/CELL):int(np.ceil(r*scale/CELL))]=1
            result.append((feat,blocked))
    return result


def augment(patch, w, h):
    target = (w*CELL,h*CELL)
    resized = cv2.resize(patch,target,interpolation=cv2.INTER_AREA)
    matrix = cv2.getRotationMatrix2D((target[0]/2,target[1]/2),RNG.uniform(-4,4),RNG.uniform(.91,1.08))
    matrix[:,2] += RNG.uniform(-1.7,1.7,2)
    resized = cv2.warpAffine(resized,matrix,target,borderMode=cv2.BORDER_REPLICATE)
    tint = RNG.uniform(155,255,3)
    contrast = RNG.uniform(.27,1.25)
    resized = np.clip(tint+(resized.astype(float)-255)*contrast,0,255).astype(np.uint8)
    if RNG.random()<.35:
        resized=cv2.GaussianBlur(resized,(3,3),.7)
    return gradients(resized)


def train():
    backgrounds = background_maps()
    @lru_cache(None)
    def negatives(w,h):
        samples, masks = [], []
        for feature,blocked in backgrounds:
            occupied = cv2.boxFilter(blocked.astype(np.float32),-1,(w,h),anchor=(0,0),normalize=True)
            allowed = occupied[:feature.shape[0]-h+1,:feature.shape[1]-w+1]<.15
            masks.append(allowed)
            yy,xx = np.where(allowed)
            for i in RNG.choice(len(xx),96):
                y,x = yy[i],xx[i]
                samples.append(feature[y:y+h,x:x+w].ravel())
        arr=np.stack(samples)
        mean=arr.mean(0)
        cov=np.cov(arr,rowvar=False)+.055*np.eye(arr.shape[1])
        return mean,np.linalg.inv(cov).astype(np.float32),masks
    kinds,angles,thresholds=[],[],[]
    archive={}
    sources=[]
    for kind,angle,patch,source in exemplars():
        sources.append(source)
        archive[f"appearance{len(kinds)//4}"]=cv2.cvtColor(patch,cv2.COLOR_RGB2GRAY)
        for turn in range(4):
            raw=np.rot90(patch,turn).copy()
            h,w=[max(3,round(8*v/max(raw.shape[:2]))) for v in raw.shape[:2]]
            pos=np.stack([augment(raw,w,h).ravel() for _ in range(56)])
            mean,inverse,masks=negatives(w,h)
            weight=inverse@(pos.mean(0)-mean)
            weight/=max(.01,np.mean(pos@weight))
            kernel=weight.reshape(h,w,6).astype(np.float32)
            highs=[]
            for (feature,_),mask in zip(backgrounds,masks):
                scores=cv2.matchTemplate(feature,kernel,cv2.TM_CCORR)
                highs.append(scores[mask].max())
            cutoff=max(.49,float(max(highs))+.012)
            archive[f"w{len(kinds)}"]=kernel
            kinds.append(kind)
            angles.append((angle-90*turn)%360)
            thresholds.append(cutoff)
    np.savez_compressed(WEIGHTS,**archive,kinds=kinds,angles=angles,cutoffs=thresholds,sources=sources)
    print(len(kinds),"trained filters",WEIGHTS, flush=True)

if __name__=="__main__":
    train()
