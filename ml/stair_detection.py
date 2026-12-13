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


def spiral_flights(gray):
    ink = (gray<150).astype(np.uint8)
    contours = cv2.findContours(ink,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]
    angles = np.arange(360)*np.pi/180
    hits = []
    for contour in contours:
        x,y,w,h = cv2.boundingRect(contour)
        if not (22<=min(w,h)<=145 and .9<=w/h<=1.1):
            continue
        cx,cy = x+(w-1)/2,y+(h-1)/2
        r = min(w,h)/2
        if abs(cv2.contourArea(contour)/(np.pi*r*r)-1)>.12:
            continue
        radii = np.linspace(.26*r,.80*r,max(8,round(.54*r)))
        xs = np.rint(cx+np.cos(angles[:,None])*radii).astype(int)
        ys = np.rint(cy+np.sin(angles[:,None])*radii).astype(int)
        signal = ink[ys,xs].mean(axis=1)
        if np.count_nonzero(signal>=.73)<8:
            continue
        from scipy.signal import find_peaks
        peaks = find_peaks(np.tile(signal,3),height=.73,prominence=.36,distance=9)[0]
        peaks = peaks[(peaks>=360)&(peaks<720)]-360
        if len(peaks)<8 or len(peaks)>24:
            continue
        spacing = np.diff(np.r_[peaks,peaks[0]+360])
        if np.max(spacing)>2.2*np.median(spacing) or np.std(spacing)>.29*np.mean(spacing):
            continue
        if any(np.hypot(cx-s["cx"],cy-s["cy"])<r*.3 for s in hits):
            continue
        hits.append(dict(type="spiral",cx=cx,cy=cy,width=r/.9,run=2*r,rotation=int(peaks[0]),
                         stepCount=len(peaks),needs_review=True,evidence="radial_treads",
                         sourceBox=dict(x=x,y=y,width=w,height=h)))
    return hits


def detect_stairs(image):
    gray_image = image.convert("L")
    gray_image.thumbnail((1024,1024))
    scale = max(image.size)/max(gray_image.size)
    gray = np.asarray(gray_image)
    turns = detect_turns(gray)
    singles = []
    for flight in straight_flights(gray):
        if any(box["x"] <= flight["cx"] <= box["x"]+box["width"] and
               box["y"] <= flight["cy"] <= box["y"]+box["height"]
               for box in (item["sourceBox"] for item in turns)):
            continue
        singles.append(flight)
    spirals = spiral_flights(gray)
    items = [flight for flight in singles+turns if not any(
        np.hypot(flight["cx"]-s["cx"],flight["cy"]-s["cy"]) < s["run"]/2 for s in spirals)] + spirals
    for item in items:
        for key in ("cx","cy","run","width","landingLength","flightGap"):
            if key in item:
                item[key] *= scale
        if "sourceBox" in item:
            item["sourceBox"] = {k:v*scale for k,v in item["sourceBox"].items()}
    return items
