"""Refine icon extents where a straight printed wall has two visible jambs."""
import numpy as np


def sliding_span(item,ink,along,across,axis,scale):
    """Find full-height stops around a partly segmented sliding track."""
    panel=dict(item,type="door",icon_class=2,evidence="interior_sliding_panel")
    if not scale:
        return panel
    offset=max(0,along-40)
    strip=ink[across-4:across+5,offset:along+41]
    stops=np.flatnonzero((strip<175).mean(0)>=.88)+offset
    left,right=stops[stops<along-4],stops[stops>along+4]
    if left.size and right.size and 18<=right[0]-left[-1]<=40:
        lo,hi=int(left[-1]),int(right[0])
        for frame,factor in (("proc_px",1),("orig_px",1/scale)):
            panel["bbox_"+frame]=dict(item["bbox_"+frame],**{axis+"1":round(lo*factor,2),
                                                             axis+"2":round(hi*factor,2)})
            panel["centroid_"+frame]=dict(item["centroid_"+frame],**{axis:round((lo+hi)*factor/2,2)})
    return panel


def screen_openings(items,rooms,icons,gray,scale=None):
    """Reject isolated rail-like hatching and tiny segmentation speckles on scans."""
    result=[]
    for item in items:
        if item["type"]!="window":
            result.append(item)
            continue
        b=item["bbox_proc_px"]
        w,h=b["x2"]-b["x1"],b["y2"]-b["y1"]
        x,y=[round(item["centroid_proc_px"][k]) for k in ("x","y")]
        signal=item.get("evidence")
        # A tracked sliding panel in a partition between distinct interior
        # rooms is often labelled as a window by the icon head.
        if signal=="icon_segmentation_argmax" and 14<=max(w,h)<=42:
            along,across=(x,y) if w>=h else (y,x)
            grid=rooms if w>=h else rooms.T
            ink=gray if w>=h else gray.T
            half=round(max(w,h)*.4)
            if across>=9 and across+9<len(grid) and along>=half:
                top,bottom=grid[[across-9,across+9],along-half:along+half]
                strip=ink[across-4:across+5,along-half:along+half]
                if (len(top)==2*half and ((top!=bottom)&(top>=3)&(bottom>=3)).mean()>.90
                        and (strip<195).mean(1).max()>.8 and (strip<195).mean()>.28):
                    result.append(sliding_span(item,ink,along,across,"x" if w>=h else "y",scale))
                    continue
        if signal=="icon_segmentation_argmax":
            long,short=max(w,h),min(w,h)
            if long<8 or (long<14 and short>=.62*long and (long<10 or short>=8)):
                continue
            # At the edge of a cropped sheet a continuation of the wall
            # often becomes a wide, clipped window in the semantic mask.
            if short>=7 and long<3*short and (min(b["x1"],b["y1"])<1 or
                    b["x2"]>=gray.shape[1]-1 or b["y2"]>=gray.shape[0]-1):
                continue
            patch=gray[round(b["y1"]):round(b["y2"]),round(b["x1"]):round(b["x2"])]
            if patch.size and short>=.68*long and (patch<180).mean(axis=int(w>=h)).max()<.88:
                continue
        if signal in ("printed_window_rails","trained_window_strip"):
            # Suppress individual trim strokes already covered by a full pane.
            along,across=("x","y") if w>=h else ("y","x")
            if any(o["type"]=="window" and o.get("evidence")=="icon_segmentation_argmax"
                   and abs(o["centroid_proc_px"][across]-item["centroid_proc_px"][across])<4
                   and 2.8*max(w,h)<o["bbox_proc_px"][along+"2"]-o["bbox_proc_px"][along+"1"]
                   and o["bbox_proc_px"][along+"1"]-2<=b[along+"1"] and
                   b[along+"2"]<=o["bbox_proc_px"][along+"2"]+2 for o in items):
                continue
            nearby=icons[max(0,y-7):y+8,max(0,x-7):x+8]
            if (nearby==1).sum()<8:
                # Recessed panes can have no icon pixels. Look for a sibling
                # glazing bay along the same wall, not just nearby parallel ink.
                along,across=("x","y") if w>=h else ("y","x")
                pos=item["centroid_proc_px"]
                def sibling(other):
                    point=other["centroid_proc_px"]
                    delta=abs(point[along]-pos[along])
                    return (other["type"]=="window" and abs(point[across]-pos[across])<4
                            and max(w,h)*.7<delta<36 and
                            (other.get("evidence")=="icon_segmentation_argmax" or
                             12<=max(w,h)<16 and delta>max(w,h)))
                if not any(sibling(other) for other in items):
                    continue
        result.append(item)
    return result


def partition_doors(items,walls,rooms,icons,gray,scale):
    """Recover a white doorway between two ink returns on a shared interior boundary."""
    import cv2
    ink=cv2.erode(gray,np.ones((5,5),np.uint8))
    for wall in walls:
        a,b=np.array([wall[k] for k in ("x1","y1","x2","y2")]).reshape(2,2)*scale
        length=np.linalg.norm(b-a)
        if length<25 or min(abs(b-a))>.04*length:
            continue
        axis=(b-a)/length
        normal=np.array([-axis[1],axis[0]])
        points=np.linspace(a,b,round(length)+1)
        x,y=np.rint(points).astype(int).T
        blank=np.flatnonzero(ink[y,x]>=239)
        for run in np.split(blank,np.flatnonzero(np.diff(blank)>1)+1):
            if not 12<=len(run)<=33 or run[0]<4 or run[-1]+5>=len(points):
                continue
            jambs=np.r_[run[0]-4:run[0],run[-1]+1:run[-1]+5]
            if (ink[y[jambs],x[jambs]]<210).mean()<.75:
                continue
            center=points[run].mean(0)
            sample=np.rint(points[run,None,:]+normal*np.array([-7,7])[:,None]).astype(int)
            if sample.min()<0 or (sample>=gray.shape[::-1]).any():
                continue
            sides=rooms[sample[:,:,1],sample[:,:,0]]
            if not ((sides[:,0]!=sides[:,1])&(sides.min(1)>=3)).mean()>.78:
                continue
            if any(np.linalg.norm(center-[item["centroid_proc_px"][k] for k in ("x","y")])<len(run)*.85
                   for item in items):
                continue
            ends=points[run[[0,-1]]]
            low,high=ends.min(0)-abs(normal)*2,ends.max(0)+abs(normal)*2
            item=dict(type="door",icon_class=2,area_proc_px=len(run)*4,
                      evidence="partition_jambs",group_size=1,ambiguous=False)
            for unit,factor in (("proc_px",1),("orig_px",1/scale)):
                item["centroid_"+unit]=dict(x=round(center[0]*factor,2),y=round(center[1]*factor,2))
                item["bbox_"+unit]=dict(zip(("x1","y1","x2","y2"),np.round(np.r_[low,high]*factor,2).tolist()))
            items.append(item)
    return items


def printed_windows(walls, gray, scale, existing):
    """Find three-rail window glyphs bracketed by solid jambs on an existing host."""
    windows = []
    h, w = gray.shape
    centers = [np.array([p["x"], p["y"]]) for p in (c["centroid_orig_px"] for c in existing)]
    for wall in walls:
        start = np.array([wall["x1"], wall["y1"]], float)
        delta = np.array([wall["x2"], wall["y2"]]) - start
        length = np.linalg.norm(delta)
        if length * scale < 14 or min(abs(delta)) > .04 * length:
            continue
        axis = delta / length
        normal = np.array([-axis[1], axis[0]])
        along = np.arange(round(length) + 1)
        half = max(4, round(5 / scale))
        offsets = np.arange(-half, half+1)
        points = np.rint(start + along[:, None, None]*axis + offsets[None, :, None]*normal).astype(int)
        band = gray[np.clip(points[:, :, 1], 0, h-1), np.clip(points[:, :, 0], 0, w-1)]
        # Each ink band must be separated from the next by light glazing.
        ink = band < 205
        ink_starts = ink[:, 1:] & ~ink[:, :-1]
        rails = ((ink_starts.sum(axis=1) + ink[:, 0]) >= 3) & ((band > 230).sum(axis=1) >= 2)
        jamb = (band[:, abs(offsets) <= max(1, round(2/scale))] < 150).mean(axis=1) >= .6
        for run in np.split(np.flatnonzero(rails), np.flatnonzero(np.diff(np.flatnonzero(rails)) > 2) + 1):
            if len(run) < 9/scale:
                continue
            first, last = run[0], run[-1]
            # Extend only through the light part between two observed jambs.
            reach = max(5, round(18/scale))
            left = np.flatnonzero(jamb[:first])
            right = np.flatnonzero(jamb[last+1:]) + last + 1
            if not len(left) or not len(right):
                continue
            a, b = left[-1] + 1, right[0] - 1
            if first-a > reach or b-last > reach or len(run) < .42*(b-a+1):
                continue
            center = start + (a+b)/2*axis
            if any(abs((p-center) @ axis) <= (b-a)/2 + 5/scale
                   and abs((p-center) @ normal) <= 6/scale for p in centers):
                continue
            ends = start + np.array([a,b])[:,None] * axis
            low, high = ends.min(0)-abs(normal)*2/scale, ends.max(0)+abs(normal)*2/scale
            item = dict(type="window", icon_class=1, area_proc_px=round((b-a)*scale*4),
                        evidence="printed_window_rails", group_size=1, ambiguous=False)
            for suffix, factor in (("orig_px",1), ("proc_px",scale)):
                item["centroid_"+suffix] = dict(x=round(center[0]*factor,2), y=round(center[1]*factor,2))
                item["bbox_"+suffix] = dict(x1=round(low[0]*factor,2), y1=round(low[1]*factor,2),
                                            x2=round(high[0]*factor,2), y2=round(high[1]*factor,2))
            windows.append(item)
            centers.append(center)
    return windows


def align_openings(candidates, walls, gray, scale):
    result = []
    h,w = gray.shape
    for item in candidates:
        p = item["centroid_orig_px"]
        center = np.array([p["x"],p["y"]],float)
        box = item["bbox_orig_px"]
        spans = np.array([box["x2"]-box["x1"],box["y2"]-box["y1"]])
        hosts = []
        for wall in walls:
            start = np.array([wall["x1"],wall["y1"]],float)
            delta = np.array([wall["x2"],wall["y2"]])-start
            length = np.linalg.norm(delta)
            if length < 10/scale:
                continue
            axis = delta / length
            pos = (center-start) @ axis
            if not 0 <= pos <= length:
                continue
            # Long thin icon masks encode the opening direction at intersecting walls.
            if spans.max() > 2*max(1,spans.min()) and abs(axis[spans.argmax()]) < .8:
                continue
            anchor = start + pos*axis
            dist = np.linalg.norm(center-anchor)
            if dist < 6/scale:
                hosts.append((dist, anchor, axis, pos, length))
        if not hosts:
            result.append(item)
            continue
        proposals = []
        nearest_is_solid = False
        for index, (dist, anchor, axis, pos, length) in enumerate(sorted(hosts, key=lambda h: h[0])):
            normal = np.array([-axis[1], axis[0]])
            half = max(2, round(2/scale))
            extent = max(3, round(spans @ abs(axis)/2))
            radius = round(max(12/scale, min(45/scale, extent*3.2)))
            # A graph edge can end at the jamb. Read the printed ink just beyond it.
            along = np.arange(-min(radius, int(pos)+3), min(radius, int(length-pos)+3)+1)
            pts = anchor + along[:,None,None]*axis + np.arange(-half,half+1)[None,:,None]*normal
            coords = np.rint(pts).astype(int)
            band = gray[np.clip(coords[:,:,1],0,h-1), np.clip(coords[:,:,0],0,w-1)]
            solid = band[np.abs(along)<=extent+2]
            if index == 0 and len(solid)>=2*extent+3:
                low,high = np.percentile(solid,[5,95])
                nearest_is_solid = high<165 and high-low<20
            light = np.flatnonzero(np.median(band,axis=1)>210)
            for gap in np.split(light, np.flatnonzero(np.diff(light)>1)+1):
                if len(gap)<max(4,5/scale) or gap[0]<2 or gap[-1]+3>len(along):
                    continue
                # The predicted footprint must reach this aperture on the host.
                offset = min(abs(along[gap]))
                if offset > min(7/scale, max(2/scale, extent*.6)):
                    continue
                if max(np.median(band[gap[0]-2:gap[0]]),np.median(band[gap[-1]+1:gap[-1]+3]))>165:
                    continue
                if len(gap)>2.4*max(4,spans.max()):
                    continue
                midpoint = np.mean(along[gap])
                if not 0 <= pos+midpoint <= length:
                    continue
                ends = anchor + along[[gap[0],gap[-1]],None]*axis
                cost = dist + offset + .12*abs(midpoint)
                proposals.append((cost, anchor+axis*midpoint,
                                  ends.min(0)-abs(normal)*half, ends.max(0)+abs(normal)*half))
        if proposals:
            _,centroid,low,high = min(proposals,key=lambda p:p[0])
            item = dict(item, evidence="icon_and_printed_jambs")
            for suffix,factor in (("orig_px",1),("proc_px",scale)):
                item["centroid_"+suffix] = dict(x=round(centroid[0]*factor,2),y=round(centroid[1]*factor,2))
                item["bbox_"+suffix] = dict(x1=round(low[0]*factor),y1=round(low[1]*factor),
                                            x2=round(high[0]*factor),y2=round(high[1]*factor))
        elif nearest_is_solid:
            continue
        result.append(item)
    return result + printed_windows(walls, gray, scale, result)
