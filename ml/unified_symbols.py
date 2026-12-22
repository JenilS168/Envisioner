"""Single-pass stride-four class, center, extent and quarter-turn predictor."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


def block(a,b,stride=1):
    return nn.Sequential(nn.Conv2d(a,b,3,stride,1,bias=False), nn.BatchNorm2d(b), nn.SiLU())


class SheetNet(nn.Module):
    def __init__(self,n):
        super().__init__()
        self.local=nn.Sequential(block(1,16,2),block(16,24),block(24,40,2),block(40,40))
        self.context=nn.Sequential(block(40,64,2),block(64,64),block(64,64),block(64,40))
        self.head=nn.Sequential(block(80,64),block(64,48),nn.Conv2d(48,9+n,1))
        nn.init.constant_(self.head[-1].bias[:1],-4.)

    def forward(self,x):
        local=self.local(x)
        context=F.interpolate(self.context(local),scale_factor=2,mode="nearest")
        return self.head(torch.cat((local,context),dim=1))


def pixels(gray):
    if np.mean(gray)<112:
        gray=255-gray
    return np.ascontiguousarray(255-gray)


def decode(pred,kinds,floor=.01):
    """One peak per object. Box axes refer to page coordinates."""
    centers=pred[:,:1].sigmoid()
    peaks=(centers==F.max_pool2d(centers,3,1,1)) & (centers>=floor)
    i,_,y,x=torch.where(peaks)
    z=pred[i,:,y,x]
    wh=16*z[:,1:3].clamp(-2,2).exp()
    xy=4*(torch.stack((x,y),dim=1)+z[:,3:5].sigmoid())
    rotation,q=z[:,5:9].softmax(1).max(1)
    prob,k=z[:,9:].softmax(1).max(1)
    score=prob*z[:,0].sigmoid()
    data=torch.cat((i[:,None],k[:,None],score[:,None],xy,wh,q[:,None],rotation[:,None]),1)
    result=[[] for _ in pred]
    for idx,cat,s,cx,cy,w,h,angle,rot in data[score>=floor].tolist():
        result[int(idx)].append(dict(kind=kinds[int(cat)],score=s,cx=cx,cy=cy,width=w,height=h,
                                     angle=90*int(angle),orientation=rot))
    for items in result:
        items.sort(key=lambda o:-o["score"])
    return result


@lru_cache(maxsize=1)
def load_sheet():
    path=Path(__file__).parent/"models/phase2/unified_v16.pt"
    data=torch.load(path,map_location="cpu",weights_only=True)
    model=SheetNet(len(data["kinds"]))
    model.load_state_dict(data["state"])
    model.eval().to(memory_format=torch.channels_last)
    return model,data["kinds"],data["cuts"]


@torch.inference_mode()
def sheet_items(gray):
    """Fit the whole page without stretching. No tiled forwards or TTA."""
    model,kinds,cuts=load_sheet()
    h,w=gray.shape
    # The frozen validation sweep favors a smaller input and lighter
    # strokes for large scanned pages. Preserve thin original CAD strokes.
    scale=min(1.5,448/max(w,h))
    width,height=max(1,round(w*scale)),max(1,round(h*scale))
    view=cv2.resize(gray,(width,height),interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
    if scale<1:
        view=cv2.addWeighted(view,.65,cv2.dilate(view,np.ones((3,3),np.uint8)),.35,0)
    page=np.zeros(((height+7)//8*8,(width+7)//8*8),np.uint8)
    page[:height,:width]=pixels(view)
    out=model(torch.from_numpy(page)[None,None].float()/255)
    found=decode(out,kinds,.14)[0]
    for item in found:
        item["calibrated"]=item["score"]>=cuts[item["kind"]]
        for key in ("cx","cy","width","height"):
            item[key]*=w/width if key in ("cx","width") else h/height
    return found
