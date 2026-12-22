"""Local junction repair in the structural model's processing frame."""
from collections import Counter

import cv2
import numpy as np


def clean_junctions(segments, rooms, icons, gray):
    """Weld offset corners and suppress a detached secondary glazing rail."""
    pairs=[(tuple(s[:2]),tuple(s[2:4])) for s in segments]
    counts=Counter(p for pair in pairs for p in pair)
    core=((rooms==2)|(icons==1)|(icons==2)).astype(np.uint8)
    near=cv2.dilate(core,np.ones((5,5),np.uint8))
    # At a window, the printed end ticks sometimes extend through both
    # sides of a load-bearing line. Remove the pair together. A one-sided
    # stub can be a real return, especially next to a recessed opening.
    caps=set()
    for center,n in counts.items():
        if n!=4:
            continue
        neighbors=[b if a==center else a for a,b in pairs if center in (a,b)]
        leaves=[p for p in neighbors if counts[p]==1 and np.linalg.norm(np.subtract(p,center))<=17]
        if len(leaves)!=2:
            continue
        a,b=np.subtract(leaves,center)
        axis=int(abs(a[1])>abs(a[0]))
        across=1-axis
        through=np.subtract([p for p in neighbors if p not in leaves],center)
        if (max(abs(a[across]),abs(b[across]))>2 or a[axis]*b[axis]>=0
                or through[0,across]*through[1,across]>=0
                or any(abs(v[across])<max(14,4*abs(v[axis])) for v in through)):
            continue
        x,y=np.rint(center).astype(int)
        if 0<=y<len(icons) and 0<=x<icons.shape[1] and icons[y,x]==1:
            caps.update(leaves)
    def inside(x,y):
        # Fitted line intersections and the far edge of a glazing strip
        # can fall one pixel beyond a tightly cropped scan.
        return x.min()>=0 and y.min()>=0 and x.max()<gray.shape[1] and y.max()<len(gray)

    result=[]
    changed=False
    for seg,(p,q) in zip(segments,pairs):
        if counts[p]>counts[q]:
            p,q=q,p
        length=np.hypot(p[0]-q[0],p[1]-q[1])
        if counts[p]!=1 or length<1:
            result.append(seg)
            continue
        axis=int(abs(p[1]-q[1])>abs(p[0]-q[0]))
        cross=1-axis
        if p in caps:
            changed=True
            continue
        # A thin detached edge surrounded on both sides by the same room,
        # with no opening or sustained wall band, is often a sofa back.
        if counts[q]==1 and 22<=length<=80:
            strip=np.linspace(p,q,25)[:,None]+np.arange(-5,6)[:,None]*np.eye(2)[cross]
            x,y=np.rint(strip).astype(int).transpose(2,0,1)
            if inside(x,y):
                band=rooms[y,x]
                if (not np.isin(icons[y,x],(1,2)).any() and (band==2).mean()<.16
                        and (band[:,0]==band[:,-1]).mean()>.8 and (band[:,[0,-1]]>=3).all()
                        and (band[:,5]==2).mean()<.8):
                    changed=True
                    continue
        # Border rules and detached survey lines have neither an adjacent
        # interior nor a supported opening. Never trim an occupied return.
        if length>=22:
            line=np.linspace(p,q,24)[2:-2]
            x,y=np.rint(line).astype(int).T
            if inside(x,y):
                offsets=np.arange(-9,10)
                strip=np.rint(line[:,None]+offsets[:,None]*np.eye(2)[cross]).astype(int)
                u,v=np.clip(strip,0,np.array(gray.shape[::-1])-1).transpose(2,0,1)
                outside=(rooms[v,u]>2).mean()<.015
                border=np.max(np.minimum(line[:,cross],gray.shape[axis]-1-line[:,cross]))<=2
                if outside and not np.isin(icons[v,u],(1,2)).any() and (
                        (counts[q]==1 and (border or (gray[y,x]<195).mean()<.1)) or
                        ((rooms[y,x]==2).mean()<.35 and (gray[y,x]<195).mean()<.6)):
                    changed=True
                    continue
        # Thick wall end caps can skeletonize into two tiny transverse arms.
        if length<=10 and counts[q]>=3 and any(
                q in edge and abs(edge[1][cross]-edge[0][cross])>=12 for edge in pairs):
            x,y=np.rint(np.linspace(p,q,10)).astype(int).T
            if inside(x,y) and (near[y,x]>0).all() and (gray[y,x]<204).mean()>=.5:
                changed=True
                continue
        duplicate=False
        targets=[]
        for a,b in pairs:
            if p in (a,b) or q in (a,b):
                continue
            if (counts[q]==1 and abs(p[cross]-q[cross])<=3 and length>=12
                    and abs(a[cross]-b[cross])<=3 and abs(a[cross]-p[cross])<=11
                    and (counts[a]>1 or counts[b]>1 or abs(a[axis]-b[axis])>length+1)
                    and min(a[axis],b[axis])<=min(p[axis],q[axis])
                    and max(a[axis],b[axis])>=max(p[axis],q[axis])):
                x,y=np.rint(np.linspace(p,q,16)[:,None]+np.linspace(0,a[cross]-p[cross],7)[:,None]
                            *np.eye(2)[cross]).astype(int).transpose(2,0,1)
                if inside(x,y) and (near[y,x]>0).mean()>.90 and (icons[y,x]==1).mean()>.20:
                    duplicate=True
                    break
            for end,other in ((a,b),(b,a)):
                delta=np.subtract(end,p)
                if np.hypot(*delta)>4.8 or abs(end[axis]-q[axis])<.8*length:
                    continue
                # For two free tips, move only one. At an L move along the
                # current edge. Collinear ends use a stable tie-break.
                if counts[end]==1 and abs(end[cross]-other[cross])<1 and p<end:
                    continue
                x,y=np.rint(np.linspace(p,end,6)).astype(int).T
                if inside(x,y) and near[y,x].all() and (abs(delta[cross])<1 or (counts[end]>1 and length>30)):
                    targets.append((np.hypot(*delta),end))
        if duplicate:
            changed=True
            continue
        if targets:
            end=min(targets)[1]
            result.append((*end,*q))
            changed=True
            continue
        result.append(seg)
    return result,changed


def junction_repairs(segments, rooms, icons, gray):
    """Continue a dangling partition only to the first intersecting wall.

    Short gaps require a continuous strip of structural or opening evidence.
    Longer clearances require both an inked jamb and a printed opposite return.
    Emit an opening together with its host so an open passage remains traversable.
    """
    edges=[(tuple(s[:2]),tuple(s[2:4])) for s in segments]
    degree=Counter(p for edge in edges for p in edge)
    free=[(p,q) for a,b in edges for p,q in ((a,b),(b,a)) if degree[p]==1]
    if not free:
        return [],[]
    structure=((rooms==2)|(icons==1)|(icons==2)).astype(np.uint8)
    close=cv2.dilate(structure,np.ones((3,3),np.uint8))
    ink=cv2.erode(gray,np.ones((3,3),np.uint8))
    repairs=[]
    portals=[]
    for p,q in free:
        axis=int(abs(p[1]-q[1])>abs(p[0]-q[0]))
        cross=1-axis
        span=abs(q[axis]-p[axis])
        if span<9 or abs(q[cross]-p[cross])>max(1,.07*span):
            continue
        sign=1 if p[axis]>q[axis] else -1
        targets=[]
        for a,b in edges:
            if p in (a,b) or abs(a[cross]-b[cross])<9 or abs(a[axis]-b[axis])>3:
                continue
            t=(p[cross]-a[cross])/(b[cross]-a[cross])
            if not 0<=t<=1:
                continue
            end=tuple(a[i]+t*(b[i]-a[i]) for i in range(2))
            gap=(end[axis]-p[axis])*sign
            if 1.6<gap<=96:
                targets.append((gap,end))
        if not targets:
            continue
        gap,end=min(targets)
        points=np.linspace(p,end,round(gap)+1)
        x,y=np.rint(points).astype(int).T
        if min(x.min(),y.min())<0 or max(x)>=gray.shape[1] or max(y)>=len(gray):
            continue
        if gap<=32:
            # A faint continuous printed line can survive where the room
            # mask did not. Reject unmarked whitespace between alcoves.
            proof=(ink[y,x]<195)&(close[y,x]>0)
            if proof.mean()>=.68 and (ink[y,x]<218).mean()>=.92:
                repairs.append([*p,*end])
            continue
        if span<38 or degree[q]<3 or gap>span or abs(p[cross]-q[cross])>2:
            continue
        # A wide cased passage needs solid ink on both sides, a wall
        # response on the far return and rooms on both sides of the void.
        step=np.eye(2,dtype=int)[axis]*sign
        normal=np.eye(2,dtype=int)[cross]
        samples=np.rint(points[:,None]+np.arange(-2,3)[:,None]*normal).astype(int)
        if (samples.min()<0 or (samples>=gray.shape[::-1]).any()
                or p[cross]<9 or p[cross]+9>=gray.shape[axis]):
            continue
        strip=gray[samples[:,:,1],samples[:,:,0]]
        blank=np.flatnonzero(strip.min(1)>235)
        if not len(blank):
            continue
        run=max(np.split(blank,np.flatnonzero(np.diff(blank)>1)+1),key=len)
        start,stop=run[0],run[-1]
        if not (18<=len(run)<=62 and start<=4 and 14<=gap-stop<=40):
            continue
        jamb=np.rint(p-np.arange(2,12)[:,None]*step).astype(int)
        if jamb.min()<0 or (jamb>=gray.shape[::-1]).any():
            continue
        far=slice(stop+2,-3)
        if ((gray[jamb[:,1],jamb[:,0]]<180).mean()<.85 or
                (strip[far]<180).sum(1).min()<2 or close[y[far],x[far]].mean()<.55):
            continue
        sides=points[run,None]+np.array([-7,7])[:,None]*normal
        u,v=np.rint(sides).astype(int).transpose(2,0,1)
        if (rooms[v,u]>=3).mean()<.93 or np.isin(icons[y[run],x[run]],(1,2)).any():
            continue
        # Do not join two free tips across a perpendicular intervening stroke.
        if any(np.linalg.norm(np.subtract(p,r))<3 for r,s in free if p!=r):
            continue
        repairs.append([*p,*end])
        portals.append((points[start],points[stop],normal))
    return repairs,portals


def add_passages(items,portals,scale):
    for a,b,normal in portals:
        center=(a+b)/2
        length=np.linalg.norm(a-b)
        if any(np.linalg.norm(center-[o["centroid_proc_px"][k] for k in ("x","y")])<length*.52
               for o in items):
            continue
        item=dict(type="door",icon_class=2,evidence="opposed_jamb_passage",
                  area_proc_px=round(4*length),group_size=1,ambiguous=False)
        low=np.minimum(a,b)-2*normal
        high=np.maximum(a,b)+2*normal
        for suffix,factor in (("proc_px",1.),("orig_px",1/scale)):
            item["centroid_"+suffix]=dict(zip(("x","y"),np.round(center*factor,2).tolist()))
            item["bbox_"+suffix]=dict(zip(("x1","y1","x2","y2"),np.round(np.r_[low,high]*factor,2).tolist()))
        items.append(item)
    return items
