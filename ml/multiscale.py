"""Fuse overlapping high-resolution wall and opening predictions in the graph frame."""
import cv2
import numpy as np
from PIL import Image
import torch

from preprocessing import normalize_rgb


def starts(size, tile, stride):
    last = max(0,size-tile)
    return sorted({*range(0,last,stride),last})


def detail_regions(detail, rooms, tile):
    """Spend a bounded single-image CPU budget on ink near incomplete hosts."""
    mask = (rooms==2).astype(np.uint8)
    h,w = mask.shape
    strokes = (np.asarray(detail.convert("L"))<176).astype(np.uint8)
    lines = np.maximum(*(cv2.morphologyEx(strokes,cv2.MORPH_OPEN,k)
                         for k in (np.ones((1,28),np.uint8),np.ones((28,1),np.uint8))))
    lines = cv2.resize(lines.astype(np.float32),(w,h),interpolation=cv2.INTER_AREA)
    near = cv2.dilate(mask,np.ones((17,17),np.uint8))
    priority = lines*(near-mask)
    candidates = []
    for y in starts(detail.height,tile,tile-64):
        for x in starts(detail.width,tile,tile-64):
            region = priority[y//2:(y+tile)//2,x//2:(x+tile)//2]
            candidates.append((region.sum(),x,y))
    # Strongly coloured drafting lines already have high contrast at global
    # resolution. Spend the second pass on lower contrast scans instead.
    sample = np.asarray(detail.resize((128,128),Image.Resampling.NEAREST))
    budget = 1 if (np.ptp(sample,axis=2)>120).mean()>.035 else 2
    ranked = [(float(s),x,y) for s,x,y in sorted(candidates,reverse=True) if s>=12]
    if len(ranked)<=budget or budget==1:
        return [(x,y) for _,x,y in ranked[:budget]]
    _,x,y = ranked[0]
    def coverage(candidate):
        score,u,v = candidate
        overlap = max(0,tile-abs(u-x))*max(0,tile-abs(v-y))
        return score*(1-overlap/tile**2)
    # At the last stride two crops can be almost identical. Prefer new
    # coverage for a near tie, or when most of crop two repeats crop one.
    second = ranked[1]
    cutoff = .95*second[0] if coverage(second)>.35*second[0] else 0
    _,u,v = max((c for c in ranked[1:] if c[0]>=cutoff),key=coverage)
    return [(x,y),(u,v)]


@torch.inference_mode()
def refine_masks(image, rooms, icons, predict, device, *, tile_limit=2):
    if max(image.size)<1500:
        return 0
    h,w = rooms.shape
    if tile_limit>1:
        # Dense, strongly printed sheets already resolve the aperture bands
        # in the global pass. Faint line work still needs both detail crops.
        ink=np.asarray(image.resize((w,h),Image.Resampling.BOX).convert("L"))
        if ((ink<120).mean()>.055 and (icons==1).mean()>.010
                and (icons==2).mean()>.004 and (rooms==2).mean()>.055):
            return 0
    # Exactly two detail pixels per graph pixel. Only four scalar accumulators
    # survive a tile, independent of upload resolution and neural channel count.
    detail = image.resize((2*w,2*h),Image.Resampling.LANCZOS)
    if detail.mode=="L":
        detail=detail.convert("RGB")
    accum = np.zeros((4,h,w),np.float32)
    # Soft grayscale enlargements benefit from a local continuation check.
    # Their smooth edges carry little additional detail beyond this field.
    tile = 256 if tile_limit==1 else 384
    taper = np.minimum(1,(np.minimum(np.arange(tile),np.arange(tile)[::-1])+1)/32)
    blend = (taper[:,None]*taper).astype(np.float32)
    count = 0
    for x,y in detail_regions(detail,rooms,tile)[:tile_limit]:
        tw,th = min(tile,detail.width-x),min(tile,detail.height-y)
        crop = detail.crop((x,y,x+tw,y+th))
        if crop.convert("L").getextrema()[0]>240:
            continue
        canvas = Image.new("RGB",(tile,tile),"white")
        canvas.paste(crop)
        tensor = torch.from_numpy(normalize_rgb(canvas))[None].to(device)
        logits = predict(tensor)[0,:,:th,:tw]
        wall = logits[21:33].softmax(0)[2:3]
        openings = logits[33:].softmax(0)[1:3]
        probs = torch.cat((wall,openings)).cpu().numpy()
        weights = blend[:th,:tw]
        region = accum[:,y//2:(y+th)//2,x//2:(x+tw)//2]
        def down(a):
            return cv2.resize(a,(tw//2,th//2),interpolation=cv2.INTER_AREA)
        region[0] += down(weights)
        for channel,prob in enumerate(probs,1):
            region[channel] += down(prob*weights)
        del logits,wall,openings,tensor
        count += 1
    wall,window,door = accum[1:]/np.maximum(accum[:1],1e-6)
    # Local context can confuse furniture and printed dimensions with walls.
    # Recover supported continuations only near the global structural graph.
    near = cv2.dilate((rooms==2).astype(np.uint8),np.ones((17,17),np.uint8)).astype(bool)
    # Widening existing cores can fuse nearby parallel partitions and move
    # their skeletons. Fill only thin breaks along an established wall axis.
    mask = (rooms==2).astype(np.uint8)
    gaps = np.maximum(*(cv2.morphologyEx(mask,cv2.MORPH_CLOSE,k,borderValue=0)
                        for k in (np.ones((1,29),np.uint8),np.ones((29,1),np.uint8))))
    rooms[(gaps!=0) & (wall>.90)] = 2
    free = near & (icons==0)
    icons[free & (window>.90)] = 1
    icons[free & (door>.90)] = 2
    return count
