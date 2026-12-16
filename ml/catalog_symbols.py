"""Review proposals backed by semantic masks and visible symbol geometry."""
import cv2
import numpy as np

from dense_symbols import overlaps


def fixtures(icons, rooms, scale):
    hits = []
    for cls,kind in ((5,"toilet"),(6,"sink"),(9,"bathtub")):
        mask = (icons==cls).astype(np.uint8)
        for contour in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h = cv2.boundingRect(contour)
            area = cv2.contourArea(contour)
            if not (3<=min(w,h) and max(w,h)<=65 and area>=.36*w*h and area>=12):
                continue
            (cx,cy),(rw,rh),angle = cv2.minAreaRect(contour)
            # Local X follows the longer side for tubs and vanities, local Y for WCs.
            angle = (angle+(90 if rh>rw else 0)+(90 if kind=="toilet" else 0))%180
            hits.append(dict(type=kind,cx=cx/scale,cy=cy/scale,width=w/scale,height=h/scale,
                             rotation=round(angle),needs_review=True,evidence="semantic_fixture",
                             room_class=int(rooms[round(cy),round(cx)])))
    return hits


def catalog_variants(items, gray):
    for obj in items:
        if obj["type"]=="toilet" and obj.get("room_class")==6:
            angle=tank_direction(gray,obj)
            if angle is not None:
                obj.update(rotation=angle,needs_review=False,evidence="bathroom_tank_and_bowl")
    # Only replace a sink with a counter/vanity if a printed enclosing rectangle
    # contains it. Two sinks must share that same frame to become a double vanity.
    sinks = [item for item in items if item["type"]=="sink"]
    if not sinks:
        return items
    contours = cv2.findContours((gray<165).astype(np.uint8),cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]
    used = set()
    combined = []
    for c in sorted(contours,key=cv2.contourArea):
        x,y,w,h = cv2.boundingRect(c)
        if min(w,h)<5 or not 1.8<=max(w,h)/min(w,h)<=7 or cv2.contourArea(c)<.84*w*h:
            continue
        found = [s for s in sinks if id(s) not in used and x<s["cx"]<x+w and y<s["cy"]<y+h
                 and 1.6*s["width"]*s["height"] < w*h < 12*s["width"]*s["height"]]
        if len(found)==2:
            kind = "double_vanity"
        elif len(found)==1 and found[0].get("room_class")==3:
            kind = "kitchen_counter"
        else:
            continue
        combined.append(dict(type=kind,cx=x+w/2,cy=y+h/2,width=w,height=h,rotation=0 if w>=h else 90,
                             needs_review=True,evidence="enclosed_sink"))
        used.update(map(id,found))
    return [i for i in items if id(i) not in used]+combined


def tank_direction(gray,obj):
    """Require a crossbar at one end, a hollow bowl and a closed rim."""
    x,y,w,h=[obj[k] for k in ("cx","cy","width","height")]
    if min(w,h)<11 or not 1.34<=max(w,h)/min(w,h)<=2.1:
        return None
    crop=gray[max(0,round(y-h/2)):round(y+h/2),max(0,round(x-w/2)):round(x+w/2)]
    if w>h:
        crop=crop.T
    if min(crop.shape)<10:
        return None
    ink=cv2.resize(crop,(20,32))<193
    if not .14<ink.mean()<.53:
        return None
    votes=[]
    for sign in (1,-1):
        view=ink[::sign]
        profile=view[:,5:-5].mean(1)
        if (profile[5:12].max()<.80 or profile[13:22].mean()>.18 or
                profile[24:].max()<.55 or profile[20:25].min()>.15):
            continue
        if min(view[10:24,:6].any(1).mean(),view[10:24,-6:].any(1).mean())<.5:
            continue
        votes.append((0 if h>w else 270)+(0 if sign==1 else 180))
    return votes[0]%360 if len(votes)==1 else None


def cad_details(image, existing, model, infer):
    # Smaller symbols get a second view. Tile-only proposals always need review.
    if max(image.size)<750:
        return existing
    from cad_furniture import plan_input
    net,_,automatic = model
    candidates = []
    for y0,y1 in ((0,.56),(.44,1)):
        for x0,x1 in ((0,.56),(.44,1)):
            left,top = round(x0*image.width),round(y0*image.height)
            crop = image.crop((left,top,round(x1*image.width),round(y1*image.height)))
            view,scale = plan_input(crop)
            for item in infer(net,view,scale,automatic):
                if item["cx"]>=crop.width or item["cy"]>=crop.height:
                    continue
                item.update(cx=item["cx"]+left,cy=item["cy"]+top,needs_review=True,evidence="cad_tile")
                candidates.append(item)
    result = list(existing)
    for item in sorted(candidates,key=lambda i:-i["score"]):
        if not any(overlaps(item,other) for other in result):
            result.append(item)
    return result


def orient_cad(items,gray,scale):
    for item in items:
        if item.get("evidence") not in ("cad_tile","cad_furniture"):
            continue
        cx,cy,w,h = (item[k]*scale for k in ("cx","cy","width","height"))
        patch = gray[max(0,round(cy-h*.57)):round(cy+h*.57),
                     max(0,round(cx-w*.57)):round(cx+w*.57)]
        if patch.size==0:
            continue
        contours = cv2.findContours((patch<180).astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]
        for c in sorted(contours,key=cv2.contourArea,reverse=True):
            (_, _),(a,b),angle = cv2.minAreaRect(c)
            if min(a,b)<4 or not .45*w*h<a*b<1.25*w*h:
                continue
            if max(a,b)>min(a,b)*1.18:
                item["rotation"] = round(angle+(90 if b>a else 0)+(90 if item["type"]=="bed" else 0))%180
            if item["type"]=="sofa":
                poly = cv2.approxPolyDP(c,.035*cv2.arcLength(c,True),True)
                if len(poly)==6 and not cv2.isContourConvex(poly) and .48<cv2.contourArea(c)/(a*b)<.84:
                    item.update(type="l_sofa",needs_review=True,evidence="sectional_outline")
            break
