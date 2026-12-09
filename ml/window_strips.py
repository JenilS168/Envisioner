"""Recognize printed window symbols on straightened image strips along detected walls."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn


def strip_network():
    # Each input channel samples a different distance across the host wall.
    return nn.Sequential(nn.Conv1d(33, 48, 5, padding=2), nn.ReLU(),
                         nn.Conv1d(48, 48, 7, padding=3), nn.ReLU(),
                         nn.Conv1d(48, 48, 5, padding=6, dilation=3), nn.ReLU(),
                         nn.Conv1d(48, 32, 5, padding=6, dilation=3), nn.ReLU(),
                         nn.Conv1d(32, 3, 1))


@lru_cache(maxsize=1)
def classifier():
    model = strip_network()
    path = Path(__file__).with_name("models") / "window_strips.pt"
    model.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
    return model.eval()


def processing_image(gray, scale):
    size = tuple(max(1, round(s*scale)) for s in gray.shape[::-1])
    return cv2.resize(gray, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)


def sample_strip(gray, start, axis, length, offset=0):
    normal = np.array([-axis[1], axis[0]])
    xy = (start + np.arange(-18,round(length)+19)[None,:,None]*axis
          + (np.arange(-16,17)+offset)[:,None,None]*normal).astype(np.float32)
    return cv2.remap(gray, xy[:,:,0], xy[:,:,1], cv2.INTER_LINEAR,
                     borderMode=cv2.BORDER_CONSTANT, borderValue=255)


def has_window_rails(strip, run):
    """Require two persistent dark strokes separated by light glazing."""
    trim = len(run)//5
    interior = run[trim:len(run)-trim] + 18
    profile = np.median(strip[5:28,interior],axis=1)
    dark = np.flatnonzero(profile < 145)
    rails = np.split(dark,np.flatnonzero(np.diff(dark)>1)+1)
    if len(rails)!=2:
        return False
    left,right = rails
    return (max(profile[left].min(),profile[right].min())<=130 and
            profile[left[-1]+1:right[0]].max()>=205)


def window_runs(gray, walls, scale):
    work = processing_image(gray, scale)
    lines, strips = [], []
    for w in walls:
        start = np.array([w["x1"],w["y1"]])*scale
        delta = np.array([w["x2"],w["y2"]])*scale-start
        length = np.linalg.norm(delta)
        if length < 12:
            continue
        axis = delta/length
        lines.append((start,axis,length))
        strips.append(sample_strip(work,start,axis,length))
    if not strips:
        return []
    width = max(s.shape[1] for s in strips)
    batch = np.zeros((len(lines),33,width),np.float32)
    for i, strip in enumerate(strips):
        batch[i,:,:strip.shape[1]] = 1-strip.astype(np.float32)/255
    with torch.inference_mode():
        model = classifier()
        probabilities = torch.cat([model(chunk).softmax(dim=1)[:,2]
                                   for chunk in torch.from_numpy(batch).split(64)]).numpy()
    runs = []
    for values, strip, (start,axis,length) in zip(probabilities,strips,lines):
        values = values[18:19+round(length)]
        votes = np.flatnonzero(values >= 0.52)
        for run in np.split(votes, np.flatnonzero(np.diff(votes)>2)+1):
            if len(run)<7:
                continue
            a,b = run[0],run[-1]
            confidence = float(values[run].mean())
            if confidence < 0.92 or not has_window_rails(strip,run):
                continue
            runs.append((confidence,(start+(a+b)/2*axis)/scale,axis,(b-a+1)/scale))
    return sorted(runs,key=lambda r:r[0],reverse=True)


def refine_windows(existing, walls, gray, scale):
    result = list(existing)
    for confidence,center,axis,width in window_runs(gray,walls,scale):
        normal = np.array([-axis[1],axis[0]])
        neighbors = []
        for i,item in enumerate(result):
            point = item["centroid_orig_px"]
            delta = np.array([point["x"],point["y"]])-center
            if abs(delta@axis) < width/2+2/scale and abs(delta@normal) < 5/scale:
                neighbors.append(i)
        # Keep existing windows and ambiguous review decisions. A door can
        # change class only with a strong, spatially coincident window signal.
        if neighbors:
            if len(neighbors)!=1 or confidence<0.94:
                continue
            other = result[neighbors[0]]
            if other["type"]!="door" or other.get("ambiguous"):
                continue
            p = other["centroid_orig_px"]
            if abs((np.array([p["x"],p["y"]])-center)@axis)>width*.36:
                continue
        radius = abs(axis)*width/2 + abs(normal)*1.5/scale
        item = dict(type="window",icon_class=1,area_proc_px=round(width*scale*3),
                    evidence="trained_window_strip",group_size=1,ambiguous=False,
                    confidence=round(confidence,4))
        for suffix,factor in (("orig_px",1),("proc_px",scale)):
            x,y = center*factor
            dx,dy = radius*factor
            item["centroid_"+suffix] = dict(x=round(x,2),y=round(y,2))
            item["bbox_"+suffix] = dict(x1=round(x-dx,2),y1=round(y-dy,2),
                                        x2=round(x+dx,2),y2=round(y+dy,2))
        if neighbors:
            result[neighbors[0]] = item
        else:
            result.append(item)
    return result
