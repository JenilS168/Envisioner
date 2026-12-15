"""Small dense model for clean line drawings. Channels come in horizontal/vertical pairs."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn

MODEL = Path(__file__).parent / "models" / "phase2" / "plan_bands.pt"


def conv(a, b, stride=1, dilation=1):
    return nn.Sequential(nn.Conv2d(a,b,3,stride,padding=dilation,dilation=dilation,bias=False),
                         nn.BatchNorm2d(b), nn.ReLU(inplace=True))


class PlanBands(nn.Module):
    def __init__(self):
        super().__init__()
        self.high = nn.Sequential(conv(1,16,2),conv(16,16))
        self.low = nn.Sequential(conv(16,32,2),conv(32,32),conv(32,32,dilation=2),
                                 conv(32,32,dilation=2),conv(32,32))
        self.decode = nn.Sequential(conv(48,24),conv(24,24),nn.Conv2d(24,24,1),nn.PixelShuffle(2))

    def forward(self,x):
        a = self.high(x)
        b = self.low(a)
        return self.decode(torch.cat((a,nn.functional.interpolate(b,scale_factor=2)),dim=1))


@lru_cache(maxsize=1)
def predictor():
    model = PlanBands()
    model.load_state_dict(torch.load(MODEL, map_location="cpu", weights_only=True))
    model.eval()
    for layer in model.modules():
        if isinstance(layer,nn.Sequential) and isinstance(layer[0],nn.Conv2d) and isinstance(layer[1],nn.BatchNorm2d):
            layer[0] = torch.nn.utils.fuse_conv_bn_eval(layer[0],layer[1])
            layer[1] = nn.Identity()
    return model.to(memory_format=torch.channels_last)


@torch.inference_mode()
def predict_bands(gray):
    scale = 256/max(gray.shape)
    resized = cv2.resize(gray,(max(1,round(gray.shape[1]*scale)),max(1,round(gray.shape[0]*scale))),
                         interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
    h,w = resized.shape
    canvas = np.zeros((256,256),np.float32)
    canvas[:h,:w] = 1-resized/255
    return predictor()(torch.from_numpy(canvas)[None,None])[0,:,:h,:w].sigmoid().numpy(),scale


def tracks(values, threshold, minimum):
    mask = (values>=threshold).astype(np.uint8)
    components,labels,stats,_ = cv2.connectedComponentsWithStats(mask)
    if components>400:
        return []
    result=[]
    for k,(x,y,w,h,size) in enumerate(stats[1:].tolist(),1):
        if w<minimum or h>8 or size<1.7*w:
            continue
        selection=labels[y:y+h,x:x+w]==k
        weights=values[y:y+h,x:x+w]*selection
        center=y+float(np.average(np.arange(h),weights=weights.sum(1)))
        result.append([round(center),x,x+w-1,float(weights.max())])
    return result


def link(walls):
    # Project each near intersection onto both centre lines. Snap the end
    # rather than leaving a small spur on the other side of a T junction.
    for axis,rows in enumerate(walls):
        for row in rows:
            c,left,right,_=row
            crosses=[x for x,a,b,_ in walls[1-axis] if a-4<=c<=b+4]
            for i,tip in enumerate((left,right),1):
                near=[x for x in crosses if abs(x-tip)<=4 and
                      (x<right-2 if i==1 else x>row[1]+2)]
                if near:
                    row[i]=min(near,key=lambda x:abs(x-tip))


def split_spans(values, ink, door):
    """Split touching masks only at printed rail breaks or interior jambs."""
    for c,left,right,confidence in tracks(values,.69,6):
        if right-left<17:
            yield c,left,right,confidence
            continue
        if door:
            strip=ink[max(0,c-4):c+5,left:right+1]
            interior=np.flatnonzero(strip.sum(0)>=3)
            interior=interior[(interior>=8)&(interior<=right-left-8)]
            if len(interior) and interior[-1]-interior[0]<=8:
                yield c,left,left+int(interior[0])+1,confidence
                yield c,left+int(interior[-1])-1,right,confidence
                continue
        else:
            strip=ink[max(0,c-3):c+4,left:right+1]
            rails=np.flatnonzero(strip.sum(0)>=2)
            runs=[s for s in np.split(rails,np.flatnonzero(np.diff(rails)>2)+1) if len(s)>=6]
            if len(runs)>1 and sum(map(len,runs))>=.56*(right-left):
                for run in runs:
                    yield c,left+int(run[0])-1,left+int(run[-1])+1,confidence
                continue
        yield c,left,right,confidence


def band_plan(gray, scale):
    """Limit the specialized model to two-tone, unshaded architectural ink."""
    h,w=gray.shape
    if min(h,w)<64 or max(h,w)>1024:
        return None
    hist=cv2.calcHist([gray],[0],None,[256],[0,256]).ravel()
    if hist[245:].sum()<.74*gray.size or hist[80:245].sum()>.002*gray.size:
        return None
    if not .025< hist[:80].sum()/gray.size <.25:
        return None
    result = _axis_plan(gray,scale)
    if result is not None:
        return result
    # Slightly skewed outer walls can clear the solid-stroke coverage
    # test in one orientation only. Keep both admission tests identical.
    result = _axis_plan(np.rot90(gray).copy(),scale)
    if result is None:
        return None
    edges,marks=result
    right=(w-1)*scale
    for mark in marks:
        for unit,bound in (("orig_px",w-1),("proc_px",right)):
            c,b=mark["centroid_"+unit],mark["bbox_"+unit]
            c.update(x=round(bound-c["y"],2),y=c["x"])
            b.update(x1=round(bound-b["y2"],2),y1=b["x1"],x2=round(bound-b["y1"],2),y2=b["x2"])
    projected=[[right-y,x,right-v,u] for x,y,u,v in edges]
    join_offset_hosts(projected,marks,scale)
    return projected,marks


def join_offset_hosts(edges,marks,scale):
    """On rotated recovery, reconnect a door split across two slightly offset bands."""
    for axis in (0,1):
        cross=1-axis
        rows=[]
        for edge in edges:
            a,b=sorted(np.reshape(edge,(2,2))/scale,key=lambda p:p[axis])
            if abs(a[cross]-b[cross])<.5:
                rows.append((a,b,edge))
        for a,b,first in rows:
            for c,d,second in rows:
                if not (0<c[axis]-b[axis]<=5 and 2<abs(b[cross]-c[cross])<=8):
                    continue
                if min(b[axis]-a[axis],d[axis]-c[axis])<18:
                    continue
                center=(b+c)/2
                marks_near=[m for m in marks if m["type"]=="door" and
                    np.linalg.norm(center-[m["centroid_orig_px"][k] for k in ("x","y")])<12]
                if len(marks_near)!=1:
                    continue
                # Anchor both ends at the nearest perpendicular junctions.
                anchors=[]
                for edge in edges:
                    p,q=np.reshape(edge,(2,2))/scale
                    if abs(p[axis]-q[axis])>.5:
                        continue
                    for start,end,side in ((a,b,0),(c,d,1)):
                        if (start[axis]-.5<=p[axis]<=end[axis]+.5 and
                            min(p[cross],q[cross])-.5<=start[cross]<=max(p[cross],q[cross])+.5):
                            anchors.append((side,p[axis]))
                left=max((x for side,x in anchors if side==0),default=None)
                right=min((x for side,x in anchors if side==1),default=None)
                if left is None or right is None or right-left<7*abs(b[cross]-c[cross]):
                    continue
                start,end=a.copy(),d.copy()
                start[axis],end[axis]=left,right
                first[:]=(np.r_[a,start]*scale).tolist()
                second[:]=(np.r_[end,d]*scale).tolist()
                edges.append((np.r_[start,end]*scale).tolist())
                edges[:]=[e for e in edges if e[:2]!=e[2:]]
                return


def _axis_plan(gray,scale):
    h,w=gray.shape
    maps,ratio=predict_bands(gray)
    walls=[tracks(maps[0],.63,5),tracks(maps[1].T,.63,5)]
    if min(map(len,walls))<2 or sum(map(len,walls))>160:
        return None
    # Reject unsupported layouts, slants and text-heavy drawings. A network
    # trained on blank residential linework must never erase a furnished plan.
    segments=[]
    marks=[]
    link(walls)
    cover=np.zeros(maps.shape[1:],np.uint8)
    ink=(cv2.resize(gray,cover.shape[::-1],interpolation=cv2.INTER_AREA)<130).astype(np.uint8)
    for axis,rows in enumerate(walls):
        def points(c,l,r):
            return (c,l,c,r) if axis else (l,c,r,c)
        for c,l,r,_ in rows:
            seg=points(c,l,r)
            cv2.line(cover,seg[:2],seg[2:],1,7)
            segments.append([v*scale/ratio for v in seg])
        for cls in (2,4):
            scores=maps[cls+axis]
            for c,l,r,confidence in split_spans(scores.T if axis else scores,ink.T if axis else ink,cls==2):
                match=[(abs(y-c),y,a,b) for y,a,b,_ in rows if abs(y-c)<=3 and a-2<=(l+r)/2<=b+2]
                if not match or confidence<.91:
                    continue
                _,c,a,b=min(match)
                l,r=max(a,l+1),min(b,r-1)
                if r-l<4:
                    continue
                x,y,u,v=points(c,l,r)
                mark=dict(type="door" if cls==2 else "window",icon_class=2 if cls==2 else 1,
                          area_proc_px=round((r-l)*3*(scale/ratio)**2),group_size=1,ambiguous=False,
                          evidence="plan_bands",confidence=round(confidence,4))
                for unit,f in (("orig_px",1),("proc_px",scale)):
                    def project(t,limit):
                        return round(max(0,min(limit-1,t/ratio))*f,2)
                    mark["centroid_"+unit]=dict(x=project((x+u)/2,w),y=project((y+v)/2,h))
                    mark["bbox_"+unit]=dict(x1=project(x-axis,w),y1=project(y-1+axis,h),
                                             x2=project(u+axis,w),y2=project(v+1-axis,h))
                marks.append(mark)
    strokes=cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
    if (strokes & cover).sum()<.97*strokes.sum() or strokes.sum()<.25*ink.sum():
        return None
    if not any(m["type"]=="door" for m in marks) or not any(m["type"]=="window" for m in marks):
        return None
    return segments,marks
