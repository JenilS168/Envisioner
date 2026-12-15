"""Multiscale sliding window detection with learned oriented-gradient filters."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

WEIGHTS = Path(__file__).with_name("models") / "dense_symbols_v2.npz"
CELL = 4


def gradients(rgb):
    """Keep the strongest edge across color channels; remove local illumination."""
    rgb = np.asarray(rgb, np.float32)
    dx = cv2.Sobel(rgb, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(rgb, cv2.CV_32F, 0, 1)
    energy = dx*dx + dy*dy
    channel = energy.argmax(axis=2)[..., None]
    x = np.take_along_axis(dx, channel, axis=2)[..., 0]
    y = np.take_along_axis(dy, channel, axis=2)[..., 0]
    magnitude = np.sqrt(np.hypot(x, y))
    orientation = (np.arctan2(y, x) * (6/np.pi)) % 6
    h, w = (s//CELL for s in magnitude.shape)
    planes = []
    for index in range(6):
        distance = np.abs(orientation-index)
        weight = np.maximum(0, 1-np.minimum(distance, 6-distance))
        votes = (weight*magnitude)[:h*CELL, :w*CELL]
        planes.append(votes.reshape(h,CELL,w,CELL).mean(axis=(1,3)))
    descriptor = np.stack(planes, axis=2)
    return descriptor / (1.6 + np.linalg.norm(descriptor, axis=2, keepdims=True))


@lru_cache(maxsize=1)
def filters():
    with np.load(WEIGHTS, allow_pickle=False) as archive:
        return [(str(kind), float(angle), float(cut), archive[f"w{i}"])
                for i,(kind, angle, cut) in enumerate(zip(archive["kinds"],archive["angles"],archive["cutoffs"]))]


@lru_cache(maxsize=1)
def appearances():
    with np.load(WEIGHTS, allow_pickle=False) as archive:
        return [(str(archive["kinds"][i]),int(archive["angles"][i]),archive[f"appearance{i//4}"],str(archive["sources"][i//4]))
                for i in range(0,len(archive["kinds"]),4)]


def detail(patch):
    small=cv2.resize(patch,(32,32),interpolation=cv2.INTER_AREA)
    return cv2.subtract(cv2.GaussianBlur(small,(0,0),2),small).astype(np.float32)


@lru_cache(maxsize=1)
def detail_bank():
    return [(kind,detail(np.rot90(patch,k))) for kind,_,patch,_ in appearances() for k in range(4)]


def appearance_agrees(gray, item):
    x,y,w,h=(item[k] for k in ("cx","cy","width","height"))
    patch=gray[max(0,round(y-h/2)):round(y+h/2),max(0,round(x-w/2)):round(x+w/2)]
    if min(patch.shape)<5:
        return False
    observed=detail(patch)[4:-4,4:-4]
    if observed.std()<1:
        return False
    for kind,expected in detail_bank():
        if kind==item["type"] and expected[4:-4,4:-4].std()>1:
            agreement=cv2.matchTemplate(expected,observed,cv2.TM_CCOEFF_NORMED)
            if agreement.max()>.62:
                return True
    return False


def pyramid(image):
    rgb = np.asarray(image if image.mode=="RGB" else image.convert("RGB"))
    longest = max(rgb.shape[:2])
    # Each map covers the whole drawing. The finest map keeps small glyphs
    # from disappearing when a high-resolution page contains many rooms.
    for target in (248, 330, 445, 590, 785, 1040):
        scale = target/longest
        size = tuple(max(CELL, round(v*scale)) for v in rgb.shape[:2][::-1])
        view = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
        yield gradients(view), scale


def supported_regions(image,shapes):
    """Restrict the gradient pyramid to boxes that can pass shape agreement.

    Keep a two-cell border for the Sobel kernel and score nonmaximum
    suppression. Align the crop with the original feature cell grid.
    """
    if shapes is None:
        for features,scale in pyramid(image):
            yield features,scale,0,0
        return
    rgb = np.asarray(image if image.mode=="RGB" else image.convert("RGB"))
    original_side=max(rgb.shape[:2])
    if original_side>=2200:
        # Avoid six independent full-resolution reads for the pyramid.
        # Coordinates below stay in the uploaded image's frame.
        ratio=1560/original_side
        rgb=cv2.resize(rgb,(max(1,round(rgb.shape[1]*ratio)),max(1,round(rgb.shape[0]*ratio))),
                       interpolation=cv2.INTER_AREA)
    dims = {(kind,kernel.shape[1]*CELL,kernel.shape[0]*CELL)
            for kind,_,_,kernel in filters()}
    for target in (248,330,445,590,785,1040):
        scale = target/original_side
        size = tuple(max(CELL,round(s*scale)) for s in image.size)
        left,top = size
        right=bottom=0
        for obj in shapes:
            w,h = obj["width"]*scale,obj["height"]*scale
            x,y = obj["cx"]*scale,obj["cy"]*scale
            for kind,a,b in dims:
                if obj["type"]!=kind or not (.55<w/a<1.9 and .55<h/b<1.9):
                    continue
                dx,dy = a/2+.24*max(w,a),b/2+.24*max(h,b)
                left,top = min(left,x-dx),min(top,y-dy)
                right,bottom = max(right,x+dx),max(bottom,y+dy)
        if right<=left or bottom<=top:
            continue
        l,t = (max(0,int(s//CELL)-2)*CELL for s in (left,top))
        r,b = ((int(s//CELL)+3)*CELL for s in (right,bottom))
        view = cv2.resize(rgb,size,interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
        crop=view[t:b,l:r]
        if min(crop.shape[:2])>=CELL:
            yield gradients(crop),scale,l,t


def detect_dense(image,shapes=None):
    candidates = []
    for features,scale,left,top in supported_regions(image,shapes):
        for kind, angle, cutoff, kernel, scores in filter_scores(features):
            h,w = kernel.shape[:2]
            peaks = (scores>cutoff) & (scores==cv2.dilate(scores,np.ones((3,3),np.uint8)))
            for y,x in zip(*np.where(peaks)):
                confidence = float(scores[y,x] / cutoff)
                candidates.append(dict(type=kind, cx=((x+w/2)*CELL+left)/scale, cy=((y+h/2)*CELL+top)/scale,
                                       width=w*CELL/scale, height=h*CELL/scale, rotation=angle,
                                       score=round(confidence,3), evidence="learned_gradient_filter"))
    return sorted(candidates, key=lambda item: item["score"], reverse=True)


@lru_cache(maxsize=1)
def grouped_filters():
    import torch
    groups = {}
    for entry in filters():
        groups.setdefault(entry[3].shape,[]).append(entry)
    return [(entries,torch.from_numpy(np.stack([e[3].transpose(2,0,1) for e in entries])))
            for entries in groups.values()]


def filter_scores(features):
    """Perform the same valid cross-correlations together for equal-size filters."""
    import torch
    tensor = torch.from_numpy(np.ascontiguousarray(features.transpose(2,0,1)))[None]
    with torch.inference_mode():
        for entries,weights in grouped_filters():
            h,w = weights.shape[-2:]
            if h>features.shape[0] or w>features.shape[1]:
                continue
            maps = torch.nn.functional.conv2d(tensor,weights)[0].numpy()
            for entry,scores in zip(entries,maps):
                yield (*entry,scores)


def overlaps(a, b):
    dx = min(a["cx"]+a["width"]/2,b["cx"]+b["width"]/2)-max(a["cx"]-a["width"]/2,b["cx"]-b["width"]/2)
    dy = min(a["cy"]+a["height"]/2,b["cy"]+b["height"]/2)-max(a["cy"]-a["height"]/2,b["cy"]-b["height"]/2)
    return max(0,dx)*max(0,dy) > .45 * min(a["width"]*a["height"],b["width"]*b["height"])
