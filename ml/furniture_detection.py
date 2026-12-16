"""Conservative multi-scale matching for common top-view furniture symbols."""
from functools import lru_cache

import cv2
import numpy as np
from symbol_model import classify
from dense_symbols import appearances, appearance_agrees, detect_dense, overlaps
from symbol_shapes import agreement, shape_candidates
from furniture_verifier import supported


def ink(gray):
    # Suppress smooth paper/fill colors while retaining faint interior strokes.
    return np.minimum(cv2.subtract(cv2.GaussianBlur(gray,(0,0),3),gray),40)


@lru_cache(maxsize=1)
def templates():
    result = []
    for group,(kind,base_rotation,raw,source) in enumerate(appearances()):
        # Plain furniture outlines can also match doors, walls or CAD hatching.
        # Reserve the new non-bed exemplars for the verified gradient detector.
        if source == "synthetic" or (source == "additional" and kind != "bed"):
            continue
        scales = np.geomspace(.55,2.35,20) if source in ("review","additional") else (.55,.7,.85,1.,1.15,1.35,1.6,1.9,2.3)
        for zoom in scales:
            patch = ink(cv2.resize(raw,None,fx=zoom,fy=zoom))
            if kind == "sofa" and max(patch.shape) < 34:
                continue
            for quarter in range(4):
                result.append((kind,(base_rotation-90*quarter)%360,np.ascontiguousarray(np.rot90(patch,quarter)),
                               source,group,zoom))
    return result


def merge_suggestions(existing, proposals):
    """Keep existing detections and add spatially distinct review-only proposals."""
    # A repeated line pattern alone is weak sofa evidence on CAD drawings.
    # Preserve it for inspection while requiring an independent class match
    # for automatic import. Other classes retain their calibrated defaults.
    result = [dict(item, needs_review=True)
              if item["type"] == "sofa" and not any(
                  p["type"] == "sofa" and overlaps(item,p) for p in proposals)
              else item for item in existing]
    for proposal in proposals:
        if any(overlaps(proposal, item) for item in result):
            continue
        result.append(proposal)
    return result


def dining_set(gray, table):
    """Separate a tabletop and outlined chairs inside a verified dining symbol."""
    x = max(0, round(table["cx"] - table["width"] / 2))
    y = max(0, round(table["cy"] - table["height"] / 2))
    crop = gray[y:round(table["cy"] + table["height"] / 2),
                x:round(table["cx"] + table["width"] / 2)]
    h, w = crop.shape
    if min(h, w) < 16:
        return [table]
    # Only enclosed light regions qualify. This excludes text and open strokes.
    threshold = np.percentile(crop, 94) - 5
    mask = (crop < threshold).astype(np.uint8)
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is None:
        return [table]
    outlines = []
    for contour, relation in zip(contours, hierarchy[0]):
        if relation[3] < 0:
            continue
        l, t, cw, ch = cv2.boundingRect(contour)
        if cv2.contourArea(contour) >= .42 * cw * ch:
            outlines.append((l + cw / 2, t + ch / 2, cw, ch))
    tops = [box for box in outlines if abs(box[0]/w-.5)<.12 and abs(box[1]/h-.5)<.12
            and box[2]>.3*w and box[3]>.3*h]
    if len(tops) != 1:
        return [table]
    cx, cy, tw, th = tops[0]
    seats = []
    for sx, sy, sw, sh in outlines:
        if not (.35 < sw/sh < 2.5 and .009 < sw*sh/(w*h) < .10):
            continue
        if abs(sx-cx) < tw/2 and abs(sy-cy) < th/2:
            continue
        angle = round(np.degrees(np.arctan2(sx-cx, cy-sy))) % 360
        seats.append(dict(type="chair", cx=x+sx, cy=y+sy, width=sw, height=sh,
                          rotation=angle, score=table["score"], evidence="enclosed_dining_seat"))
    if not 2 <= len(seats) <= 12:
        return [table]
    return [dict(table, cx=x+cx, cy=y+cy, width=tw, height=th), *seats]


def pyramid(bank,scale):
    # The fine bank has a 7.9% scale increment. Search every third scale,
    # then refine the two neighbouring sizes only around promising peaks.
    result=[]
    groups={}
    for j,(_,angle,_,source,group,zoom) in enumerate(bank):
        groups.setdefault((group,angle,source),[]).append(j)
    for (_,_,source),indices in groups.items():
        if source=="legacy":
            result.extend((n,[]) for n in indices)
            continue
        # The nearest native pixel pitch preserves small unscaled CAD icons.
        count=len(indices)
        search=set(range(1,count,3))
        search.add(min(range(count),key=lambda i:abs(bank[indices[i]][5]-scale)))
        if count%3==1:
            search.add(count-1)
        for j in sorted(search):
            result.append((indices[j],[indices[k] for k in (j-1,j+1) if 0<=k<count and k not in search]))
    return result


def template_peaks(view,small,patch,threshold,near=None):
    h,w = patch.shape
    kernel = np.ones((3,3),np.uint8)
    if min(h,w)<12:
        scores = cv2.matchTemplate(view,patch,cv2.TM_CCOEFF_NORMED)
        for y,x in zip(*np.where((scores>=threshold)&(scores==cv2.dilate(scores,kernel)))):
            yield float(scores[y,x]),y,x
        return
    coarse = cv2.resize(patch,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA)
    proposals = cv2.matchTemplate(small,coarse,cv2.TM_CCOEFF_NORMED)
    if near is not None:
        _,peak,_,point=cv2.minMaxLoc(proposals)
        if peak>=threshold-.25:
            near.append(point)
        if peak<max(.58,threshold-.15):
            return
    best = np.flatnonzero((proposals>=max(.58,threshold-.15))&(proposals==cv2.dilate(proposals,kernel)))
    if len(best)>8:
        best = best[np.argpartition(proposals.flat[best],-8)[-8:]]
    for idx in best:
        y,x = np.unravel_index(idx,proposals.shape)
        left,top = max(0,4*x-5),max(0,4*y-5)
        crop = view[top:4*y+h+6,left:4*x+w+6]
        if crop.shape[0]<h or crop.shape[1]<w:
            continue
        scores = cv2.matchTemplate(crop,patch,cv2.TM_CCOEFF_NORMED)
        _,score,_,(dx,dy) = cv2.minMaxLoc(scores)
        if score>=threshold:
            yield score,top+dy,left+dx


def detect_furniture(image,gray=None,compact=False):
    if gray is None:
        gray = np.asarray(image.convert("L"))
    scale = 552 / max(gray.shape)
    size = tuple(max(1,round(axis*scale)) for axis in gray.shape[::-1])
    resized = cv2.resize(gray,size)
    view = ink(resized)
    if not view.any():
        return []
    small = cv2.resize(view,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA) if min(view.shape)>=4 else view
    matches = []
    # Thin the closely spaced scale pyramid for high-resolution scans.
    # Keep all four rotations and leave the learned detector at full density.
    scan = max(gray.shape)>=850 and (resized>230).mean()>.58
    bank=() if compact else templates()
    search=([(idx,[]) for idx in range(len(bank)) if not idx//4%3] if scan else
            pyramid(bank,scale) if bank else [])
    def candidates(index,adjacent):
        _,_,patch,source,_,_=bank[index]
        h,w = patch.shape
        if h>view.shape[0] or w>view.shape[1]:
            return
        threshold = .67 if source == "legacy" else .74
        if source == "additional":
            threshold = .90
        near=[]
        for score,y,x in template_peaks(view,small,patch,threshold,near):
            yield score,y,x,patch
        if near:
            px,py=near[0]
            for idx in adjacent:
                other=bank[idx][2]
                oh,ow=other.shape
                x,y=4*px+(w-ow)//2,4*py+(h-oh)//2
                left,top=max(x-6,0),max(y-6,0)
                crop=view[top:y+oh+7,left:x+ow+7]
                if crop.shape[0]<oh or crop.shape[1]<ow:
                    continue
                scores=cv2.matchTemplate(crop,other,cv2.TM_CCOEFF_NORMED)
                _,score,_,(dx,dy)=cv2.minMaxLoc(scores)
                if score>=threshold:
                    yield score,top+dy,left+dx,other
    for index,adjacent in search:
        kind,rotation,_,source,_,_=bank[index]
        for score,y,x,patch in candidates(index,adjacent):
            h,w=patch.shape
            # A wall or a window can match a template border. Require evidence
            # for interior details (pillows, seat divisions, or the table top).
            iy, ix = max(2,h//6), max(2,w//6)
            core = patch[iy:h-iy,ix:w-ix]
            observed = view[y+iy:y+h-iy,x+ix:x+w-ix]
            if core.std() < 1 or observed.std() < 1:
                continue
            interior = cv2.matchTemplate(observed,core,cv2.TM_CCOEFF_NORMED)[0,0]
            if interior < (.80 if source == "additional" else .48):
                continue
            if classify(resized[y:y+h,x:x+w]) != kind and (score<.79 or interior<.72):
                continue
            matches.append((score,kind,rotation,int(x),int(y),w,h,source))
    kept = []
    for score,kind,rotation,x,y,w,h,source in sorted(matches,reverse=True):
        if any(max(0,min(x+w,X+W)-max(x,X))*max(0,min(y+h,Y+H)-max(y,Y))
               >.36*min(w*h,W*H) for _,_,_,X,Y,W,H,_ in kept):
            continue
        kept.append((score,kind,rotation,x,y,w,h,source))
    items = [dict(type=kind,rotation=rot,score=round(score,3),needs_review=score < {"additional": .97, "review": .82}.get(source,.72),
                 cx=(x+w/2)/scale,cy=(y+h/2)/scale,width=w/scale,height=h/scale)
            for score,kind,rot,x,y,w,h,source in kept]
    shapes = shape_candidates(resized)
    for shape in shapes:
        for field in ("cx","cy","width","height"):
            shape[field] /= scale
    # The gradient pass can only accept a proposal with an agreeing shape.
    for candidate in detect_dense(image,shapes) if shapes else ():
        if any(overlaps(candidate, current) for current in items):
            continue
        geometry = next((s for s in shapes if agreement(s,candidate)), None)
        if geometry is None or not appearance_agrees(gray,candidate):
            continue
        candidate["needs_review"] = True
        if geometry is not None:
            candidate.update({k:geometry[k] for k in ("cx","cy","width","height","rotation")})
        items.append(candidate)
    result = []
    for item in items:
        if item.get("needs_review") and not supported(gray,item):
            continue
        parts = dining_set(gray,item) if item["type"] == "table" else [item]
        if item.get("needs_review"):
            for part in parts:
                part["needs_review"] = True
        result.extend(parts)
    return result
