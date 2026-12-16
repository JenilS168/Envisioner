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
    # A blank tall rectangle alone is not enough evidence for a tub. Look
    # for a bathroom label and an adjacent basin on the same wet wall.
    for x,y,w,h,fill in rects:
        if not (fill>.9 and .09*size<max(w,h)<.22*size and 1.75<max(w,h)/min(w,h)<2.4):
            continue
        if not any(p["name"] in ("Bath","Bathroom") and abs(p["cx"]*factor-x)<1.2*w
                   and abs(p["cy"]*factor-y)<1.2*h for p in labels):
            continue
        for p in known:
            if p["type"]!="sink":
                continue
            a,b,c,d=[p[k]*factor for k in ("cx","cy","width","height")]
            if w>h:
                a,b,c,d=b,a,d,c
            u,v,s,t=(y,x,h,w) if w>h else (x,y,w,h)
            if (.75*s<c<1.65*s and .48*(s+c)<abs(a-u)<.74*(s+c)
                    and abs(abs(b-v)-(t-d)/2)<.12*t):
                add("bathtub",(x,y,w,h),"basin_and_bath_frame")
                break
    items=[item for item in output if not any(overlaps(item,o) for o in known)]
    items.extend(kitchen_frames(rects,labels,known+items,factor))
    items.extend(modular_seating(rects,labels,known+items,factor,size))
    items.extend(shaded_islands(view,rects,known+items,factor))
    return items


def shaded_islands(view,rects,known,factor):
    """A pale island with an inset sink and a contrasting floor on both sides."""
    size=max(view.shape)
    for x,y,w,h,fill in rects:
        if not (.86<fill and .025*size<min(w,h)<.075*size and 2.1<max(w,h)/min(w,h)<3.5):
            continue
        image=view.T if w>h else view
        if w>h:
            x0,y0,b,d=y,x,h,w
        else:
            x0,y0,b,d=x,y,w,h
        patch=image[max(0,round(y0-d/2)):round(y0+d/2),max(0,round(x0-b)):round(x0+b)]
        if patch.shape[1]<1.9*b or len(patch)<.95*d:
            continue
        patch=cv2.resize(patch,(80,100))
        if not all(125<np.median(zone)<230 for zone in (patch[:,:15],patch[:,-15:])):
            continue
        core=patch[6:-6,23:57]
        if (core>245).mean()<.74:
            continue
        # A small framed basin is inset into the long side. Exclude plain
        # counters, title blocks and repeated marks such as stair treads.
        holes=cv2.findContours((core>227).astype(np.uint8),cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]
        boxes=[cv2.boundingRect(c) for c in holes]
        if not any(9<=a<=24 and 10<=b<=25 and 4<j<69 for _,j,a,b in boxes):
            continue
        item=dict(type="kitchen_island",cx=x/factor,cy=y/factor,width=w/factor,height=h/factor,
                  rotation=90 if h>w else 0,evidence="inset_basin",needs_review=True)
        if not any(overlaps(item,p) for p in known):
            yield item


def modular_seating(rects,labels,known,factor,size):
    """Join adjoining sofa sections, with a media wall and room as context."""
    results=[]
    living=[p for p in labels if p["name"]=="Living Room"]
    consoles=[p for p in known if p["type"]=="tv_console"]
    if not living or not consoles:
        return results
    for x,y,w,h,fill in rects:
        if not (.48<fill<.82 and .12*size<min(w,h)<=max(w,h)<.29*size):
            continue
        if not any(abs(p["cx"]*factor-x)<.6*w and abs(p["cy"]*factor-y)<.85*h for p in living):
            continue
        tv=min(consoles,key=lambda p:np.hypot(p["cx"]*factor-x,p["cy"]*factor-y))
        dx,dy=tv["cx"]*factor-x,tv["cy"]*factor-y
        if not (.65<max(abs(dx)/w,abs(dy)/h)<1.6 and min(abs(dx)/w,abs(dy)/h)<.4):
            continue
        # Project the cluster onto the axis facing the television. The
        # repeated rows must fill a shared outline without gaps.
        vertical=abs(dy)>abs(dx)
        rows={}
        for a,b,c,d,r in rects:
            if r<.88 or abs(a-x)+c/2>w/2+2 or abs(b-y)+d/2>h/2+2:
                continue
            if vertical:
                a,b,c,d=b,a,d,c
            rows.setdefault((round(b),round(d)),[]).append((a-c/2,a+c/2))
        bands=[]
        for (cy,depth),cells in rows.items():
            cells.sort()
            if not 1<=len(cells)<=4 or any(abs(a[1]-b[0])>2 for a,b in zip(cells,cells[1:])):
                continue
            bands.append([cells[0][0],cy-depth/2,cells[-1][1],cy+depth/2,len(cells)])
        bands.sort(key=lambda b:b[1])
        if len(bands)!=4 or sum(b[-1] for b in bands)<7:
            continue
        if any(abs(a[3]-b[1])>2 for a,b in zip(bands,bands[1:])):
            continue
        # Two rows form one continuous cushion group. A narrower back
        # strip on the end section is part of that sofa, not a second table.
        if bands[0][-1]==1:
            bands.reverse()
        a,b,c,e=bands
        if (max(abs(a[j]-b[j]) for j in (0,2))>2 or abs((b[3]-b[1])-(a[3]-a[1]))>2
                or min(a[-1],b[-1],c[-1])<2 or e[-1]!=1 or e[3]-e[1]>.6*(c[3]-c[1])):
            continue
        for first,last in ((a,b),(c,e)):
            l,t=min(first[0],last[0]),min(first[1],last[1])
            r,u=max(first[2],last[2]),max(first[3],last[3])
            if vertical:
                l,t,r,u=t,l,u,r
            item=dict(type="sofa",cx=(l+r)/(2*factor),cy=(t+u)/(2*factor),
                      width=(r-l)/factor,height=(u-t)/factor,needs_review=True,
                      evidence="modular_seating",rotation=round(np.degrees(np.arctan2(-dx,dy))/90)*90%360)
            blockers=[p for p in known+results if overlaps(p,item)]
            if any(p["type"]!="table" or not p.get("needs_review") for p in blockers):
                continue
            if blockers:
                # Keep the same record in the caller's list, discarding
                # the weak table score that does not apply to this class.
                blockers[0].pop("score",None)
                blockers[0].update(item)
            else:
                results.append(item)
    return results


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

