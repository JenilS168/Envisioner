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
        # Each band is a contiguous integer interval. Its median is the
        # midpoint, and the median of four gaps is the mean of the inner two.
        breaks = np.flatnonzero(np.diff(ys)>1)
        starts = ys[np.r_[0,breaks+1]]
        ends = ys[np.r_[breaks,len(ys)-1]]
        centers = ((starts+ends)//2)[ends-starts<=3].tolist()
        for start in range(len(centers)-6):
            group = centers[start:start+5]
            a,b,c,d = sorted(y-x0 for x0,y in zip(group,group[1:]))
            spacing = (b+c)/2
            if not 3<=spacing<=16 or max(spacing-a,d-spacing)>max(1.5,.28*spacing):
                continue
            for y in centers[start+5:]:
                if abs(y-group[-1]-spacing)>max(1.5,.28*spacing):
                    break
                group.append(y)
            if len(group)<7:
                continue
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
    # Very faint treads can disappear on just one page rotation. Keep
    # contrast-enhanced proposals only with an independent printed arrow.
    enhanced = _detect_at_scale(gray,640,True)
    if enhanced:
        verify_directions(gray,enhanced,[])
        verified = [s for s in enhanced if s["direction_verified"]]
        if verified:
            return verified
    x,y,w,h = cv2.boundingRect((gray < float(np.median(gray))-12).astype(np.uint8))
    if w==0:
        return []
    left,top = x,y
    content = gray[top:top+h,left:left+w]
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
        if not (22<=min(w,h)<=max(145,.21*max(gray.shape)) and .9<=w/h<=1.1):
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
        if len(peaks)<8 or len(peaks)>26:
            continue
        spacing = np.diff(np.r_[peaks,peaks[0]+360])
        # A partial turn has one blank sector. Require the remaining spokes
        # to span at least half a circle at a stable tread pitch.
        arc=spacing.max()>2.2*np.median(spacing)
        pitch=np.delete(spacing,spacing.argmax()) if arc else spacing
        if (arc and (spacing.max()>180 or len(peaks)<10 or np.std(pitch)>.16*np.mean(pitch))
                or np.std(pitch)>.29*np.mean(pitch)):
            continue
        if any(np.hypot(cx-s["cx"],cy-s["cy"])<r*.3 for s in hits):
            continue
        start=int(peaks[(spacing.argmax()+1)%len(peaks)]) if arc else int(peaks[0])
        hits.append(dict(type="spiral",cx=cx,cy=cy,width=r/.9,run=2*r,rotation=start,
                         stepCount=len(peaks),needs_review=True,direction_verified=False,
                         evidence="partial_radial_treads" if arc else "radial_treads",
                         sourceBox=dict(x=x,y=y,width=w,height=h)))
    return hits


def filled_pointer(patch, width, run):
    """Look for the tapered solid head of a parallel direction leader."""
    if min(patch.shape)<8:
        return None
    factor = min(2,110/width)
    view = cv2.resize(patch,None,fx=factor,fy=factor)
    ink = np.clip((215-view.astype(np.float32))/140,0,1)
    votes = set()
    for half in range(4,min(22,round(width*.34*factor))+1,2):
        for length in (round(half*1.8),round(half*2.55)):
            shaft = max(length,round(.32*run*factor))
            template = np.zeros((shaft+length+half,4*half+1),np.float32)
            if any(a>=b for a,b in zip(template.shape,ink.shape)):
                continue
            cv2.fillConvexPoly(template,np.int32([[half,shaft],[3*half,shaft],
                                                [2*half,shaft+length]]),1)
            cv2.line(template,(2*half,0),(2*half,shaft),1,max(1,round(.34*half)))
            for sign in (-1,1):
                score = cv2.matchTemplate((ink*255).astype(np.uint8), (template[::sign]*255).astype(np.uint8),cv2.TM_CCOEFF_NORMED)
                _,peak,_,(x,y) = cv2.minMaxLoc(score)
                if peak<.84:
                    continue
                head = y+(shaft+length if sign==1 else half)
                if abs(head-ink.shape[0]/2)>.86*run*factor:
                    continue
                center = ink[y:y+len(template):,x+2*half]
                if center[::sign][:shaft].mean()>.62:
                    votes.add(sign)
    return votes.pop() if len(votes)==1 else None


def arrow_sign(patch, width, run):
    """Positive means down the working image. Require a shaft and two flanks."""
    if min(width,run)<10 or min(patch.shape)<10:
        return None
    scale = min(3,48/width)
    ink = cv2.resize(patch,None,fx=scale,fy=scale,interpolation=cv2.INTER_LINEAR)
    ink = (ink < min(195,np.percentile(ink,85)-55)).astype(np.uint8)
    if not ink.any():
        return None
    h,w = ink.shape
    # Exclude orthogonal tile grids, even if they carry an UP label nearby.
    shafts = cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((max(8,round(run*scale*.38)),1),np.uint8),
                              borderType=cv2.BORDER_CONSTANT,borderValue=0)
    columns = np.flatnonzero(shafts.any(0))
    if not columns.size:
        return filled_pointer(patch,width,run)
    groups = np.split(columns,np.flatnonzero(np.diff(columns)>1)+1)
    if len(groups)>6:
        return None
    filled = filled_pointer(patch,width,run)
    if filled:
        return filled
    votes = set()
    for sign in (1,-1):
        mask = ink if sign==1 else ink[::-1]
        for group in groups:
            x = round(group.mean())
            if abs(x-w/2)>1.62*width*scale or len(group)>.18*width*scale:
                continue
            # Require at least six distinct samples on each sloping flank.
            # Three samples can all come from a single crossing tread.
            for half in (8,10,12,14):
                if half>width*scale*.34 or x-half<0 or x+half>=w:
                    continue
                for rise in (round(half*1.2),2*half,round(half*2.7)):
                    length = max(rise+5,round(.4*run*scale))
                    tips = np.arange(length,h-4)
                    if not tips.size:
                        continue
                    # Test the whole shaft, and require whitespace ahead of the tip.
                    col = mask[:,x]
                    density = np.r_[0,np.cumsum(col,dtype=float)]
                    valid = ((density[tips]-density[tips-length]>.89*length)
                             & (density[tips+4]-density[tips+1]<=1)
                             & (abs(tips-h/2)<=.61*run*scale))
                    tips = tips[valid]
                    if not tips.size:
                        continue
                    dx = np.arange(3,half+1)
                    y = tips[:,None]-np.rint(dx*rise/half).astype(int)
                    both = np.ones(len(tips),bool)
                    for side in (-1,1):
                        edge = mask[y+np.arange(-1,2)[:,None,None],x+side*dx].max(0)
                        clear = mask[(y-rise//2).clip(0,h-1),x+side*dx]
                        ahead = mask[y+3,x+side*dx]
                        both &= (edge.mean(1)>=.84)&(clear.mean(1)<.30)&(ahead.mean(1)<.35)
                    if both.any():
                        votes.add(sign)
    return votes.pop() if len(votes)==1 else None


def faint_pointer(view,x,y,width,run):
    """Find a filled triangle whose faint shaft crosses several printed treads."""
    if min(width,run)<32:
        return None
    top,left=max(0,round(y-.6*run)),max(0,round(x-.44*width))
    crop=view[top:round(y+.6*run),left:round(x+.44*width)]
    if min(crop.shape)<14:
        return None
    ink=(crop<115).astype(np.uint8)
    votes=set()
    for u,v,w,h,area in cv2.connectedComponentsWithStats(ink)[2][1:]:
        if not (4<=w<=.25*width and .7*w<=h<=2*w and .35*w*h<area<.78*w*h):
            continue
        center=u+w//2
        if center<4 or center+4>=crop.shape[1]:
            continue
        spans=ink[v:v+h,u:u+w].sum(1)
        for sign in (-1,1):
            if spans[::sign][:2].mean()<spans[::sign][-2:].mean()+.38*w:
                continue
            start=v if sign>0 else v+h-1
            rows=start-sign*np.arange(2,round(.35*run))
            if rows.min()<0 or rows.max()>=len(crop):
                continue
            gap=crop[rows,center-4:center+5].astype(float)
            if (gap[:,[0,-1]].mean(1)-gap[:,3:6].min(1)>13).mean()>.72:
                votes.add(sign)
    return votes.pop() if len(votes)==1 else None


def shaded_flight_evidence(patch,width,run):
    """Remove transverse nosings before matching an axial leader at two scales.

    A diagonal break across a tread is useful for review but is not directional.
    Require a signed arrow at both scales to confirm an ascent.
    """
    if min(patch.shape)<14 or width<12 or run<23:
        return None,False
    cx=patch.shape[1]//2
    half=round(width*.47)
    crop=patch[:,max(0,cx-half):cx+half]
    if crop.shape[1]<.8*width:
        return None,False
    # Bounded working size keeps cost independent of source resolution.
    ratio=min(64/width,224/run)
    if ratio*width<24:
        return None,False
    sample=cv2.resize(crop,None,fx=ratio,fy=ratio,interpolation=cv2.INTER_LINEAR)
    background=cv2.morphologyEx(sample,cv2.MORPH_CLOSE,np.ones((11,11),np.uint8))
    dark=cv2.subtract(background,sample)
    # Remove the horizontal part of each tread while preserving diagonal edges.
    bars=cv2.morphologyEx(dark,cv2.MORPH_OPEN,np.ones((1,max(9,round(width*ratio*.45))),np.uint8))
    signal=cv2.subtract(dark,bars)
    level=float(np.percentile(signal,99))
    if level<10:
        return None,False
    mask=(signal>max(8,level*.35)).astype(np.uint8)
    lines=cv2.HoughLinesP(mask,1,np.pi/180,14,minLineLength=max(14,round(.58*sample.shape[1])),maxLineGap=3)
    cut=False
    for x,y,u,v in (() if lines is None else lines.reshape(-1,4)):
        if (abs(x-u)>.56*sample.shape[1] and .25*abs(x-u)<abs(y-v)<1.4*abs(x-u)
                and abs(y+v-len(sample))<.82*run*ratio):
            cut=True
    if mask.mean()<.014 or mask.mean()>.39:
        return None,cut
    votes=[]
    for size,cutoff in ((1.,.75),(.72,1.)):
        view=cv2.resize(signal,None,fx=size,fy=size,interpolation=cv2.INTER_AREA)
        ink=np.clip(view.astype(np.float32)*225/(level*cutoff),0,255).astype(np.uint8)
        # Reconnect a narrow shaft interrupted where treads cross it.
        ink=cv2.morphologyEx(ink,cv2.MORPH_CLOSE,np.ones((max(2,round(size*4)),1),np.uint8))
        votes.append(arrow_sign(255-ink,width*ratio*size,run*ratio*size))
    return (votes[0] if votes[0]==votes[1] else None),cut


def shaded_pointer(patch,width,run):
    """Confirm a light leader twice after flattening uneven paper/floor fill."""
    if min(patch.shape)<20 or width<18 or run<32:
        return None
    # Keep the vote within the actual flight, away from fixtures and labels.
    x=patch.shape[1]//2
    view=patch[:,max(0,x-round(.48*width)):x+round(.48*width)]
    low,high=np.percentile(view,(5,90))
    if not 14<=high-low<=95:
        return None
    votes=[]
    for cutoff in (.75,1.1):
        contrast=np.clip((high-view.astype(float))*200/((high-low)*cutoff),0,255)
        votes.append(arrow_sign((255-contrast).astype(np.uint8),width,run))
    return votes[0] if votes[0]==votes[1] else None


def screen_stairs(stairs,rooms,icons,scale,hints):
    """Check unverified tread patterns against semantic and landing evidence."""
    kept=[]
    for item in stairs:
        if item.get("direction_verified") or item.get("type")=="spiral":
            kept.append(item)
            continue
        x,y,w,h=[item[k]*scale for k in ("cx","cy","width","run")]
        if item["rotation"]%180:
            w,h=h,w
        patch=np.s_[max(0,round(y-h/2)):round(y+h/2),max(0,round(x-w/2)):round(x+w/2)]
        if not rooms[patch].size or (rooms[patch]<=2).mean()>.55 or (icons[patch]!=0).mean()>.45:
            continue
        kind=item.get("type","straight")
        if item.get("direction_evidence")=="dashed_return":
            box=item["sourceBox"]
            conflict=any(word in ("DN","DOWN") and box["x"]<=cx<=box["x"]+box["width"]
                         and box["y"]<=cy<=box["y"]+box["height"] for word,cx,cy in hints)
            if not conflict:
                item.update(needs_review=False,direction_verified=True)
        elif kind=="straight" and item["run"]<1.5*item["width"]:
            continue
        elif kind=="u_shape" and item["run"]<1.7*item["width"] and (rooms[patch]==11).mean()>.65:
            continue
        kept.append(item)
    return kept


def verify_directions(gray, stairs, hints):
    for item in stairs:
        kind=item.get("type","straight")
        item.setdefault("type",kind)
        if kind not in ("straight","l_shape"):
            continue
        previous = item.get("direction_evidence")
        item.update(direction_verified=False,needs_review=True)
        turned = item["rotation"]%180!=0
        view = gray.T if turned else gray
        x,y = (item["cy"],item["cx"]) if turned else (item["cx"],item["cy"])
        width,run = item["width"],item["run"]
        if min(width,run)<8 or item["stepCount"]<6:
            continue
        # Some drawings place a filled arrow just outside the flight.
        patch = view[max(0,round(y-.8*run)):round(y+.8*run),
                     max(0,round(x-1.85*width)):round(x+1.85*width)]
        if previous=="arrow":
            arrow = 1 if item["rotation"] in (0,270) else -1
        elif previous=="unchecked":
            arrow = None
        else:
            arrow = (arrow_sign(patch,width,run) or faint_pointer(view,x,y,width,run)
                     or shaded_pointer(patch,width,run))
        item["direction_evidence"] = "unchecked"
        if not arrow:
            arrow,cut=shaded_flight_evidence(patch,width,run)
            if not arrow and patch.size and 35<np.median(patch)<218:
                # Light leaders on a dark hatch have opposite polarity. Reuse
                # the same two-scale agreement and shaft test for these.
                arrow,_=shaded_flight_evidence(255-patch,width,run)
            if cut:
                item["cut_line_detected"]=True
        labels = set()
        inline = set()
        for token,cx,cy in hints:
            u,v = (cy,cx) if turned else (cx,cy)
            if abs(u-x)>.58*width:
                continue
            if token not in ("UP","DN","DOWN"):
                continue
            if .30*run<=abs(v-y)<=.5*run+.78*width:
                labels.add((1 if v<y else -1)*(1 if token=="UP" else -1))
            elif abs(v-y)<.30*run:
                inline.add(token=="UP")
        if len(labels)>1 or len(inline)>1:
            continue
        if arrow and inline=={False}:
            arrow *= -1
        if arrow and labels and arrow not in labels:
            continue
        direction = arrow or next(iter(labels),None)
        if direction:
            rotation = (270 if direction>0 else 90) if turned else (0 if direction>0 else 180)
            if kind=="l_shape" and rotation!=item["rotation"]:
                # Reversing a turn changes the approach leg and its origin.
                # A conflicting arrow needs review, never a simple flip.
                continue
            item.update(direction_verified=True,needs_review=False,rotation=rotation,
                        direction_evidence="arrow" if arrow else "printed_label")


def detect_stairs(image, hints=()):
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
    verify_directions(gray,items,[(t,x/scale,y/scale) for t,x,y in hints])
    for item in items:
        for key in ("cx","cy","run","width","landingLength","flightGap"):
            if key in item:
                item[key] *= scale
        if "sourceBox" in item:
            item["sourceBox"] = {k:v*scale for k,v in item["sourceBox"].items()}
    return items
