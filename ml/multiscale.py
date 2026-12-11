"""Fuse overlapping high-resolution wall and opening predictions in the graph frame."""
import cv2
import numpy as np
from PIL import Image
import torch

from preprocessing import normalize_rgb


def starts(size, tile, stride):
    last = max(0,size-tile)
    return sorted({*range(0,last,stride),last})


@torch.inference_mode()
def refine_masks(image, rooms, icons, predict, device):
    if max(image.size)<1500:
        return 0
    h,w = rooms.shape
    # Exactly two detail pixels per graph pixel. Only four scalar accumulators
    # survive a tile, independent of upload resolution and neural channel count.
    detail = image.resize((2*w,2*h),Image.Resampling.LANCZOS)
    accum = np.zeros((4,h,w),np.float32)
    tile = 384
    taper = np.minimum(1,(np.minimum(np.arange(tile),np.arange(tile)[::-1])+1)/32)
    blend = (taper[:,None]*taper).astype(np.float32)
    count = 0
    for y in starts(detail.height,tile,320):
        for x in starts(detail.width,tile,320):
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
    rooms[near & (wall>.86)] = 2
    free = near & (icons==0)
    icons[free & (window>.90)] = 1
    icons[free & (door>.90)] = 2
    return count
