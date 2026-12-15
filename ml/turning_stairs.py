"""Group repeated tread strips around a visible landing. All turns require review."""
import cv2
import numpy as np


def strips(view):
    contrast = cv2.subtract(cv2.blur(view,(1,11)),view)
    ink = (contrast > 8).astype(np.uint8)
    ink = cv2.morphologyEx(ink,cv2.MORPH_CLOSE,np.ones((1,5),np.uint8))
    ink = cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((1,14),np.uint8))
    contours,_ = cv2.findContours(ink,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    bars = sorted((y+h/2,x,x+w) for x,y,w,h in map(cv2.boundingRect,contours)
                  if 14 <= w <= 120 and h <= 5)
    groups = []
    for i,(y,l,r) in enumerate(bars):
        w = r-l
        aligned = [(Y,L,R) for Y,L,R in bars[i+1:] if 0 < Y-y <= 125
                   and max(abs(L-l),abs(R-r)) <= .18*w]
        for j,(Y,L,R) in enumerate(aligned):
            pitch = Y-y
            if not 4 <= pitch <= min(18,.48*w):
                continue
            rows = [(y,l,r),(Y,L,R)]
            for row in aligned[j+1:]:
                diff = row[0]-rows[-1][0]
                if diff > 1.32*pitch: break
                if diff >= .72*pitch: rows.append(row)
            run = rows[-1][0]-y+pitch
            if len(rows)>=4 and .65*w <= run <= 4*w:
                left,right = np.median(np.asarray(rows)[:,1:],axis=0)
                groups.append((len(rows), (left+right)/2,(rows[-1][0]+y)/2,right-left,run,pitch))
    kept = []
    for bar in sorted(groups,reverse=True):
        if all(abs(bar[1]-b[1])>.3*b[3] or abs(bar[2]-b[2])>.55*b[4] for b in kept):
            kept.append(bar)
    return kept


def cap_score(view, a, b):
    coords = np.rint(np.linspace(a,b,max(12,int(np.linalg.norm(b-a))))).astype(int)
    if (coords.min(0)<0).any() or (coords.max(0)>=view.shape[::-1]).any():
        return 0
    return np.mean(view[coords[:,1],coords[:,0]] < 205)


def dashed_part(view, part):
    """Look for a return flight drawn with dashed overhead tread lines."""
    a,w,r,n,pitch,horizontal = part
    img = view.T.copy() if horizontal else view
    x,y = a[::-1] if horizontal else a
    ink = cv2.subtract(cv2.blur(img,(1,9)),img)
    best = None
    for sign in (-1,1):
        for distance in np.arange(1.05*w,2.1*w,max(2,w*.10)):
            center = x+sign*distance
            l,h = round(center-w*.44),round(center+w*.44)
            if l<0 or h>=img.shape[1]: continue
            # Compare contrast in the expected tread rows against intervening rows.
            first = y-r/2+pitch/2
            sequence = []
            for i in range(-2,n+3):
                row = round(first+i*pitch)
                if row < 2 or row+pitch/2+2 >= img.shape[0]: continue
                stripe = ink[row-1:row+2,l:h].max(0)
                gap = ink[round(row+pitch/2),l:h]
                dark = stripe>8
                pieces = np.count_nonzero(dark[1:] & ~dark[:-1])
                if .24 <= dark.mean() and pieces>=2 and (gap>8).mean()<.25:
                    sequence.append((i,row,dark.mean()))
            for group in np.split(np.arange(len(sequence)),np.where(np.diff([s[0] for s in sequence])>1)[0]+1):
                if len(group)<4: continue
                rows=[sequence[k] for k in group]
                cy=(rows[0][1]+rows[-1][1])/2
                rating = sum(row[2] for row in rows)
                location = np.array([cy,center] if horizontal else [center,cy])
                if best is None or rating>best[0]:
                    best = (rating,(location,w,len(rows)*pitch,len(rows),pitch,horizontal))
    return best[1] if best else None


def detect_turns(gray, longest=640):
    scale = longest/max(gray.shape)
    view = cv2.resize(gray,tuple(max(1,round(n*scale)) for n in gray.shape[::-1]))
    parts = []
    for turned in (False,True):
        for n,x,y,w,run,pitch in strips(view.T.copy() if turned else view):
            center = np.array([y,x] if turned else [x,y])
            parts.append((center,w,run,n,pitch,turned))
    solid_count=len(parts)
    for original in parts.copy():
        partner = dashed_part(view,original)
        if partner is not None and all(np.linalg.norm(partner[0]-part[0])>.45*partner[1]
                                       for part in parts):
            parts.append(partner)
    proposals = []
    for i,(a,w,r,n,pitch,horizontal) in enumerate(parts):
        for j,(b,v,s,m,spacing,other) in enumerate(parts):
            if i == j or (horizontal == other and j < i):
                continue
            if min(w,v)/max(w,v)<.72 or min(r,s)/max(r,s)<.57 or min(pitch,spacing)/max(pitch,spacing)<.65:
                continue
            width,run = (w+v)/2,(r+s)/2
            for sign in (-1,1):
                forward = np.array([sign,0] if horizontal else [0,sign])
                right = np.array([forward[1],-forward[0]])
                side, along = (b-a)@right,(b-a)@forward
                direction = 'right' if side>0 else 'left'
                if horizontal == other:
                    if not .91*width<=abs(side)<=2.1*width or abs(along)>.36*run:
                        continue
                    origin = (a+b)/2
                    landing = origin+forward*run/2
                    half_span = (width+abs(side))*.43
                    kind = 'u_shape'
                else:
                    if abs(abs(side)-(w+s)/2)>.30*width or abs(along-(r+v)/2)>.32*width:
                        continue
                    origin = a
                    landing = a+forward*r/2
                    half_span = .43*width
                    kind = 'l_shape'
                # Require a printed line across the far side of the landing.
                caps = []
                for depth in np.arange(.55*width,1.42*width,1):
                    mid = landing+forward*depth
                    caps.append((cap_score(view,mid-right*half_span,mid+right*half_span),depth))
                score,depth = max(caps, key=lambda c:(c[0],-abs(c[1]-width)))
                if score<.82: continue
                rot = int(round(np.degrees(np.arctan2(-forward[0],forward[1]))))%360
                # Source preview covers both flights and the landing.
                corners = [landing+forward*depth+right*t for t in (-half_span,half_span)]
                for pt,fw,fr,_,_,horiz in (parts[i],parts[j]):
                    half = np.array([fr,fw] if horiz else [fw,fr])/2
                    corners.extend((pt-half,pt+half))
                lo,hi = np.min(corners,0)/scale,np.max(corners,0)/scale
                item = dict(type=kind,cx=origin[0]/scale,cy=origin[1]/scale,width=width/scale,
                            run=(r+s)/scale,rotation=rot,landingLength=depth/scale,
                            turnDirection=direction,stepCount=n+m+1,needs_review=True,
                            sourceBox=dict(x=lo[0],y=lo[1],width=hi[0]-lo[0],height=hi[1]-lo[1]))
                if kind == 'u_shape':
                    item['flightGap'] = max(0,abs(side)-width)/scale
                    if i<solid_count<=j and score>=.9:
                        # The solid run approaches the landing. The paired
                        # dashed overhead flight returns on the opposite side.
                        item["direction_evidence"]="dashed_return"
                proposals.append((score+.008*(n+m),i,j,item))
    accepted,used = [],set()
    for _,i,j,item in sorted(proposals,key=lambda p:p[0],reverse=True):
        if i not in used and j not in used:
            accepted.append(item)
            used.update((i,j))
    if not accepted and longest==640 and parts and max(gray.shape)>=850:
        # Recover small landing returns lost at the usual 640 px working size.
        # The same tread pitch, shared landing and review requirements apply.
        return detect_turns(gray,896)
    return accepted
