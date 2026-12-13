"""Resolve CAD seating from shared upholstery outlines before importing individual chairs."""
import cv2
import numpy as np

from dense_symbols import overlaps
from symbol_shapes import boxes


def _cushions(frame, rectangles):
    """Find adjacent cushions with a common back."""
    x,y,w,h = frame
    if not (1.55 <= w/h <= 4.4 and h >= 8):
        return None
    seats = sorted((a,b,c,d) for a,b,c,d in rectangles
                   if x-1<=a and y-1<=b and a+c<=x+w+1 and b+d<=y+h+1
                   and .55*h<=d<=.93*h and .49<=c/d<=1.85 and .17*w<=c<=.57*w)
    for first in seats:
        row = [first]
        for seat in seats:
            a,b,c,d = seat
            last = row[-1]
            if abs(a-last[0]-last[2])<=max(2,.12*h) and abs(b-first[1])<=.13*h and abs(d-first[3])<=.16*h:
                if a>last[0] and .7<=c/first[2]<=1.42:
                    row.append(seat)
        span = row[-1][0]+row[-1][2]-row[0][0]
        if not 2<=len(row)<=5 or span<.70*w:
            continue
        top = first[1]-y
        bottom = y+h-first[1]-first[3]
        # A plain row of rectangles could be desk chairs. A sofa has a narrow
        # continuous upholstered strip behind the entire row.
        back = any(abs(a-x)<=.20*w and c>=span*.82 and c<=w+2 and 2<=d<=.40*h
                   and (abs(b+d-first[1])<=2 or abs(b-first[1]-first[3])<=2)
                   and y-1<=b and b+d<=y+h+1 for a,b,c,d in rectangles)
        if back and max(top,bottom)>=.08*h:
            return 0 if top>bottom else 180
    return None


def plausible_seat(item, rooms, icons, scale):
    """Reject grids on walls and in closets before replacing any existing symbols."""
    x,y,w,h = [item[key]*scale for key in ("cx","cy","width","height")]
    if min(w,h)<12 or max(w,h)<1.55*min(w,h):
        return False
    region = np.s_[max(0,round(y-h/2)):round(y+h/2),max(0,round(x-w/2)):round(x+w/2)]
    floor = rooms[region]
    if not floor.size or np.isin(floor,(0,1,2,6,8,9)).mean()>.5:
        return False
    return (icons[region]!=0).mean()<.40


def resolve_seating(gray, items, rooms=None, icons=None, scale=1):
    factor = min(1,760/max(gray.shape))
    view = cv2.resize(gray,None,fx=factor,fy=factor,interpolation=cv2.INTER_AREA) if factor<1 else gray
    rects = boxes(view)
    sofas = []
    for vertical in (False,True):
        rect = [(y,x,h,w) for x,y,w,h in rects] if vertical else rects
        plane = view.T if vertical else view
        frames = []
        for frame in rect:
            angle = _cushions(frame,rect)
            if angle is not None:
                frames.append((frame,angle))
        # Three touching cushions sometimes share an outer stroke with the wall
        # and have no closed contour enclosing the entire couch.
        for x,y,w,h in rect:
            if not 8<=h<=.09*max(view.shape) or not .65<=w/h<=1.55:
                continue
            row = sorted((a,c) for a,b,c,d in rect if a>=x and a<x+4.5*w
                         and abs(b-y)<=1 and abs(d-h)<=2 and .8*w<=c<=1.2*w)
            end = x+w
            count = 1
            for a,c in row:
                if abs(a-end)<=2:
                    end = a+c
                    count += 1
            if not 3<=count<=5:
                continue
            for side,edge in ((-1,y),(1,y+h-1)):
                for offset in range(2,max(3,round(.4*h))+1):
                    pos = edge+side*offset
                    if pos<1 or pos>=plane.shape[0]-1 or end>plane.shape[1]:
                        continue
                    line = plane[pos,x:end].astype(float)
                    light = plane[pos-side,x:end].astype(float)
                    if np.mean((line<244)&(light-line>=5))>.77:
                        frames.append(((x,min(y,pos),end-x,h+offset),0 if side<0 else 180))
                        break
        for frame,angle in frames:
            x,y,w,h = frame
            if vertical:
                x,y,w,h = y,x,h,w
            item = dict(type="sofa",cx=(x+w/2)/factor,cy=(y+h/2)/factor,width=w/factor,height=h/factor,
                        rotation=((angle+270)%360 if vertical else angle),evidence="shared_sofa_back",needs_review=True)
            if rooms is not None and icons is not None and not plausible_seat(item,rooms,icons,scale):
                continue
            if any(i["type"]=="sofa" and not i.get("needs_review") and overlaps(item,i) for i in items):
                continue
            if not any(overlaps(item,s) for s in sofas):
                sofas.append(item)
    result = []
    ambiguous = bedside_pairs(items)
    for index,item in enumerate(items):
        if index in ambiguous:
            item = dict(item,needs_review=True,evidence="possible_bed_pillows")
        if item["type"] in ("chair","armchair","sofa","table") and any(overlaps(item,s) for s in sofas):
            continue
        if item["type"]=="table":
            # A low table between two facing sofas is a separate catalog object.
            flank = [s for s in sofas if abs(s["cx"]-item["cx"])<1.8*max(s["width"],item["width"])
                     and abs(s["cy"]-item["cy"])<1.8*max(s["height"],item["height"])]
            for i,a in enumerate(flank):
                for b in flank[i+1:]:
                    axis = "cx" if a["height"]>a["width"] else "cy"
                    cross = "cy" if axis=="cx" else "cx"
                    shorter = min(a["height"],b["height"]) if axis=="cx" else min(a["width"],b["width"])
                    if ((a["rotation"]-b["rotation"])%360==180 and
                            (a[axis]-item[axis])*(b[axis]-item[axis])<0 and
                            max(abs(s[cross]-item[cross]) for s in (a,b))<.35*shorter):
                        item = dict(item,type="coffee_table",needs_review=True,evidence="table_between_sofas",
                                    rotation=90 if item["height"]>item["width"] else 0)
        result.append(item)
    return result+sofas


def bedside_pairs(items):
    """Flag pairs of small marks along a headboard without deleting real seats."""
    ambiguous = set()
    for bed in items:
        if bed["type"] not in ("bed","king_bed"):
            continue
        for axis,cross,length,width in (("cx","cy","width","height"),("cy","cx","height","width")):
            for sign in (-1,1):
                nearby = [(i,c) for i,c in enumerate(items) if c["type"]=="chair"
                          and .25*bed[length]<=sign*(c[axis]-bed[axis])<=.9*bed[length]
                          and abs(c[cross]-bed[cross])<.48*bed[width]
                          and c[width]<.58*bed[width] and c[length]<.56*bed[length]]
                for i,a in nearby:
                    for j,b in nearby:
                        if (a[cross]<bed[cross]<b[cross] and
                                abs(a[axis]-b[axis])<.2*bed[length] and
                                .25*bed[width]<b[cross]-a[cross]<.78*bed[width]):
                            ambiguous.update((i,j))
    return ambiguous
