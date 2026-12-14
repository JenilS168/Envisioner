"""Vectorize two-weight, unshaded line drawings at their printed stroke scale."""
import cv2
import numpy as np


def binary_drawing(gray):
    if min(gray.shape)<48 or max(gray.shape)>8*min(gray.shape):
        return None
    # Reject scanned, shaded or densely annotated pages. The vector route needs
    # distinct solid wall strokes and a second, much thinner symbol stroke.
    histogram = cv2.calcHist([gray],[0],None,[256],[0,256])
    if histogram[245:].sum()<.74*gray.size or histogram[80:245].sum()>.015*gray.size:
        return None
    ink=(gray<130).astype(np.uint8)
    if not .025<ink.mean()<.25:
        return None
    if max(gray.shape)>768:
        s=768/max(gray.shape)
        ink=(cv2.resize(ink*255,None,fx=s,fy=s,interpolation=cv2.INTER_AREA)>100).astype(np.uint8)
    radius=cv2.distanceTransform(ink,cv2.DIST_C,3)
    maxima=radius[(radius>=2)&(radius==cv2.dilate(radius,np.ones((3,3),np.uint8)))]
    if not maxima.size:
        return None
    r=int(np.bincount(maxima.astype(int)).argmax())
    if not 2<=r<=12 or (maxima==r).mean()<.45:
        return None
    factor=3/r
    if factor!=1:
        ink=(cv2.resize(ink*255,None,fx=factor,fy=factor,interpolation=cv2.INTER_AREA)>100).astype(np.uint8)
    if cv2.connectedComponents(ink)[0]>300 or ink.sum()>85000:
        return None
    return ink


def bars(a, height, width):
    m=cv2.morphologyEx(a,cv2.MORPH_OPEN,np.ones((height,width),np.uint8),borderValue=0)
    for x,y,w,h,_ in cv2.connectedComponentsWithStats(m,connectivity=4)[2][1:].tolist():
        yield x,y,w,h


def swings(thin):
    """Score quarter circles with a radial leaf. Return gaps in host-axis order."""
    choices=[]
    # The leaf is vertical in the working view. Its hinge is the origin
    # of the arc, the other jamb is one leaf length away.
    dist=cv2.distanceTransform(1-thin,cv2.DIST_L2,3)
    for x,y,w,h in bars(thin,9,1):
        if w>3 or not 8<=h<=48:
            continue
        x+=w//2
        for sign in (-1,1):
            for side in (-1,1):
                radii=np.arange(max(8,h-4),h+5)
                origins=np.arange(-3,4)+ (y if sign==1 else y+h-1)
                angle=np.linspace(.17,1.32,19)
                xs=np.rint(x+side*radii[:,None,None]*np.cos(angle)).astype(int)
                ys=np.rint(origins[None,:,None]+sign*radii[:,None,None]*np.sin(angle)).astype(int)
                d=dist[ys.clip(0,thin.shape[0]-1),xs.clip(0,thin.shape[1]-1)]
                score=np.maximum(0,1-d*.62).mean(2)
                score[(x+side*radii < -2)|(x+side*radii >= thin.shape[1]+2),:]=0
                score[:,(origins < -1)|(origins >= thin.shape[0]+1)]=0
                i,j=np.unravel_index(score.argmax(),score.shape)
                if score[i,j]<.68:
                    continue
                end=int(np.clip(x+side*radii[i],0,thin.shape[1]-1))
                choices.append((float(score[i,j]),int(np.clip(origins[j],0,thin.shape[0]-1)),min(x,end),max(x,end)))
    kept=[]
    for score,c,l,r in sorted(choices,reverse=True):
        if not any(abs(c-C)<5 and min(r,R)-max(l,L)>.45*(r-l) for C,L,R in kept):
            kept.append((c,l,r))
    return kept


def strokes(ink,thin):
    lines=[]
    windows=[]
    for x,y,w,h in bars(ink,3,9):
        if 3<=h<=9:
            lines.append((y+(h-1)/2,x,x+w-1,'solid'))
    rails=[(x,y,x+w-1) for x,y,w,h in bars(thin,1,7) if h<=2]
    for l,y,r in rails:
        for a,b,d in rails:
            if 3<=b-y<=6 and abs(l-a)<=4 and abs(r-d)<=4:
                windows.append(((y+b)/2,(l+a)/2,(r+d)/2))
    for c,l,r in windows:
        lines.append((c,l,r,'window'))
    for c,l,r in swings(thin):
        center=ink[max(0,c-1):c+2,l+2:r-1]
        if center.size and center.mean()<.33 and not any(abs(c-C)<5 and min(r,R)-max(l,L)>.4*(r-l) for C,L,R in windows):
            lines.append((c,l,r,'door'))
    return lines


def consolidate(lines):
    tracks=[]
    for c,l,r,kind in sorted(lines,key=lambda v:v[1]):
        matches=[t for t in tracks if abs(t[0]-c)<=4 and t[2]+(13 if kind!='solid' else 10)>=l]
        if matches:
            t=min(matches,key=lambda t:abs(t[0]-c))
            t[2]=max(t[2],r)
            t[3].append((c,l,r,kind))
            t[0]=sum(y*(b-a) for y,a,b,_ in t[3])/sum(b-a for _,a,b,_ in t[3])
        else:
            tracks.append([c,l,r,[(c,l,r,kind)]])
    for t in tracks:
        t[0]=round(t[0])
    return tracks


def gap_evidence(view,c,l,r):
    a,b=round(l),round(r)
    strip=view[max(0,c-3):c+4,a+1:b]
    if strip.shape[1]<9:
        return False
    occupied=strip.any(0)
    # A clean break without any thin jamb or leaf marks is open circulation.
    return occupied.mean()<.58 and occupied[3:-3].any()


def extract(ink):
    thin=ink-cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((3,3),np.uint8),borderValue=0)
    tracks=[consolidate(strokes(a,b)) for a,b in ((ink,thin),(ink.T,thin.T))]
    for axis,rows in enumerate(tracks):
        # Missing leaves can be clipped by the page edge. Require a pair
        # of inked jambs, a clear gap and collinear supporting wall runs.
        view=ink.T if axis else ink
        for t in sorted(rows,key=lambda t:t[1]):
            if not t[3]:
                continue
            c,l,r,parts=t
            for other in sorted(rows,key=lambda t:t[1]):
                y,a,b,more=other
                if not more or abs(y-c)>3 or not 9<=a-r<=42:
                    continue
                if any(kind=='door' and min(abs(right-r),abs(left-a))<=2
                       for _,left,right,kind in parts+more):
                    continue
                if gap_evidence(view,c,r,a) and not any(r+4<p<a-4 and u-6<c<v+6 for p,u,v,_ in tracks[1-axis]):
                    parts.append((c,r,a,'door'))
                    parts.extend(more)
                    more.clear()
                    t[2]=r=b
        tracks[axis]=[t for t in rows if t[3]]
    for axis,rows in enumerate(tracks):
        view=ink.T if axis else ink
        for t in rows:
            c,l,r,parts=t
            for j,sign,start in [(1,-1,l),(2,1,r)]:
                if any(other is not t and abs(c-other[0])<=4 and
                       0<sign*(other[3-j]-start)<42 for other in rows):
                    continue
                targets=[p for p,a,b,_ in tracks[1-axis] if a-6<=c<=b+6 and -5<=sign*(p-start)<=40]
                if not targets:
                    continue
                end=min(targets,key=lambda p:abs(p-start))
                low,high=sorted([end,start])
                if high-low<=11:
                    t[j]=end
                elif (high-low<=15 and any(k!='solid' and min(abs(a-start),abs(b-start))<2
                                            for _,a,b,k in parts)):
                    t[j]=end
                elif gap_evidence(view,c,low,high):
                    t[j]=end
                    parts.append((c,low,high,'door'))
    for horizontal in tracks[0]:
        for vertical in tracks[1]:
            x,y=vertical[0],horizontal[0]
            if horizontal[1]-8<=x<=horizontal[2]+8 and vertical[1]-8<=y<=vertical[2]+8:
                for t,p in ((horizontal,x),(vertical,y)):
                    j=1 if abs(t[1]-p)<abs(t[2]-p) else 2
                    if abs(t[j]-p)<=8:
                        t[j]=p
    # A swing may share the leaf of an adjacent door in a tight vestibule.
    # A terminating wall, a perpendicular hinge and an interrupted host edge
    # determine the short return even when the arcs touch each other.
    for axis,rows in enumerate(tracks):
        view=ink.T if axis else ink
        for row in rows:
            c,l,r,parts=row
            for j,sign,tip in ((1,-1,l),(2,1,r)):
                if not any(k=='door' and abs(p-tip)<=3 and min(abs(a-c),abs(b-c))<=9
                           for p,_,_,runs in tracks[1-axis] for _,a,b,k in runs):
                    continue
                targets=[p for p,a,b,_ in tracks[1-axis] if a-4<=c<=b+4 and 13<=sign*(p-tip)<=30]
                if targets:
                    end=min(targets,key=lambda p:abs(p-tip))
                    low,high=sorted([end,tip])
                    jamb=view[max(0,c-2):c+3,max(0,end-2):end+3]
                    if jamb.mean()<.53 and view[max(0,c-2):c+3,round(low)+4:round(high)-3].mean()<.36:
                        row[j]=end
                        parts.append((c,low,high,'door'))
    # Opposing swings frequently touch, leaving a very short solid pier
    # between two collinear wall runs. A pier or rail is required to join.
    for axis,rows in enumerate(tracks):
        view=ink.T if axis else ink
        for row in rows:
            c,l,r,parts=row
            for other in rows:
                y,a,b,more=other
                if row is other or abs(y-c)>3 or not 0<a-r<=19:
                    continue
                support=view[max(0,c-4):c+5,round(r):round(a)+1]
                if support.any(0).mean()>=.4 or (a-r<=12 and abs(y-c)<=1):
                    row[2]=a
                    other[0]=c
                    break
    segs=[]
    openings=[]
    for i,rows in enumerate(tracks):
        for c,l,r,parts in rows:
            if r-l<5:
                continue
            segs.append([c,l,c,r] if i else [l,c,r,c])
            for _,a,b,k in parts:
                if k!='solid' and not any(t==k and axis==i and abs(u-c)<=3 and
                                         abs((a+b)-(v+w))<8 for t,axis,u,v,w in openings):
                    openings.append((k,i,c,a,b))
    return segs,openings


def vector_plan(gray, scale):
    ink = binary_drawing(gray)
    if ink is None:
        return None
    segments, marks = extract(ink)
    doors = sum(k == 'door' for k,*_ in marks)
    if not (5 <= len(segments) <= 160 and doors and len(marks)-doors >= 2):
        return None
    # Only switch routes when the bars actually explain the printed structure.
    solid = cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
    covered = np.zeros_like(ink)
    for x,y,u,v in segments:
        cv2.line(covered,(round(x),round(y)),(round(u),round(v)),1,8)
    if (solid & covered).sum() < .88*solid.sum():
        return None
    # A long residual can be a slanted wall even on an otherwise perfectly
    # orthogonal sheet. Keep the learned graph and its openings on such plans.
    residual = solid & (1-covered)
    if any(max(w,h)>18 for x,y,w,h,_ in cv2.connectedComponentsWithStats(residual)[2][1:]):
        return None
    ratio = max(gray.shape)/max(ink.shape)
    openings = []
    for kind,vertical,c,a,b in marks:
        x,y = (c,(a+b)/2) if vertical else ((a+b)/2,c)
        def box(f):
            h,w = ((b-a)/2,2) if vertical else (2,(b-a)/2)
            return dict(x1=max(0,round((x-w)*f)),y1=max(0,round((y-h)*f)),
                        x2=round(min(ink.shape[1]-1,x+w)*f),y2=round(min(ink.shape[0]-1,y+h)*f))
        openings.append(dict(type=kind,icon_class=2 if kind=='door' else 1,
                             centroid_orig_px=dict(x=round(x*ratio),y=round(y*ratio)),
                             centroid_proc_px=dict(x=x*ratio*scale,y=y*ratio*scale),
                             bbox_orig_px=box(ratio),bbox_proc_px=box(ratio*scale),
                             area_proc_px=round((b-a)*4*(ratio*scale)**2),
                             evidence="printed_jamb_or_arc" if kind=="door" else "paired_rails",
                             group_size=1,ambiguous=False))
    return [[v*ratio*scale for v in s] for s in segments],openings


def bare_linework(gray,scale,vector):
    """Skip neural passes only when walls and their swings explain the page."""
    if not vector or max(gray.shape)>768 or (gray<240).sum()>(gray<130).sum()*1.02:
        return False
    mask = np.zeros_like(gray)
    for x,y,u,v in vector[0]:
        cv2.line(mask,(round(x/scale),round(y/scale)),(round(u/scale),round(v/scale)),1,9)
    for opening in vector[1]:
        if opening["type"]!="door":
            continue
        box = opening["bbox_orig_px"]
        x,y,u,v = [round(box[k]) for k in ("x1","y1","x2","y2")]
        # Cover only the two possible arcs and their hinge radii. Leave the
        # swing interior visible so a nearby label still triggers OCR.
        radius = max(u-x,v-y)
        if u-x>v-y:
            for px in (x,u):
                py = (y+v)//2
                cv2.circle(mask,(px,py),radius,1,5)
                cv2.line(mask,(px,py-radius),(px,py+radius),1,4)
        else:
            for py in (y,v):
                px = (x+u)//2
                cv2.circle(mask,(px,py),radius,1,5)
                cv2.line(mask,(px-radius,py),(px+radius,py),1,4)
    residual = (mask==0)&(gray<130)
    return residual.sum()<=max(8,gray.size*.0004)
