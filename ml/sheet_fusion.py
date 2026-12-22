"""Reconcile joint predictions with independent masks, strokes and editor coordinates."""
import cv2
import numpy as np

from dense_symbols import overlaps
from catalog_symbols import closet_panels
from appliance_marks import electrical_fixtures
from stair_detection import arrow_sign
from window_strips import unsupported_pane, recover_bays

DOORS=("swing","double","sliding","pocket","passage")
WINDOWS=("single","multi_bay","recessed")
STAIRS={"straight":"straight","L":"l_shape","U":"u_shape","spiral":"spiral"}


def swing_score(view,x,y,span,depth):
    """Seek a quarter arc with blank flanks, plus a perpendicular door leaf."""
    t=np.linspace(.17,1.4,19)[None,:]
    sign,side,factor,offset=np.array(np.meshgrid((-1,1),(-1,1),(.85,.95,1.,1.08,1.15),
                                                (-.24,0,.24,.48))).reshape(4,-1,1)
    radius=factor*span
    j=x-sign*radius/2
    i=y+side*depth*offset
    def sample(u,v):
        return view[np.rint(v).astype(int).clip(0,len(view)-1),
                    np.rint(u).astype(int).clip(0,view.shape[1]-1)].astype(np.float32)
    def arc(r):
        return sample(j+sign*r*radius*np.cos(t),i+side*r*radius*np.sin(t))
    center=arc(1)
    leaf=sample(j,i+side*radius*np.linspace(.18,.9,16))
    contrast=np.minimum(arc(.83),arc(1.17))-center
    return float(np.max(((contrast>12)&(center<225)).mean(1)*((leaf<225).mean(1))))


def jamb_match(p,o):
    # The training box includes the swept door leaf. Project its local
    # hinge line onto the host before comparing opening centers.
    a=p["angle"]//90
    x,y,w,h=[p[k] for k in ("cx","cy","width","height")]
    if p["kind"] in ("swing","double"):
        dx,dy=((0,-1),(1,0),(0,1),(-1,0))[a]
        x+=dx*w/2
        y+=dy*h/2
    b=o["bbox_orig_px"]
    u,v=b["x2"]-b["x1"],b["y2"]-b["y1"]
    length=max(u,v)
    return ((u>v)==(a%2==0) and .55*length<(w if u>v else h)<1.65*length
            and np.hypot(x-(b["x1"]+b["x2"])/2,y-(b["y1"]+b["y2"])/2)<.23*length)


def projecting_sill(gray,rooms,opening,scale):
    """A recessed exterior light has two rails plus an outward projecting sill."""
    b=opening["bbox_orig_px"]
    x,y=(opening["centroid_proc_px"][k] for k in ("x","y"))
    a,c,u,v=(round(b[k]) for k in ("x1","y1","x2","y2"))
    if v-c>u-a:
        gray,rooms,x,y,a,c,u,v=gray.T,rooms.T,y,x,c,a,v,u
    if not (16<=(u-a)*scale<=42 and 10<=y<len(rooms)-10 and 5<=x<rooms.shape[1]-5):
        return False
    # A much deeper semantic footprint than the printed rail is typical
    # of glazed doors. Keep the jamb when there is a swept leaf outside.
    if opening["area_proc_px"]>1.45*(u-a)*(v-c)*scale**2:
        return False
    above,below=(rooms[round(y)+off,round(x)-4:round(x)+5] for off in (-9,9))
    if (above<=1).mean()>.8 and (below>=3).mean()>.8:
        sign=-1
    elif (below<=1).mean()>.8 and (above>=3).mean()>.8:
        sign=1
    else:
        return False
    lo=round((y-6)/scale)
    strip=gray[lo:round((y+6)/scale),a+3:u-3]
    if min(strip.shape)<10:
        return False
    rows=np.flatnonzero((strip<198).mean(1)>.70)
    if not rows.size:
        return False
    rails=sorted(sign*((g.mean()+lo)*scale-y) for g in np.split(rows,np.flatnonzero(np.diff(rows)>1)+1))
    return (len(rails)==3 and -3.6<rails[0]<-1 and 1<rails[1]<3.5
            and 3.5<rails[2]<5.7 and 1.4<rails[2]-rails[1]<3.5)


def reconcile_openings(items,peaks,gray,scale,scan=True,rooms=None,graph_gray=None):
    eligible=[p for p in peaks if p["kind"] in DOORS+WINDOWS and p["calibrated"]]
    result=[]
    ink=None
    widths=[]
    for o in items:
        if o["type"]=="door":
            b=o["bbox_proc_px"]
            size=max(b["x2"]-b["x1"],b["y2"]-b["y1"])
            if size>=12:
                widths.append(size)
    typical=float(np.median(widths)) if len(widths)>=4 else 0
    for o in items:
        b=o["bbox_orig_px"]
        w,h=b["x2"]-b["x1"],b["y2"]-b["y1"]
        length,depth=max(w,h),min(w,h)
        match=next((p for p in eligible if jamb_match(p,o)),None)
        if scan and o.get("evidence")=="trained_window_strip":
            # The same aperture may be proposed by the rail head and the
            # semantic detector. Retain the complete jamb-to-jamb span.
            axis,cross=("x","y") if w>h else ("y","x")
            if any(q["type"]=="window" and q.get("evidence")=="icon_and_printed_jambs"
                   and abs(o["centroid_proc_px"][cross]-q["centroid_proc_px"][cross])<3
                   and q["bbox_orig_px"][axis+"1"]<=b[axis+"1"]+.20*length
                   and q["bbox_orig_px"][axis+"2"]>=b[axis+"2"]-.20*length
                   and q["bbox_orig_px"][axis+"2"]-q["bbox_orig_px"][axis+"1"]>1.5*length
                   for q in items):
                continue
        if (scan and rooms is not None and o["type"]=="door"
                and o.get("evidence")=="icon_and_printed_jambs" and not match
                and projecting_sill(gray,rooms,o,scale)):
            o=dict(o,type="window",icon_class=1,evidence="exterior_rails_and_sill")
        if (scan and not match and rooms is not None and graph_gray is not None
                and o.get("evidence")=="icon_segmentation_argmax" and o["type"]=="door"
                and length*scale<14 and depth*scale<=3.5 and
                sum(abs(q["centroid_proc_px"]["x" if w<h else "y"]-o["centroid_proc_px"]["x" if w<h else "y"])<3
                    and abs(q["centroid_proc_px"]["y" if w<h else "x"]-o["centroid_proc_px"]["y" if w<h else "x"])<34
                    for q in items if q["type"]=="door")>=3):
            # Repeated short responses on a single unbroken rail often come
            # from dimension ticks. A real jamb interrupts the printed rail.
            view=gray if w>=h else gray.T
            a,c,e,f=(round(b[k]) for k in (("x1","y1","x2","y2") if w>=h else ("y1","x1","y2","x2")))
            strip=view[max(0,c-3):f+3,max(0,a-3):e+3]
            if strip.size and (strip<176).mean(axis=1).max()>.92:
                continue
        if (scan and not match and o["type"]=="door" and length*scale<.4*typical
                and depth>.5*length and o.get("evidence")=="icon_segmentation_argmax"):
            # Reject a tiny jamb response squeezed between a pane and a door.
            x,y=[o["centroid_orig_px"][k] for k in ("x","y")]
            neighbors={q["type"] for q in items if q is not o
                       and q["bbox_orig_px"]["x1"]-1.5*depth<=x<=q["bbox_orig_px"]["x2"]+1.5*depth
                       and q["bbox_orig_px"]["y1"]-1.5*depth<=y<=q["bbox_orig_px"]["y2"]+1.5*depth}
            if neighbors=={"window","door"}:
                continue
        if (scan and o["type"]=="window" and not o.get("ambiguous") and not match
                and rooms is not None and graph_gray is not None and unsupported_pane(o,rooms,graph_gray)):
            continue
        if (scan and not match and o["type"]=="door" and o.get("evidence")=="icon_segmentation_argmax"
                and length*scale<min(8,.36*typical) and rooms is not None and graph_gray is not None):
            # A disconnected response smaller than a third of a typical
            # door in this drawing needs jamb ink or a real interior span.
            x,y=(round(o["centroid_proc_px"][k]) for k in ("x","y"))
            patch=graph_gray[max(0,y-6):y+7,max(0,x-6):x+7]
            along,cross=(x,y) if w>=h else (y,x)
            grid=rooms if w>=h else rooms.T
            if depth*scale<=2.2 and patch.size and patch.min()>=150:
                continue
            if (7<=cross<len(grid)-7 and 0<=along<grid.shape[1]
                    and min(grid[cross-7,along],grid[cross+7,along])<=1
                    and depth*scale>=.45*length*scale and (patch<150).mean()>.4):
                continue
        if scan and o["type"]=="window" and o.get("evidence","").startswith("icon_"):
            # Tiny slivers left at a jamb: no independent window glyph.
            if length*scale<7 and not match:
                continue
            if 10<=length*scale<=38 and length>2.5*depth and depth>0:
                x,y=(b["x1"]+b["x2"])/2,(b["y1"]+b["y2"])/2
                # Check ink at native resolution. A weak projected swing
                # cannot replace a window without an actual arc and leaf.
                if ink is None:
                    n=max(2,round(1.5/scale))
                    ink=cv2.erode(gray,np.ones((n,n),np.uint8))
                strength=swing_score(ink,x,y,w,h) if w>h else swing_score(ink.T,y,x,h,w)
                swing=match and match["kind"]=="swing" and match["orientation"]>=.8
                if strength>=(.50 if swing else .60) and not (match and match["kind"] in WINDOWS):
                    o=dict(o,type="door",icon_class=2,evidence="swing_arc_and_leaf")
        if match and ((o["type"]=="door")==(match["kind"] in DOORS)):
            o=dict(o,subtype=match["kind"],symbol_score=round(match["score"],4))
        result.append(o)
    return recover_bays(merge_pane_halves(result),gray,scale) if scan else result


def merge_pane_halves(items):
    """Pair an unmatched rail extension with an equal-width jamb half.
    Two independently segmented windows are never joined.
    """
    for rail in list(items):
        if rail.get("evidence")!="printed_window_rails" or rail["type"]!="window":
            continue
        rb=rail["bbox_proc_px"]
        along,across=("x","y") if rb["x2"]-rb["x1"]>rb["y2"]-rb["y1"] else ("y","x")
        width=rb[along+"2"]-rb[along+"1"]
        if width<10:
            continue
        for o in items:
            if o["type"]!="window" or o.get("evidence")!="icon_and_printed_jambs":
                continue
            b=o["bbox_proc_px"]
            if (abs((b[along+"2"]-b[along+"1"])/width-1)>.15 or
                    max(abs(rb[across+i]-b[across+i]) for i in ("1","2"))>1.5):
                continue
            gap=max(b[along+"1"],rb[along+"1"])-min(b[along+"2"],rb[along+"2"])
            if not 0<=gap<=.23*width:
                continue
            for suffix in ("proc_px","orig_px"):
                box=o["bbox_"+suffix]
                other=rail["bbox_"+suffix]
                box[along+"1"]=min(box[along+"1"],other[along+"1"])
                box[along+"2"]=max(box[along+"2"],other[along+"2"])
                o["centroid_"+suffix][along]=(box[along+"1"]+box[along+"2"])/2
            o.update(evidence="paired_glazing_rails",group_size=2)
            o["area_proc_px"]+=rail["area_proc_px"]
            items.remove(rail)
            break
    return items


def confirm_stairs(peaks,stairs,gray):
    for p in peaks:
        kind=STAIRS.get(p["kind"])
        if not kind or not p["calibrated"]:
            continue
        for stair in stairs:
            if stair.get("type","straight")!=kind:
                continue
            radius=max(p["width"],p["height"])
            if np.hypot(p["cx"]-stair["cx"],p["cy"]-stair["cy"])>.4*radius:
                continue
            stair["symbol_score"]=round(p["score"],4)
            # The quarter-turn head predicts a canonical glyph rotation.
            # A spiral turn or the end of a return flight cannot on its
            # own tell us which landing or start angle to export.
            if kind!="straight" or p["orientation"]<.8 or stair.get("direction_verified"):
                break
            turned=bool(stair["rotation"]%180)
            if turned!=(p["angle"]%180==0) or stair["stepCount"]<6:
                break
            view=gray.T if turned else gray
            x,y=(stair["cy"],stair["cx"]) if turned else (stair["cx"],stair["cy"])
            w,h=stair["width"],stair["run"]
            patch=view[max(0,round(y-h*.53)):round(y+h*.53),max(0,round(x-w*.55)):round(x+w*.55)]
            sign=arrow_sign(patch,w,h)
            if sign and sign==(1 if p["angle"]<180 else -1):
                stair.update(needs_review=False,direction_verified=True,rotation=(p["angle"]+270)%360,
                             direction_evidence="learned_and_printed_arrow")
            break


def closed_frame(gray):
    """Reject letters and wall corners with no enclosing symbol outline."""
    h,w=gray.shape
    if min(h,w)<8:
        return False
    ink=gray<min(222,np.percentile(gray,85)-24)
    if not .09<ink.mean()<.52:
        return False
    for axis in (ink,ink.T):
        n=max(2,round(len(axis)*.20))
        votes=axis[:,1:-1].mean(1)
        if min(votes[:n].max(),votes[-n:].max())<.67:
            return False
    return True


def reconcile_symbols(peaks,furniture,stairs,original,gray,icons,rooms,scale):
    """Validate joint predictions in page space. Never auto-import an isolated peak."""
    confirm_stairs(peaks,stairs,original)
    furniture.extend(electrical_fixtures(icons,rooms,original,scale,furniture))
    for item in closet_panels(icons,gray,scale,rooms):
        if not any(overlaps(item,o) for o in furniture):
            furniture.append(item)
    # Only add a new fixture if a corresponding *independent* semantic
    # component exists under the predicted footprint. Generic appliance
    # masks cannot identify the specific appliance without the new head.
    semantic={"wardrobe":3,"stove":4,"fridge":4,"washer_dryer":4,"toilet":5,"sink":6,"bathtub":9}
    for p in peaks:
        k=p["kind"]
        if k in DOORS+WINDOWS or k in STAIRS or (not p["calibrated"] and k not in semantic):
            continue
        cx,cy,w,h=[p[n]*scale for n in ("cx","cy","width","height")]
        if min(cx-w/2,cy-h/2)<0 or cx+w/2>gray.shape[1] or cy+h/2>gray.shape[0]:
            continue
        if min(w,h)<5:
            continue
        patch=np.s_[round(cy-h/2):round(cy+h/2),round(cx-w/2):round(cx+w/2)]
        mask=icons[patch]
        if (rooms[patch]<=2).mean()>.24 or (mask==1).mean()>.1 or (mask==2).mean()>.1:
            continue
        hits=[o for o in furniture if overlaps(o,p)]
        if hits:
            if not p["calibrated"] or len(hits)!=1 or hits[0]["type"]!=k:
                continue
            hit=hits[0]
            hit["symbol_score"]=round(p["score"],4)
            area=hit["width"]*hit["height"]/(p["width"]*p["height"])
            aligned=(abs(hit["cx"]-p["cx"])<p["width"]*.15 and abs(hit["cy"]-p["cy"])<p["height"]*.15)
            if (aligned and .72<area<1.35 and p["score"]>.65 and p["orientation"]>.82
                    and int(hit["rotation"])%360==p["angle"] and k in ("sofa","bed","stove","sink","toilet")
                    and (k not in semantic or (mask==semantic[k]).mean()>.48)):
                hit["needs_review"]=False
            continue
        if k in semantic:
            coverage=(mask==semantic[k]).mean()
            if p["calibrated"] and p["score"]>=.45 and coverage>=.42:
                evidence="joint_symbol_and_mask"
            elif (max(original.shape)>=850 and coverage>=.62 and
                  p["score"]>=(.4 if k=="fridge" else .30) and k in ("fridge","stove","washer_dryer","wardrobe")
                  and (k=="wardrobe" or (rooms[patch]==(6 if k=="washer_dryer" else 3)).mean()>.75)):
                # The appliance mask is shared by ovens, washing machines
                # and fridges. Use room context and keep these review-only.
                evidence="fixture_mask_and_room"
            else:
                continue
        elif (p["score"]>=.78 and (mask>0).mean()<.12 and closed_frame(gray[patch])
              and k in ("bed","sofa","table","armchair","desk","coffee_table","shower",
                        "kitchen_counter","kitchen_island")):
            # A boxed label can still fool a head. Only suggest a free
            # object where the room class also agrees. Chairs need grouping.
            context={"bed":(5,), "shower":(6,), "kitchen_counter":(3,), "kitchen_island":(3,),
                     "sofa":(4,), "armchair":(4,), "desk":(4,5), "coffee_table":(4,), "table":(3,4)}
            if np.isin(rooms[patch],context[k]).mean()<.75:
                continue
            evidence="joint_symbol_and_frame"
        else:
            continue
        item={key:p[key] for key in ("cx","cy","width","height")}
        item.update(type=k,rotation=p["angle"],needs_review=True,
                    evidence=evidence,symbol_score=round(p["score"],4))
        furniture.append(item)
