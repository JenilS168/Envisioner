"""Corroborate CAD peaks with printed frames and their interior symbols.

All coordinates in this module are source pixels. Neither low-confidence
network peaks nor a single unlabelled rectangle can trigger an import.
"""
import cv2
import numpy as np

from dense_symbols import overlaps


def frames(gray):
    side = max(gray.shape)
    ink = (gray < 190).astype(np.uint8)
    found = []
    for contour in cv2.findContours(ink,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h = cv2.boundingRect(contour)
        if min(w,h)<max(6,.011*side) or max(w,h)>.31*side:
            continue
        ratio = cv2.contourArea(contour)/(w*h)
        if ratio>=.56:
            found.append((x+w/2,y+h/2,w,h,ratio))
    # A very dense engineering sheet can have thousands of tiny text boxes.
    return sorted(found,key=lambda f:f[2]*f[3],reverse=True)[:400]


def proposals(gray, peaks, known, labels, icons, scale):
    factor = min(1,1250/max(gray.shape))
    view = cv2.resize(gray,None,fx=factor,fy=factor,interpolation=cv2.INTER_AREA) if factor<1 else gray
    rects = frames(view)
    size = max(view.shape)
    output = []

    def add(kind, box, evidence, angle=None):
        x,y,w,h = box[:4]
        item = dict(type=kind,cx=x/factor,cy=y/factor,width=w/factor,height=h/factor,
                    evidence=evidence,needs_review=True,
                    rotation=(90 if h>w else 0) if angle is None else angle)
        if not any(overlaps(item,o) for o in output):
            output.append(item)

    for box in rects:
        x,y,w,h,fill = box
        if fill<.82 or min(w,h)<.018*size or max(w,h)<.032*size:
            continue
        patch = view[round(y-h/2):round(y+h/2),round(x-w/2):round(x+w/2)]
        long,short = max(w,h),min(w,h)
        ratio = long/short
        votes = {p["type"] for p in peaks if abs(p["cx"]*factor-x)<.24*w and abs(p["cy"]*factor-y)<.24*h
                 and .45*w<p["width"]*factor<2*w and .45*h<p["height"]*factor<2*h}
        nearby = {p["name"] for p in labels if np.hypot(p["cx"]*factor-x,p["cy"]*factor-y)<.22*size}
        region = icons[round((y-h/2)*scale/factor):round((y+h/2)*scale/factor),
                       round((x-w/2)*scale/factor):round((x+w/2)*scale/factor)]
        appliance = region.size and (region==4).mean()>.36
        inside = [q for q in rects if abs(x-q[0])+q[2]/2<=w/2+1 and abs(y-q[1])+q[3]/2<=h/2+1
                  and .025*w*h<q[2]*q[3]<.72*w*h]
        if ratio<1.45 and long<.11*size:
            rings = [q for q in inside if .59<q[4]<.83 and .78<q[2]/q[3]<1.26]
            burners = {(a>x,b>y) for a,b,c,d,_ in rings
                       if .10*w<abs(a-x)<.35*w and .08*h<abs(b-y)<.38*h and .21<d/h<.47}
            if len(burners)==4:
                add("stove",box,"four_burners")
                continue
            if any(abs(x-a)<.12*w and abs(y-b)<.12*h and .48<c/w<.89 for a,b,c,d,_ in rings):
                if appliance or "washer_dryer" in votes or nearby & {"Laundry","Utility"}:
                    add("washer_dryer",box,"drum_in_appliance")
                    continue
            if "fridge" in votes and (appliance or "Kitchen" in nearby):
                norm = cv2.resize(patch,(40,40))
                # A diagonal appliance cross is different from four burners.
                if all((np.diag(a)[4:-4]<195).mean()>.65 for a in (norm,norm[::-1])):
                    add("fridge",box,"crossed_appliance")
                    continue
        if "bed" in votes and 1.04<ratio<2.35 and .07*size<long<.26*size:
            pillows = [(a,b) for a,b,c,d,_ in inside if .09<c*d/(w*h)<.29 and
                       (.23<abs(a-x)/w<.46 if w>h else .23<abs(b-y)/h<.46)]
            if pillows:
                angle = (90 if pillows[0][0]>x else 270) if w>h else (180 if pillows[0][1]>y else 0)
                add("bed",box,"cad_pillow",angle)
                # Two matched bedside blocks just outside the headboard.
                flank = []
                for q in rects:
                    a,b,c,d,r = q
                    along,across = ((a-x)/w,(b-y)/h) if w>h else ((b-y)/h,(a-x)/w)
                    if (.26<abs(along)<.52 and .53<abs(across)<.73 and r>.86
                            and .015<c*d/(w*h)<.10 and (along>0)==(angle in (90,180))):
                        flank.append((across,q))
                if len(flank)==2 and flank[0][0]*flank[1][0]<0 and all(
                        .78<flank[0][1][j]/flank[1][1][j]<1.28 for j in (2,3)):
                    for _,q in flank:
                        add("nightstand",q,"paired_bedside_blocks",angle)
                continue
        if 1.35<ratio<3.5 and ("table" in votes or "desk" in votes):
            seats = []
            for q in rects:
                a,b,c,d,r = q
                if .035<=c*d/(w*h)<=.20 and .56<=r<.83 and .48<c/d<2.1 and min(c,d)>.016*size:
                    dx,dy=abs(a-x)/w,abs(b-y)/h
                    if (dx<.46 and .5<dy<.87) or (dy<.46 and .5<dx<.87):
                        seats.append(q)
            if len(seats)>=3 or (len(seats)==1 and ("desk" in votes or "Office" in nearby or "Study" in nearby)):
                add("desk" if len(seats)==1 else "table",box,"seated_worktop")
            # A matching seat outline at a detected writing table can be
            # valid without three other seats. Require a second table vote.
            paired=len(seats)==1 and "table" in votes and any(
                o["type"]=="table" and abs(o["cx"]*factor-x)<.1*w and abs(o["cy"]*factor-y)<.1*h
                for o in known)
            for q in seats:
                if paired or len(seats)>=3 or any(abs(p["cx"]*factor-q[0])<q[2]*.5 and abs(p["cy"]*factor-q[1])<q[3]*.5
                                       for p in peaks if p["type"]=="chair"):
                    add("chair",q,"seat_at_worktop",90 if q[0]<x-w/2 else 270 if q[0]>x+w/2 else 180 if q[1]>y else 0)
        if 3.6<ratio<12 and fill>.90 and .018*size<short<.055*size:
            # A slim cabinet along the wall, opposite a seating cluster.
            beside_wall = any(p["type"]=="sofa" and abs(p["cx"]*factor-x)<1.4*long
                              and abs(p["cy"]*factor-y)<long for p in peaks)
            living = any(p["name"]=="Living Room" and np.hypot(p["cx"]*factor-x,p["cy"]*factor-y)<1.2*long
                         for p in labels)
            if living and ("tv_console" in votes or (ratio>7 and beside_wall and not inside)):
                add("tv_console",box,"slim_media_frame")
        if 1.5<ratio<2.55 and "bathtub" in votes and "Bath" in nearby and .085*size<long<.22*size:
            add("bathtub",box,"bath_frame")
    # A rail bisects many wardrobe symbols. Their sloping clothes hangers
    # produce repeated, narrow, non-solid strokes across the rail.
    for p in peaks:
        if p["type"] not in ("wardrobe","tv_console") or p["score"]<.38:
            continue
        x,y,w,h = [p[k]*factor for k in ("cx","cy","width","height")]
        if not 1.8<max(w,h)/min(w,h)<5.7:
            continue
        strip = view[max(0,round(y-h*.45)):round(y+h*.45),max(0,round(x-w*.45)):round(x+w*.45)]
        strip = strip.T if w>h else strip
        if min(strip.shape)<10:
            continue
        ink = strip<175
        counts = np.count_nonzero(ink[1:] & ~ink[:-1],axis=0)
        if (counts>=7).mean()<.45 or ink.mean()>.42:
            continue
        # Reject orthogonal tile grids and ordinary straight tread bars.
        if (ink.mean(1)>.78).mean()>.06:
            continue
        add("wardrobe",(x,y,w,h),"clothes_rail")
    items=[item for item in output if not any(overlaps(item,o) for o in known)]
    items.extend(kitchen_frames(rects,labels,known+items,factor))
    return items


def kitchen_frames(rects,labels,known,factor):
    """Resolve a run of base cabinets and an island around printed appliances."""
    result=[]
    kitchens=[p for p in labels if p["name"]=="Kitchen"]
    if not kitchens:
        return result
    def append(kind,x,y,w,h,signal):
        obj=dict(type=kind,cx=x/factor,cy=y/factor,width=w/factor,height=h/factor,
                 evidence=signal,rotation=90 if h>w else 0,needs_review=True)
        if any(overlaps(obj,p) for p in known+result
               if not (kind=="kitchen_island" and p["type"] in ("sink","stove"))):
            return
        result.append(obj)
    for x,y,w,h,fill in rects:
        short,long=min(w,h),max(w,h)
        if fill<.9 or not any(np.hypot(k["cx"]*factor-x,k["cy"]*factor-y)<3*long for k in kitchens):
            continue
        if 1.9< long/short <4.2:
            burners=[p for p in known if p["type"]=="stove" and abs(p["cx"]*factor-x)<.42*w
                     and abs(p["cy"]*factor-y)<.42*h and .35*short<max(p["width"],p["height"])*factor<.89*short]
            for p in burners:
                axis=0 if w>h else 1
                along=(p["cx"]*factor-x,p["cy"]*factor-y)[axis]
                for a,b,c,d,r in rects:
                    opposite=(a-x,b-y)[axis]
                    if (.6<r<.83 and .85<c/d<1.17 and .3*short<c<.7*short and
                            abs(a-x)+c/2<w/2 and abs(b-y)+d/2<h/2 and opposite*along<-.05*long**2):
                        append("sink",a,b,c,d,"island_basin")
                        append("kitchen_island",x,y,w,h,"burners_and_basin")
        if long>1.24*short:
            continue
        for axis in (0,1):
            cells=[(x,y,w,h)]
            for _ in range(9):
                prev=cells[-1]
                nxt=next((q for q in rects if q[4]>.90 and
                          .8*w<q[2]<1.2*w and .8*h<q[3]<1.2*h and
                          abs(q[1-axis]-prev[1-axis])<.08*short and
                          abs(q[axis]-prev[axis]-(prev[axis+2]+q[axis+2])/2)<.09*short),None)
                if not nxt:
                    break
                cells.append(nxt)
            if len(cells)>=4:
                end=cells[-1]
                append("kitchen_counter",(x+end[0])/2,(y+end[1])/2,
                       end[0]-x+(w+end[2])/2,end[1]-y+(h+end[3])/2,"aligned_cabinets")
    return result

