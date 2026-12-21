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


def unsupported_pane(item,rooms,gray):
    """Reject detached exterior rails and blank mask slivers on solid walls."""
    b=item["bbox_proc_px"]
    w,h=b["x2"]-b["x1"],b["y2"]-b["y1"]
    x,y=(round(item["centroid_proc_px"][k]) for k in ("x","y"))
    along,across=(x,y) if w>=h else (y,x)
    grid=rooms if w>=h else rooms.T
    view=gray if w>=h else gray.T
    radius=max(2,round(.35*max(w,h)))
    if not (10<=across<len(grid)-10 and radius<=along<grid.shape[1]-radius):
        return False
    sides=grid[[across-9,across+9],along-radius:along+radius]
    core=view[across-3:across+4,along-radius:along+radius]
    if (sides<=1).mean()>.90 and (core.min()>200 or item.get("evidence")!="icon_segmentation_argmax"):
        return True
    return min(w,h)>=5 and core.min()>=240 and (sides==2).mean()>.8


def _framed_runs(strip,scale):
    """Contiguous triple glazing strokes with a solid post at each end."""
    ink=strip<180
    rails=(ink[0]+(ink[1:]&~ink[:-1]).sum(0))>=3
    pad=round(2/scale)
    core=strip[pad:-pad]
    posts=(core<175).mean(0)>.72
    cols=np.flatnonzero(rails)
    for run in np.split(cols,np.flatnonzero(np.diff(cols)>2)+1):
        if run.size*scale<6:
            continue
        a,b=run[0],run[-1]+1
        reach=round(2.5/scale)
        if (run.size>.88*(b-a) and posts[max(0,a-reach):a].any()
                and posts[b:b+reach].any() and posts[a:b].mean()<.32):
            yield a,b


def recover_bays(items,gray,scale):
    """Replace a merged blob only when at least two bays and a separate
    narrow rail detection corroborate the same glazing run.
    """
    if scale>.5:
        return items
    result=list(items)
    for o in items:
        if (o["type"]!="window" or o.get("ambiguous") or
                o.get("evidence")!="icon_segmentation_argmax" or o not in result):
            continue
        box=o["bbox_orig_px"]
        axis,cross=("x","y") if box["x2"]-box["x1"]>box["y2"]-box["y1"] else ("y","x")
        lo,hi=box[axis+"1"],box[axis+"2"]
        mid=round(o["centroid_orig_px"][cross])
        if (hi-lo)*scale<48 or (box[cross+"2"]-box[cross+"1"])*scale>9:
            continue
        siblings=[p for p in result if p["type"]=="window" and not p.get("ambiguous")
                  and p.get("evidence")=="printed_window_rails"
                  and abs(p["centroid_orig_px"][cross]-mid)*scale<4
                  and lo<=p["centroid_orig_px"][axis]<=hi]
        if not siblings:
            continue
        view=gray if axis=="x" else gray.T
        half=round(4/scale)
        if mid<half or mid+half>=len(view):
            continue
        start=max(0,round(lo-28/scale))
        strip=view[mid-half:mid+half+1,start:round(hi+28/scale)]
        runs=[(start+a,start+b) for a,b in _framed_runs(strip,scale)
              if start+b>=lo and start+a<=hi]
        if len(runs)<2 or not all(any(a<=p["centroid_orig_px"][axis]<=b for a,b in runs) for p in siblings):
            continue
        others=[p for p in result if p is not o and p not in siblings]
        if any(abs(p["centroid_orig_px"][cross]-mid)*scale<6 and
               any(a<=p["centroid_orig_px"][axis]<=b for a,b in runs) for p in others):
            continue
        for a,b in runs:
            pane=dict(o,evidence="independent_glazing_bays",area_proc_px=round((b-a)*scale*4))
            for unit,factor in (("orig_px",1.),("proc_px",scale)):
                bounds=dict(o["bbox_"+unit])
                bounds[axis+"1"],bounds[axis+"2"]=round(a*factor,2),round(b*factor,2)
                pane["bbox_"+unit]=bounds
                pane["centroid_"+unit]={k:round((bounds[k+"1"]+bounds[k+"2"])/2,2) for k in ("x","y")}
            others.append(pane)
        result=others
    return result


def separate_glazing(items,gray,scale):
    """Avoid placing a wide window on top of its individual panes."""
    if scale>=1:
        return items
    removed=set()
    replacement={}
    for idx,item in enumerate(items):
        if (item.get("evidence")!="icon_segmentation_argmax" or
                item["type"]!="window" or item.get("ambiguous")):
            continue
        box=item["bbox_orig_px"]
        along,across=("x","y") if box["x2"]-box["x1"]>=box["y2"]-box["y1"] else ("y","x")
        l,r=round(box[along+"1"]),round(box[along+"2"])
        t,b=round(box[across+"1"]),round(box[across+"2"])
        if (r-l)*scale<25 or (b-t)<5 or (r-l)<4*(b-t):
            continue
        contained=[]
        for j,other in enumerate(items):
            if other.get("evidence") not in ("printed_window_rails","trained_window_strip"):
                continue
            span=other["bbox_orig_px"]
            if (span[along+"2"]-span[along+"1"]>span[across+"2"]-span[across+"1"]
                    and l-2/scale<=span[along+"1"]<span[along+"2"]<=r+2/scale
                    and t-1/scale<=other["centroid_orig_px"][across]<=b+1/scale):
                contained.append(j)
        patch=(gray if along=="x" else gray.T)[max(0,t):b,max(0,l):r]
        h,w=patch.shape
        if h<5 or w!=r-l:
            continue
        core=patch[h//5:h-h//5]
        posts=np.flatnonzero((core<154).mean(0)>.72)
        breaks=[round(run.mean()) for run in np.split(posts,np.flatnonzero(np.diff(posts)>3/scale)+1)
                if run.size and min(run.mean(),w-run.mean())>5/scale]
        bounds=[0,*breaks,w]
        widths=np.diff(bounds)
        # A complete central mullion and two equal bays as wide as another
        # pane on the same facade do not need a second strip-model proposal.
        paired=(len(breaks)==1 and w*scale>=55 and max(widths)<1.2*min(widths)
                and any(o is not item and o["type"]=="window" and
                    abs(o["centroid_orig_px"][across]-item["centroid_orig_px"][across])*scale<3 and
                    .41*w<o["bbox_orig_px"][along+"2"]-o["bbox_orig_px"][along+"1"]<.59*w and
                    abs(o["centroid_orig_px"][along]-item["centroid_orig_px"][along])>.7*w
                    for o in items))
        if not contained and not paired:
            continue
        if not breaks and (patch<175).sum(0).astype(bool).mean()>=.85:
            # One uninterrupted pane with a sub-rectangle from a second pass.
            removed.update(contained)
        elif (paired or len(breaks)>=2 or (len(breaks)==1 and w*scale>=60 and
                len({items[j]["centroid_orig_px"][along]>l+breaks[0] for j in contained})==2)
              ) and min(widths)*scale>=8 and max(widths)<1.45*min(widths):
            # Repeated ink spanning the glazing is stronger evidence than the
            # segmentation blob. Preserve the full run in both coordinate frames.
            panes=[]
            for start,end in zip(bounds,bounds[1:]):
                pane=dict(item,evidence="segmentation_and_mullions",
                          area_proc_px=round(item["area_proc_px"]*(end-start)/w))
                for suffix,factor in (("orig_px",1),("proc_px",scale)):
                    region={k:round(v*factor,2) for k,v in box.items()}
                    region[along+"1"]=round((l+start)*factor,2)
                    region[along+"2"]=round((l+end)*factor,2)
                    pane["bbox_"+suffix]=region
                    pane["centroid_"+suffix]={axis:round((region[axis+"1"]+region[axis+"2"])/2,2)
                                             for axis in ("x","y")}
                panes.append(pane)
            removed.update(contained)
            replacement[idx]=panes
    return [obj for i,item in enumerate(items) if i not in removed for obj in replacement.get(i,[item])]
