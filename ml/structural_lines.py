"""Straight host-wall centerlines supported by wall and opening predictions."""
import cv2
import numpy as np


def host_lines(wall_mask, icons, raw, gray=None, scan=False):
    # A supported doorway can be part of a host wall even when ink is absent.
    structure = (wall_mask | (icons == 1) | (icons == 2)).astype(np.uint8)
    axes = []
    for vertical in (False, True):
        mask = np.ascontiguousarray(structure.T if vertical else structure)
        closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((1,7),np.uint8))
        # Keep a long strip of printed wall through local holes in the prediction.
        # Bright furniture and isolated text rarely have wall support along a strip.
        if gray is not None:
            ink = ((gray.T if vertical else gray) < 165).astype(np.uint8)
            printed = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1,19),np.uint8))
            supported = cv2.dilate(mask, np.ones((5,17),np.uint8))
            closed |= printed & supported
        closed = cv2.morphologyEx(closed, cv2.MORPH_CLOSE, np.ones((1,11),np.uint8))
        runs = cv2.morphologyEx(closed, cv2.MORPH_OPEN, np.ones((1,23),np.uint8))
        _, labels, stats, _ = cv2.connectedComponentsWithStats(runs, connectivity=4)
        walls = wall_mask.T if vertical else wall_mask
        for idx,(x,y,w,h,area) in enumerate(stats[1:],1):
            if w < max(14, 3*h) or h > (27 if scan else 15):
                continue
            pixels = labels[y:y+h,x:x+w] == idx
            if (walls[y:y+h,x:x+w]*pixels).sum() < area*.32:
                continue
            center = y + int(np.median(np.where(pixels)[0]).round())
            if scan:
                # A dimension rule crossing a thick wall inherits its support
                # at the crossing. Require a core along the proposed axis.
                core=mask[max(0,center-1):center+2,x:x+w].any(0)
                if core.mean()<.68 or (w<36 and core.mean()<.84):
                    continue
                # Don't trace the jamb of a wide host across its thickness.
                if w<40 and mask[max(0,center-10):center+11,x:x+w].mean()>.46:
                    continue
            axes.append((vertical, center, x, x+w-1))
    # Consolidate adjacent runs along the same wall before graph snapping.
    merged = []
    for vertical, c, lo, hi in sorted(axes):
        for i,(axis,center,a,b) in enumerate(merged):
            if vertical == axis and abs(c-center)<=3 and max(a,lo)<=min(b,hi)+6:
                merged[i] = (axis,round((center*(b-a)+c*(hi-lo))/(b-a+hi-lo)),min(a,lo),max(b,hi))
                break
        else:
            merged.append((vertical,c,lo,hi))
    axes = merged
    result = []
    for x,y,X,Y in raw:
        redundant = False
        for vertical,center,lo,hi in axes:
            a,b,c,d = (y,Y,x,X) if vertical else (x,X,y,Y)
            if (min(a,b)>=lo-4 and max(a,b)<=hi+4 and
                    max(abs(c-center),abs(d-center))<=4):
                redundant=True
                break
        if not redundant:
            result.append([x,y,X,Y])
    for vertical,c,a,b in axes:
        result.append([c,a,c,b] if vertical else [a,c,b,c])
    if gray is not None:
        result.extend(printed_diagonals(gray, wall_mask))
        result.extend(shaded_perimeter(gray, wall_mask))
    return result


def scan_spans(candidates,rooms,icons):
    """Reject ink-only extensions through an uninterrupted room or parallel to its host."""
    near=cv2.dilate(((rooms==2)|(icons==1)|(icons==2)).astype(np.uint8),np.ones((5,5),np.uint8))
    for line in candidates:
        a,b=np.array(line[:2]),np.array(line[2:4])
        x,y=np.rint(np.linspace(a,b,40)[4:-4]).astype(int).T
        if near[y,x].mean()>=.38:
            yield line
            continue
        # A recessed partition can disappear inside a row of fixtures.
        # Accept a short printed continuation only when a long collinear
        # wall leads into the gap and a transverse host anchors the far end.
        length=np.linalg.norm(b-a)
        if length>48 or length<1:
            continue
        for start,end in ((a,b),(b,a)):
            axis=(end-start)/length
            trail=np.rint(start-np.arange(3,43)[:,None]*axis).astype(int)
            if trail.min()<0 or (trail>=near.shape[::-1]).any():
                continue
            x,y=np.rint(end).astype(int)
            if near[y,x] and near[trail[:,1],trail[:,0]].mean()>.72:
                yield line
                break


def scan_repairs(segments,rooms,icons,gray):
    """Resolve small gaps at supported T-junctions and across partition openings."""
    from collections import Counter
    edges=[(tuple(s[:2]),tuple(s[2:4])) for s in segments]
    degree=Counter(p for edge in edges for p in edge)
    core=((rooms==2)|(icons==1)|(icons==2)).astype(np.uint8)
    near=cv2.dilate(core,np.ones((9,9),np.uint8))
    light_ink=cv2.erode(gray,np.ones((5,5),np.uint8))
    repairs=[]
    ends=[(p,q) for a,b in edges for p,q in ((a,b),(b,a)) if degree[p]==1]
    for p,q in ends:
        axis=int(abs(p[1]-q[1])>abs(p[0]-q[0]))
        cross=1-axis
        if abs(p[cross]-q[cross])>.23*abs(p[axis]-q[axis]):
            continue
        # Missing perpendicular leg of a small recess. Its two parallel
        # boundaries must share a back and the return must have wall pixels.
        if degree[q]>=3 and 15<=abs(p[axis]-q[axis])<=50:
            for a,b in edges:
                if abs(a[cross]-b[cross])>2 or not 12<=abs(a[cross]-p[cross])<=28:
                    continue
                if not min(a[axis],b[axis])<=p[axis]<=max(a[axis],b[axis]):
                    continue
                if min(np.linalg.norm(np.subtract(q,c)) for c in (a,b))>abs(a[cross]-p[cross])+1:
                    continue
                end=list(p)
                end[cross]=a[cross]
                x,y=np.rint(np.linspace(p,end,25)).astype(int).T
                if core[y,x].mean()>=.32 and light_ink[y,x].mean()<211:
                    repairs.append([*p,*end])
                    break
        choices=[]
        for a,b in edges:
            if p in (a,b) or abs(a[cross]-b[cross])<8 or abs(a[axis]-b[axis])>4:
                continue
            t=(p[cross]-a[cross])/(b[cross]-a[cross])
            if not 0<=t<=1:
                continue
            target=np.array(a)+t*np.subtract(b,a)
            delta=target[axis]-p[axis]
            if 1.5<abs(delta)<=26 and delta*(p[axis]-q[axis])>0:
                choices.append((abs(delta),tuple(target)))
        if not choices:
            continue
        length,end=min(choices)
        x,y=np.rint(np.linspace(p,end,25)).astype(int).T
        if near[y,x].mean()>=.82 or (length<=24 and core[y,x].mean()>=.30 and
                light_ink[y,x].mean()<224 and degree[q]>=3):
            repairs.append([*p,*end])
    # Collinear returns on opposite sides of a gap, each with a transverse
    # wall. Require distinct room classes all along the gap and a printed
    # partition. Never divide an open kitchen solely by its class change.
    for axis in (0,1):
        cross=1-axis
        ends=[(p,q) for a,b in edges for p,q in ((a,b),(b,a))
              if degree[p]>=2 and abs(p[cross]-q[cross])<=2 and abs(p[axis]-q[axis])>18]
        for p,q in ends:
            if p[axis]<q[axis]:
                continue
            for a,b in ends:
                if a[axis]>b[axis] or abs(a[cross]-p[cross])>2 or not 24<a[axis]-p[axis]<92:
                    continue
                if any(abs(c[cross]-p[cross])<3 and abs(e[cross]-p[cross])<3 and
                       p[axis]+2<(c[axis]+e[axis])/2<a[axis]-2 for c,e in edges):
                    continue
                x,y=np.rint(np.linspace(p,a,50)[3:-3]).astype(int).T
                if min(a[cross],p[cross])<9 or max(a[cross],p[cross])+9>=rooms.shape[axis]:
                    continue
                l,r=(rooms[y+side*7*cross,x+side*7*axis] for side in (-1,1))
                if ((l!=r)&(l>=3)&(r>=3)).mean()>.85 and (light_ink[y,x]<225).mean()>.55:
                    repairs.append([*p,*a])
    return repairs


def balcony_returns(segments,rooms,gray):
    """Recover inked side rails separating an outside area from paper.

    A balcony can end on the cropped page edge. Its lateral rail may be
    slanted or too narrow to survive the semantic wall mask.
    """
    if np.count_nonzero(rooms==1)<900:
        return []
    edges=np.asarray([s[:4] for s in segments],float).reshape(-1,2,2)
    if not len(edges):
        return []
    lines=cv2.HoughLinesP((gray<150).astype(np.uint8),1,np.pi/180,26,
                           minLineLength=35,maxLineGap=3)
    if lines is None:
        return []
    rails=[]
    unpaired=[]
    for x,y,u,v in sorted(lines.reshape(-1,4).tolist(),
                          key=lambda s:-np.hypot(s[0]-s[2],s[1]-s[3]))[:150]:
        a,b=np.asarray([[x,y],[u,v]],float)
        length=np.linalg.norm(b-a)
        if not 40<length<150:
            continue
        normal=np.array([y-v,u-x])/length
        sample=np.linspace(a,b,32)[4:-4]
        left,right=(np.rint(sample+normal*t).astype(int) for t in (-8,8))
        if any(z.min()<0 or (z>=rooms.shape[::-1]).any() for z in (left,right)):
            continue
        l,r=(rooms[z[:,1],z[:,0]] for z in (left,right))
        if max(((l==0)&(r==1)).mean(),((l==1)&(r==0)).mean())<.80:
            continue
        # Require an exterior junction and reject another vote along an
        # existing side. A single leader cannot make a new detached wall.
        all_edges=np.concatenate((edges,np.asarray(rails).reshape(-1,2,2)))
        distances=np.linalg.norm(all_edges-[[(a+b)/2]],axis=2)
        nearest=all_edges.reshape(-1,2)
        delta=np.linalg.norm(nearest[:,None]-[a,b],axis=2)
        if delta.min()>22 or distances.min()<12:
            continue
        i,j=np.unravel_index(delta.argmin(),delta.shape)
        start,end=(a,b) if j==0 else (b,a)
        start=nearest[i]
        if abs((start-end)@normal)>6:
            continue
        # Anchor a single-axis rail with a printed continuation at the
        # junction. Unsupported free-standing balcony edges stay open.
        if min(abs(start-end))<7:
            collinear=False
            for p,q in edges:
                if min(np.linalg.norm(p-start),np.linalg.norm(q-start))>2:
                    continue
                if abs((p-q)@normal)<3 and np.linalg.norm(p-q)>7:
                    collinear=True
                    break
            if not collinear or np.count_nonzero(np.linalg.norm(nearest-start,axis=1)<2)!=1:
                if delta.min()<=10:
                    unpaired.append([*start,*end])
                continue
        mids=all_edges.mean(1)-start
        projection=mids@(end-start)/np.sum((end-start)**2)
        if ((abs(mids@normal)<7)&(projection>.2)&(projection<1.1)).any():
            continue
        rails.append([*start,*end])
    # Two parallel returns of equal extent can jointly define an open bay.
    for s in unpaired:
        p,q=np.array(s).reshape(2,2)
        for t in unpaired:
            u,v=np.array(t).reshape(2,2)
            if (np.linalg.norm(u-p)>35 and np.linalg.norm((q-p)-(v-u))<10 and
                    abs((q-p)@(u-p))<.1*np.linalg.norm(q-p)*np.linalg.norm(u-p)):
                if not any(np.linalg.norm(p-r[:2])<12 and np.linalg.norm(q-r[2:])<12 for r in rails):
                    rails.append(s)
                break
    return rails


def single_wall_tracks(segments,rooms,icons,gray=None):
    """Collapse narrow cycles inside one continuous wall band.

    The skeleton normally follows the centre. Printed lines can add a second
    track on the outside face. Keep the continuing track and move connected
    vertices together. Even a very narrow strip of room pixels vetoes a merge.
    """
    from collections import Counter
    edges=[(tuple(s[:2]),tuple(s[2:4])) for s in segments]
    degree=Counter(p for pair in edges for p in pair)
    core=(rooms==2)|(icons==1)|(icons==2)
    moves={}
    directed=edges+[(b,a) for a,b in edges]
    for axis in (0,1):
        cross=1-axis
        strips=core if axis==0 else core.T
        tracks=[]
        for p,q in edges:
            if abs(p[cross]-q[cross])>2 or abs(p[axis]-q[axis])<10:
                continue
            if p[axis]>q[axis]:
                p,q=q,p
            tracks.append((p,q,round((p[cross]+q[cross])/2)))
        for p,q,c in tracks:
            for a,b,d in tracks:
                if not 4<=abs(c-d)<=12 or max(abs(a[axis]-p[axis]),abs(b[axis]-q[axis]))>3:
                    continue
                lo,hi=sorted((c,d))
                band=strips[lo+2:hi-1,round(p[axis])+1:round(q[axis])-1]
                if not band.size or band.mean(1).min()<.76:
                    continue
                if hi-lo>.32*(q[axis]-p[axis]) and band.mean()<.95:
                    continue
                if gray is not None:
                    # Don't delete the only printed face in favour of a
                    # skeleton running through the adjacent empty floor.
                    source=gray if axis==0 else gray.T
                    section=source[:,round(p[axis])+1:round(q[axis])-1]
                    if section[c].mean()<150 and section[d].mean()>180:
                        continue
                # Both returns must connect, or terminate in the same slab.
                def rank(u,v,j):
                    runs=sum(abs(w[cross]-j)<3 and abs(w[axis]-z[axis])>=8
                             for z,w in directed
                             if z in (u,v) and w not in (u,v))
                    support=strips[j,round(u[axis]):round(v[axis])].mean()
                    return runs,degree[u]+degree[v],support,-j
                if rank(p,q,c)>=rank(a,b,d):
                    continue
                for src,dst in ((p,a),(q,b)):
                    if src not in moves:
                        moves[src]=list(dst)
                    else:
                        moves[src][cross]=dst[cross]
    if not moves:
        return segments
    result=[]
    seen=set()
    for s,(p,q) in zip(segments,edges):
        a,b=tuple(moves.get(p,p)),tuple(moves.get(q,q))
        key=tuple(sorted((a,b)))
        if key in seen or np.hypot(a[0]-b[0],a[1]-b[1])<3:
            continue
        seen.add(key)
        result.append([*a,*b,*s[4:]])
    return result


def remove_scan_frame(segments,gray):
    """Black wedges at the edge of a rotated scan can become four long walls."""
    dark=[(side<30).mean()>.82 for side in (gray[:,0],gray[:,-1],gray[0],gray[-1])]
    if sum(dark)<3:
        return segments
    h,w=gray.shape
    def on_frame(edge):
        x,y,u,v=edge[:4]
        margins=(max(x,u)/w,1-min(x,u)/w,max(y,v)/h,1-min(y,v)/h)
        return any(flag and margin<.045 for flag,margin in zip(dark,margins))
    from collections import Counter
    degree=Counter(tuple(p) for s in segments for p in (s[:2],s[2:4]))
    def wedge(s):
        for p in (s[:2],s[2:4]):
            if degree[tuple(p)]>1:
                continue
            x,y=map(round,p)
            if (min(x,w-1-x,y,h-1-y)<.04*min(w,h) and
                    (gray[max(0,y-3):y+4,max(0,x-3):x+4]<30).mean()>.65):
                return True
        return False
    return [s for s in segments if not on_frame(s) and not wedge(s)]


def shaded_perimeter(gray, wall_mask):
    """Trace ink-backed exterior edges of a shaded footprint on white paper."""
    foreground = (gray < 240).astype(np.uint8)
    contours, _ = cv2.findContours(foreground, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return []
    outline = max(contours, key=cv2.contourArea)
    x, y, width, height = cv2.boundingRect(outline)
    rows, cols = gray.shape
    if (x < 3 or y < 3 or x + width > cols - 3 or y + height > rows - 3
            or cv2.contourArea(outline) < 0.15 * gray.size):
        return []

    footprint = np.zeros_like(foreground)
    cv2.drawContours(footprint, [outline], -1, 1, cv2.FILLED)
    kernel = np.ones((9, 9), np.uint8)
    inside = cv2.erode(footprint, kernel).astype(bool)
    if not inside.any() or foreground[inside].mean() < 0.80:
        return []

    rim = footprint - cv2.erode(footprint, np.ones((3, 3), np.uint8))
    anchors = cv2.dilate(wall_mask, kernel)
    if anchors[rim.astype(bool)].mean() < 0.30:
        return []

    # Approximate the boundary at inference resolution. Require ink along
    # each candidate so a shaded patio or a page border alone adds no walls.
    corners = cv2.approxPolyDP(outline, 1.8, True).reshape(-1, 2)
    dark_ink = cv2.erode(gray, np.ones((5, 5), np.uint8))
    winding = np.sign(cv2.contourArea(outline, oriented=True))
    lines = []
    for a, b in zip(corners, np.roll(corners, -1, axis=0)):
        length = np.linalg.norm(b - a)
        if length < 8:
            continue
        samples = np.linspace(a, b, round(length) + 1)[2:-2]
        # Exclude corner ink belonging to a wall on either side.
        xs, ys = np.rint(samples).astype(int).T
        dx, dy = (b - a) / length
        inward = winding * np.array([-dy, dx])
        ix, iy = np.rint(samples + 5 * inward).astype(int).T
        floor = gray[iy.clip(0, rows - 1), ix.clip(0, cols - 1)].astype(int)
        stroke = dark_ink[ys, xs]
        ink = (stroke < 135) & (floor - stroke > 32)
        if ink.mean() >= 0.18 and ink[len(ink)//4:3*len(ink)//4].any():
            lines.append([*a.tolist(), *b.tolist()])
    return lines


def printed_diagonals(gray, wall_mask):
    """Recover printed bevels whose ends are both anchored in predicted walls."""
    ink = (gray < 128).astype(np.uint8)
    anchors = cv2.dilate(wall_mask, np.ones((11, 11), np.uint8))
    lines = []
    for direction in (-1, 1):
        kernel = np.eye(11, dtype=np.uint8)
        if direction < 0:
            kernel = np.fliplr(kernel).copy()
        strips = cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel)
        count, labels, stats, _ = cv2.connectedComponentsWithStats(strips)
        for label in range(1, count):
            x, y, w, h, area = stats[label]
            if min(w,h) < 23 or abs(w-h) > 0.25*max(w,h):
                continue
            ys, xs = np.where(labels[y:y+h,x:x+w] == label)
            intercept = np.median(y + ys - direction * (x + xs))
            if np.percentile(abs(y + ys - direction*(x+xs)-intercept), 90) > 4:
                continue
            left, right = int(x+1), int(x+w-2)
            y0, y1 = int(round(direction*left+intercept)), int(round(direction*right+intercept))
            if 0 <= min(y0,y1) and max(y0,y1) < gray.shape[0] and anchors[y0,left] and anchors[y1,right]:
                lines.append([left,y0,right,y1])
    return lines


def supported_bridges(segments, wall_mask, icons, gray):
    """Connect a free end to the nearest continuation only across supported pixels."""
    from collections import Counter
    edges = [(tuple(s[:2]), tuple(s[2:4])) for s in segments]
    degrees = Counter(point for edge in edges for point in edge)
    semantic = wall_mask | (icons == 1) | (icons == 2)
    evidence = semantic.copy()
    if gray is not None:
        evidence |= (gray < 145)
    support = cv2.dilate(evidence.astype(np.uint8), np.ones((3, 3), np.uint8))
    near_wall = cv2.dilate(semantic.astype(np.uint8), np.ones((5,5),np.uint8))
    bridges = set()
    # Intersect the outgoing ray with the host instead of snapping obliquely
    # onto the nearest point of a sloping wall.
    for a, b in edges:
        for end, other in [(a, b), (b, a)]:
            if degrees[end] != 1:
                continue
            origin = np.array(end, dtype=float)
            direction = origin - other
            direction /= np.linalg.norm(direction)
            targets = []
            for c, d in edges:
                if end in (c,d):
                    continue
                span = np.subtract(d,c)
                t = np.clip(np.dot(origin-c,span) / np.dot(span,span), 0, 1)
                target = c + t*span
                cross = direction[0]*span[1]-direction[1]*span[0]
                if abs(cross)>1e-6:
                    offset = np.subtract(c,origin)
                    along = (offset[0]*span[1]-offset[1]*span[0])/cross
                    host_t = (offset[0]*direction[1]-offset[1]*direction[0])/cross
                    if 1.5<=along<=64 and 0<=host_t<=1:
                        target = origin+along*direction
                delta = target-origin
                length = np.linalg.norm(delta)
                if 1.5 <= length <= 64 and np.dot(delta,direction) >= .89*length:
                    targets.append((length,tuple(target)))
            if not targets:
                continue
            length,target = min(targets)
            samples = np.rint(np.linspace(origin,target,int(length)+1)).astype(int)
            ys,xs = samples[:,1],samples[:,0]
            if length>20:
                # A double door can exceed the original 20 px search radius.
                # Do not extend through open floor, lettering or a thin leader.
                if (np.dot(np.subtract(target,origin),direction)<.992*length
                        or near_wall[ys,xs].mean()<.76 or support[ys,xs].mean()<.86):
                    continue
            if support[ys,xs].mean() >= .72:
                bridges.add(tuple(sorted((end,target))))
    # Two orthogonal tips can both stop short of the same printed corner.
    # Extend to their shared intersection, never join them with a diagonal.
    used = {p for pair in bridges for p in pair}
    tips = [(p,q) for a,b in edges for p,q in ((a,b),(b,a)) if degrees[p]==1 and p not in used]
    corners = []
    for p,q in tips:
        if abs(p[1]-q[1])>.1*abs(p[0]-q[0]):
            continue
        for r,s in tips:
            if abs(r[0]-s[0])>.1*abs(r[1]-s[1]):
                continue
            dx,dy = r[0]-p[0],p[1]-r[1]
            if dx*(p[0]-q[0])<=0 or dy*(r[1]-s[1])<=0 or max(abs(dx),abs(dy))>24:
                continue
            corner = (r[0],p[1])
            if all(support[ys,xs].mean()>=.80 and near_wall[ys,xs].mean()>=.60
                   for xs,ys in (np.rint(np.linspace(a,corner,round(length)+1)).astype(int).T
                                 for a,length in ((p,abs(dx)),(r,abs(dy))))):
                corners.append((abs(dx)+abs(dy),p,r,corner))
    for _,p,r,corner in sorted(corners):
        if p not in used and r not in used:
            bridges.update(((p,corner),(r,corner)))
            used.update((p,r))
    return [[*a,*b] for a,b in sorted(bridges)]


def supported_tips(segments, gray, icons, walls=None):
    """Remove short terminal spurs when neither wall ink nor an opening supports the tip."""
    from collections import Counter
    degree = Counter(tuple(pt) for s in segments for pt in (s[:2],s[2:4]))
    kept=[]
    for segment in segments:
        a,b=np.array(segment[:2]),np.array(segment[2:4])
        if degree[tuple(a)] != 1:
            a,b=b,a
        length=np.linalg.norm(b-a)
        if walls is not None and degree[tuple(a)]==1:
            xs,ys=np.rint(np.linspace(a,b,24)[:17]).astype(int).T
            semantic=(walls[ys,xs]!=0)|(icons[ys,xs]==1)|(icons[ys,xs]==2)
            # Cabinet sides and leaders often join a wall, but lack a wall core
            # away from the junction. Preserve even short supported partitions.
            if length<30 and semantic.mean()<.8 and not np.isin(icons[ys,xs],[1,2]).any():
                continue
            h,w=gray.shape
            margin=min(xs.max(),ys.max(),w-1-xs.min(),h-1-ys.min())
            if margin<=6 and (semantic.mean()<.55 or (gray[ys,xs]<35).mean()>.7):
                continue
            if degree[tuple(b)]==1 and semantic.mean()<.3:
                continue
        if degree[tuple(a)]==1 and length<28 and length>2:
            # Sample the free end; a shared junction can contain perpendicular wall ink.
            pts=np.rint(np.linspace(a,a+.72*(b-a),max(3,round(length)))).astype(int)
            xs,ys=pts.T
            if np.mean((gray[ys,xs]<158)|(icons[ys,xs]==1)|(icons[ys,xs]==2)) < .23:
                continue
        kept.append(segment)
    return kept


def printed_partitions(gray, walls, segments):
    """Recover solid printed partitions that join two transverse host walls."""
    result = []
    for vertical in (False,True):
        view = gray.T if vertical else gray
        evidence = walls.T if vertical else walls
        edges = [((s[1],s[0]),(s[3],s[2])) if vertical else (s[:2],s[2:4]) for s in segments]
        solid = cv2.morphologyEx((view<123).astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,29),np.uint8))
        for c in cv2.findContours(solid,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h = cv2.boundingRect(c)
            if not 2<=h<=8 or w<max(32,6*h):
                continue
            row = y+(h-1)/2
            strip = evidence[max(0,y-2):y+h+2,x:x+w].any(0)
            if not .12<=strip.mean()<.78:
                continue
            anchors = []
            for a,b in edges:
                dx,dy=b[0]-a[0],b[1]-a[1]
                if abs(dy)<max(10,2*abs(dx)) or (row-a[1])*(row-b[1])>0:
                    continue
                anchors.append(a[0]+dx*(row-a[1])/dy)
            if not anchors:
                continue
            left,right = (min(anchors,key=lambda t:abs(t-end)) for end in (x,x+w-1))
            if abs(left-x)>4 or abs(right-(x+w-1))>4:
                continue
            if any(abs(a[1]-row)<=4 and abs(b[1]-row)<=4 and
                   min(max(a[0],b[0]),right)-max(min(a[0],b[0]),left)>.24*w for a,b in edges):
                continue
            result.append([row,left,row,right] if vertical else [left,row,right,row])
    return result
