"""Detect straight stair flights from regularly spaced parallel tread marks."""
import cv2
import numpy as np
from symbol_model import classify
from turning_stairs import detect_turns


def flights(gray):
    ink = cv2.subtract(cv2.blur(gray,(1,11)),gray)
    solid = cv2.morphologyEx((ink>3).astype(np.uint8),cv2.MORPH_CLOSE,np.ones((1,3),np.uint8))
    lines = cv2.morphologyEx(solid,cv2.MORPH_OPEN,np.ones((1,14),np.uint8))
    for x in range(5,gray.shape[1]-5,5):
        ys = np.flatnonzero(lines[:,x])
        if not len(ys):
            continue
        bands = np.split(ys,np.flatnonzero(np.diff(ys)>1)+1)
        centers = [int(np.median(b)) for b in bands if len(b)<=4]
        for start in range(len(centers)-4):
            group = centers[start:start+5]
            spacing = np.median(np.diff(group))
            if not 3<=spacing<=16 or max(abs(np.diff(group)-spacing))>max(1.5,.28*spacing):
                continue
            for y in centers[start+5:]:
                if abs(y-group[-1]-spacing)>max(1.5,.28*spacing):
                    break
                group.append(y)
            bounds = []
            for y in group:
                zeros = np.flatnonzero(lines[y]==0)
                left = zeros[zeros<x]
                right = zeros[zeros>x]
                bounds.append((left[-1]+1 if len(left) else 0,right[0] if len(right) else len(lines[y])))
            lo,hi = np.median(bounds,axis=0).astype(int)
            top,bottom = group[0],group[-1]+1
            width,run=hi-lo,bottom-top
            if width<18 or not .8<=run/width<=5 or np.median(np.abs(np.array(bounds)-[lo,hi]))>.18*width:
                continue
            middle = slice(lo + width//6, hi - width//6)
            gaps = [(a+b)//2 for a,b in zip(group,group[1:])]
            dark = np.median(gray[group,middle],axis=0)
            light = np.median(gray[gaps,middle],axis=0)
            if (light-dark > 4).mean() < .75 or len(group)<7:
                continue
            patch = gray[top:bottom,lo:hi]
            if classify(patch)=="stairs":
                yield lo,top,hi,bottom,len(group)


def _detect_at_scale(gray, longest=640, enhance=False):
    scale=longest/max(gray.shape)
    view=cv2.resize(gray,tuple(max(1,round(v*scale)) for v in gray.shape[::-1]))
    if enhance:
        view=cv2.createCLAHE(clipLimit=3.,tileGridSize=(4,4)).apply(view)
    candidates=[]
    for turned in (False,True):
        for l,t,r,b,n in flights(view.T.copy() if turned else view):
            x,y,X,Y=(t,l,b,r) if turned else (l,t,r,b)
            candidates.append((n,(X-x)*(Y-y),x,y,X,Y,turned))
    kept=[]
    for n,area,x,y,X,Y,turned in sorted(candidates,reverse=True):
        if any(max(0,min(X,q[2])-max(x,q[0]))*max(0,min(Y,q[3])-max(y,q[1]))>.35*min(area,(q[2]-q[0])*(q[3]-q[1])) for q in kept):
            continue
        # A railing through the center can split one continuous tread pattern
        # into parallel strips. Keep the strongest flight in that footprint.
        duplicate = False
        for l,t,r,b,other_turn,_ in kept:
            if turned != other_turn:
                continue
            along = min(X,r)-max(x,l) if turned else min(Y,b)-max(y,t)
            short_run = min(X-x,r-l) if turned else min(Y-y,b-t)
            across = max(y,t)-min(Y,b) if turned else max(x,l)-min(X,r)
            thickness = min(Y-y,b-t) if turned else min(X-x,r-l)
            if along > .72*short_run and across <= .3*thickness:
                duplicate = True
                break
        if duplicate:
            continue
        kept.append((x,y,X,Y,turned,n))
    return [dict(cx=(x+X)/(2*scale),cy=(y+Y)/(2*scale),width=(Y-y if turned else X-x)/scale,
                 run=(X-x if turned else Y-y)/scale,rotation=90 if turned else 0,stepCount=n)
            for x,y,X,Y,turned,n in kept]


def straight_flights(gray):
    result = _detect_at_scale(gray)
    if result:
        return result
    ys,xs = np.where(gray < float(np.median(gray))-12)
    if not len(xs):
        return []
    left,top = int(xs.min()),int(ys.min())
    content = gray[top:ys.max()+1,left:xs.max()+1]
    if min(content.shape)<16:
        return []
    proposals = _detect_at_scale(content,640,True)
    if not proposals:
        return []
    witnesses = _detect_at_scale(content,512,True)
    for flight in proposals:
        if any(flight["rotation"]==other["rotation"] and
               np.hypot(flight["cx"]-other["cx"],flight["cy"]-other["cy"]) < .3*flight["run"]
               for other in witnesses):
            result.append(dict(flight,cx=flight["cx"]+left,cy=flight["cy"]+top,needs_review=True))
    return result


def detect_stairs(image):
    gray = np.asarray(image.convert("L"))
    turns = detect_turns(gray)
    singles = []
    for flight in straight_flights(gray):
        if any(box["x"] <= flight["cx"] <= box["x"]+box["width"] and
               box["y"] <= flight["cy"] <= box["y"]+box["height"]
               for box in (item["sourceBox"] for item in turns)):
            continue
        singles.append(flight)
    return singles + turns
