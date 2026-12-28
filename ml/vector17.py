"""Fit a planar graph to centerline energy, axial directions and node likelihoods."""
import math
from collections import Counter
import cv2
import numpy as np
from fields17 import sigmoid
from v17_contract import WINDOWS,DOORS
from wallgraph import build_wall_graph


def runs(mask):
    ids=np.flatnonzero(mask)
    return np.split(ids,np.flatnonzero(np.diff(ids)>1)+1) if len(ids) else []


def ridge_lines(g):
    """Trace the field in 12 overlapping tangent frames, fitting subpixel ridges.

    No thresholded ink, skeletonization or Hough voting. A curved path is
    represented by successive short chords when its tangent changes bins.
    """
    energy=sigmoid(g[0])
    h,w=energy.shape
    confidence=sigmoid(g[4:8])
    nodes=confidence.max(0)
    yy,xx=np.where((nodes>.35)&(nodes==cv2.dilate(nodes,np.ones((5,5),np.uint8))))
    top=np.argsort(-nodes[yy,xx])[:160]
    points=np.c_[xx[top],yy[top]]
    power=nodes[yy[top],xx[top]]
    lines=[]
    ys,xs=np.where(energy>.18)
    if not len(xs):return [],points
    xy=np.stack((xs,ys),1)
    angle=np.arctan2(g[2,ys,xs],g[1,ys,xs])*.5
    bins=np.rint(angle*12/math.pi).astype(int)%12
    prob=energy[ys,xs]
    for b in range(12):
        ids=np.flatnonzero(bins==b)
        if len(ids)<12:continue
        # Estimate continuous angle for slanted segments within a frame.
        theta=b*math.pi/12
        delta=(angle[ids]-theta+math.pi/2)%math.pi-math.pi/2
        mean=float(np.median(delta))
        if b%6 or abs(mean)>.046:theta+=mean
        axis=np.array([math.cos(theta),math.sin(theta)])
        normal=np.array([-axis[1],axis[0]])
        along=xy[ids]@axis
        across=xy[ids]@normal
        score=prob[ids]
        base=int(np.floor(across.min()))
        binscore=np.bincount(np.rint(across-base).astype(int),score)
        votes=np.convolve(binscore,[.25,.75,1,.75,.25],"same")
        active=np.ones(len(score),bool)
        for i in np.argsort(-votes):
            if votes[i]<6:break
            select=active & (abs(across-i-base)<2.15)
            if select.sum()<9:continue
            ix=np.where(select)[0]
            start=along[ix].min()
            positions=np.rint(along[ix]-start).astype(int)
            support=np.zeros(positions.max()+1)
            np.maximum.at(support,positions,score[ix])
            gaps=7 if b%6==0 else 3
            cuts=np.flatnonzero(support>.25)
            for cluster in np.split(cuts,np.flatnonzero(np.diff(cuts)>gaps+1)+1):
                if len(cluster)<6:continue
                lo,hi=cluster[0],cluster[-1]
                if support[lo:hi+1].mean()<.31:continue
                seg=ix[(positions>=lo)&(positions<=hi)]
                if len(seg)<1.13*(hi-lo) or len(seg)<11:continue
                # Minimize weighted perpendicular error, with regularization
                # toward the predicted tangent on short strokes.
                weights=score[seg]**3
                cx=np.average(along[seg],weights=weights)
                cy=np.average(across[seg],weights=weights)
                d=along[seg]-cx
                slope=np.dot(weights*d,across[seg]-cy)/(np.dot(weights,d*d)+80)
                if b%6==0 and abs(slope)<.13:slope=0
                tips=[]
                for s,sign in ((lo+start,-1),(hi+start,1)):
                    p=s*axis+(cy+slope*(s-cx))*normal
                    if len(points):
                        diff=points-p
                        axial=diff@axis*sign
                        lateral=np.abs(diff@normal)
                        cost=axial**2+3*lateral**2-5*power
                        cost[(axial<-2.5)|(lateral>2.2)]=1e4
                        k=cost.argmin()
                        if cost[k]<19:p=points[k]
                    tips.extend(p)
                lines.append((float(weights.sum()),tips))
                active[seg]=False
    return [np.array(s) for _,s in sorted(lines,key=lambda v:-v[0])[:150]],points


def optimize(lines,g):
    """Bridge only pairs supported along their whole span by the network."""
    evidence=sigmoid(g[[0,16,17]]).max(0)
    h,w=evidence.shape
    order=sorted(range(len(lines)),key=lambda j:-np.linalg.norm(lines[j][2:]-lines[j][:2]))
    chosen=[]
    for k in order:
        p,q=lines[k].reshape(2,2)
        d=q-p
        length=np.linalg.norm(d)
        if length<3:continue
        u=d/length
        v=np.array([-u[1],u[0]])
        for idx,(a,b) in enumerate(chosen):
            if max(abs((a-p)@v),abs((b-p)@v))>3:continue
            l,r=sorted([(a-p)@u,(b-p)@u])
            if r< -18 or l>length+18:continue
            if r<0 or l>length:
                s,t=(r,0) if r<0 else (length,l)
                x,y=np.rint(p+np.linspace(s,t,13)[:,None]*u).astype(int).T
                power=evidence[y.clip(0,h-1),x.clip(0,w-1)]
                if power.mean()<.17 and t-s>5:continue
            pts=np.stack([a,b,p,q])
            chosen[idx]=(pts[np.argmin(pts@u)],pts[np.argmax(pts@u)])
            break
        else:chosen.append((p,q))
    if not chosen:return []
    return pair_nodes(np.array(chosen),evidence,sigmoid(g[4:8]).max(0))


def pair_nodes(lines,evidence,junctions):
    """Fit incident strokes to shared vertices or interior projections.

    Edges pay for two free endpoints. Intersections earn back that cost
    when both supports reach the same location. Independent very short
    strokes need strong endpoint evidence to survive the graph fit.
    """
    height,width=evidence.shape
    candidates=[]
    for i,(a,b) in enumerate(lines):
        d=b-a
        for j,(c,f) in enumerate(lines[:i]):
            e=f-c
            cross=d[0]*e[1]-d[1]*e[0]
            if abs(cross)<.31*np.linalg.norm(d)*np.linalg.norm(e):continue
            offset=c-a
            t=(offset[0]*e[1]-offset[1]*e[0])/cross
            u=(offset[0]*d[1]-offset[1]*d[0])/cross
            p=a+d*t
            gaps=np.array([max(0,-t,t-1)*np.linalg.norm(d),max(0,-u,u-1)*np.linalg.norm(e)])
            if max(gaps)>13 or not 0<=p[0]<width or not 0<=p[1]<height:continue
            energy=0
            match=[]
            for k,z,v in ((i,t,d),(j,u,e)):
                ix=int(z>=.5)
                dist=abs(z-ix)*np.linalg.norm(v)
                if 0<z<1 and dist>3:continue
                x,y=np.rint(np.linspace(p,lines[k,ix],9)).astype(int).T
                power=evidence[y.clip(0,height-1),x.clip(0,width-1)]
                key=junctions[y.clip(0,height-1),x.clip(0,width-1)].max()
                energy+=dist*(1-power.mean())-1.5*key
                match.append((k,ix))
            if match and energy<8+1.5*len(match):
                candidates.append((energy,match,p))
    occupied=set()
    for _,match,p in sorted(candidates,key=lambda item:item[0]):
        if occupied.intersection(match):continue
        for i,end in match:lines[i,end]=p
        occupied.update(match)
    result=[]
    for i,(a,b) in enumerate(lines):
        d=b-a
        length=np.linalg.norm(d)
        if length<2:continue
        x,y=np.rint(np.linspace(a,b,32)).astype(int).T
        x=x.clip(0,width-1)
        y=y.clip(0,height-1)
        support=evidence[y,x].mean()
        landmark=junctions[y,x].max()
        free=sum((i,end) not in occupied for end in range(2))
        if free==2 and length*support<17 and landmark<.68:continue
        if free==1 and length*support<5 and landmark<.51:continue
        result.append([float(v*4+2) for v in (*a,*b)])
    return result


def align(edges):
    """Constrained span-weighted alignment of connected near-axis chains."""
    pairs=[(tuple(s[:2]),tuple(s[2:4])) for s in edges]
    points=sorted({p for e in pairs for p in e})
    result={p:list(p) for p in points}
    # Measure each vertex's longest incident span so major exterior walls anchor intersections.
    for axis in (0,1):
        weight={p:0.0 for p in points}
        for a,b in pairs:
            span=abs(a[1-axis]-b[1-axis])
            if abs(a[axis]-b[axis])<=min(7,.13*span):
                weight[a]=max(weight[a],span)
                weight[b]=max(weight[b],span)
        groups={p:{p} for p in points}
        # Anchor long near-axis runs first so short interior stubs cannot bend exterior lines.
        ordered=sorted(pairs,key=lambda e:(-max(0,abs(e[0][1-axis]-e[1][1-axis])),abs(e[0][axis]-e[1][axis])))
        for a,b in ordered:
            if groups[a] is groups[b]:continue
            span=abs(a[1-axis]-b[1-axis])
            if abs(a[axis]-b[axis])>min(7,.13*span):continue
            group=groups[a]|groups[b]
            coords=[v[axis] for v in group]
            if max(coords)-min(coords)>8:continue
            wts=[max(1.0,weight[v]) for v in group]
            val=sum(c*w for c,w in zip(coords,wts))/sum(wts)
            for p in group:
                groups[p]=group
                result[p][axis]=val
    return [(*result[a],*result[b]) for a,b in pairs]

def planar_edges(edges,scale,w,h):
    """Split overlapping axis intervals at shared vertices after rounding to plan pixels."""
    pairs=[]
    vertical, horizontal={},{}
    for x,y,u,v in edges:
        a,b=[(min(w-1,max(0,round(px/scale))),min(h-1,max(0,round(py/scale)))) for px,py in ((x,y),(u,v))]
        if a==b:continue
        pairs.append(tuple(sorted((a,b))))
        for x,y in (a,b):
            vertical.setdefault(x,set()).add(y)
            horizontal.setdefault(y,set()).add(x)
    unique={}
    for (x,y),(u,v) in pairs:
        if x==u:points=[(x,t) for t in sorted(vertical[x]) if y<=t<=v]
        elif y==v:points=[(t,y) for t in sorted(horizontal[y]) if x<=t<=u]
        else:points=[(x,y),(u,v)]
        for a,b in zip(points,points[1:]):unique[(*a,*b)]=None
    return unique

def regularize(walls,g,scale):
    """Charge unsupported free branches after intersections split long fitted lines.

    Angular agreement, local end-node and aperture probabilities can retain a
    legitimate short return. Cycles are protected. Score the same directed edge
    once even when two candidate lines explain it.
    """
    def vertices(e):
        return ((e["x1"],e["y1"]),(e["x2"],e["y2"]))
    incident={}
    for i,e in enumerate(walls):
        for v in vertices(e):incident.setdefault(v,set()).add(i)
    deleted=set()
    fields=sigmoid(g[[0,7,16,17]])
    for _ in range(5):
        prune=set()
        for v,ids in incident.items():
            if len(ids)!=1:continue
            i=next(iter(ids))
            e=walls[i]
            other=next(p for p in vertices(e) if p!=v)
            length=e["length_px"]*scale
            if length>150:continue
            x,y=np.rint(np.linspace(v,other,20).T*scale/4-.5).astype(int)
            x,y=x.clip(0,g.shape[2]-1),y.clip(0,g.shape[1]-1)
            cx,cy=x[0],y[0]
            end=fields[1,max(0,cy-2):cy+3,max(0,cx-2):cx+3].max()
            strength=fields[0,y[:16],x[:16]].mean()
            port=fields[2:,y[:16],x[:16]].max()
            if end>.68 or port>.65:continue
            crossing=len(incident[other])>=3
            isolated=len(incident[other])==1
            # A small overshoot past a shared intersection is cheaper to
            # terminate there than to add an unobserved end node.
            penalty=(46 if crossing else 30)+(25 if isolated else 0)
            credit=length*strength+16*end
            if credit<penalty or strength<.52:prune.add(i)
        if not prune:break
        for i in prune:
            for p in vertices(walls[i]):incident[p].remove(i)
        deleted.update(prune)
    return [e for i,e in enumerate(walls) if i not in deleted]

def solve(g,scale,w,h,bands=None):
    if bands is None:
        tracks,points=ridge_lines(g)
        raw=optimize(tracks,g)
        _,edges,stats=build_wall_graph(raw,snap_px=11,min_len_px=6,t_junction_snap_px=12)
    else:
        raw,points=bands[0],[]
        _,edges,stats=build_wall_graph(raw,snap_px=2,min_len_px=2)
    walls=[]
    if bands is None:
        fitted=planar_edges(align(edges),scale,w,h)
    else:
        fitted=[tuple(int(np.clip(round(val/scale),0,(w,h)[j%2]-1)) for j,val in enumerate(e[:4])) for e in edges]
    for x,y,u,v in fitted:
        length=math.hypot(x-u,y-v)
        if not length:continue
        direction="H" if y==v else "V" if x==u else "D"
        wall=dict(x1=x,y1=y,x2=u,y2=v,length_px=round(length,1),orientation=direction)
        if g is not None:
            a,b=np.rint(np.linspace([x,y],[u,v],11).T*scale/4-.5).astype(int)
            a,b=a.clip(0,g.shape[2]-1),b.clip(0,g.shape[1]-1)
            wall.update(thickness_px=round(float(np.clip(np.median(g[3,b,a])*12,2,36))/scale,2),
                        exterior_probability=round(float(sigmoid(g[15,b,a]).mean()),3))
        walls.append(wall)
    if g is not None:walls=regularize(walls,g,scale)
    degree=Counter((e["x"+k],e["y"+k]) for e in walls for k in ("1","2"))
    hist=Counter(degree.values())
    counts=dict(graph_true_dangling=hist[1],graph_vertices=len(degree),graph_edges=len(walls),
                graph_segments=len(walls),graph_degree_hist=dict(hist),merged_segments=len(raw),
                graph_splits_intersections=stats.splits_at_intersections,graph_splits_tjunctions=stats.splits_at_tjunctions,
                raw_hough_segments=0,skeleton_pixels=0,junction_local_maxima_thr03=len(points))
    for key,orientation in (("h","H"),("v","V"),("d","D")):
        value=sum(e["orientation"]==orientation for e in walls)
        counts["graph_"+key]=value
        counts[("diagonal" if key=="d" else key)+"_segments"]=value
    return walls,counts

def bind(op,walls,scale,angle=None,span=None):
    """Project in the original drawing's coordinates. Host indices are zero based."""
    x,y=(op["centroid_orig_px"][k] for k in ("x","y"))
    box=op["bbox_orig_px"]
    width=span or max(box["x2"]-box["x1"],box["y2"]-box["y1"])
    if angle is None:angle=90 if box["y2"]-box["y1"]>box["x2"]-box["x1"] else 0
    choices=[]
    for j,e in enumerate(walls):
        dx,dy=e["x2"]-e["x1"],e["y2"]-e["y1"]
        length=math.hypot(dx,dy)
        if length<max(.52*width,1):continue
        drift=abs((math.degrees(math.atan2(dy,dx))-angle+90)%180-90)
        if drift>32:continue
        t=((x-e["x1"])*dx+(y-e["y1"])*dy)/length**2
        if not .02<t<.98:continue
        u,v=e["x1"]+dx*t,e["y1"]+dy*t
        dist=math.hypot(u-x,v-y)
        if dist>max(12/scale,.32*width):continue
        choices.append((dist*scale+.3*drift+max(0,width/2-min(t,1-t)*length)*scale,j,t,u,v))
    if not choices:return False
    _,j,t,u,v=min(choices)
    op["host"]=dict(wall_index=j,t=round(t,6),projected_orig_px=dict(x=round(u,3),y=round(v,3)),
                    width_orig_px=round(float(width),3),segment_orig_px=[walls[j][k] for k in ("x1","y1","x2","y2")])
    return True

def apertures(walls,g,rows,scale,bands=None):
    if bands is not None:
        for o in bands[1]:bind(o,walls,scale)
        return bands[1]
    options=[]
    def add(kind,center,length,thick,angle,prob,source):
        x,y=map(float,center)
        length,thick=float(length),float(thick)
        ang=math.radians(angle)
        w=abs(length*math.cos(ang))+abs(thick*math.sin(ang))
        h=abs(length*math.sin(ang))+abs(thick*math.cos(ang))
        door=kind in DOORS
        item=dict(type="door" if door else "window",subtype=kind,group_size=1,ambiguous=False,
                  evidence=source,icon_class=2 if door else 1,area_proc_px=int(length*thick*scale**2),score=round(prob,4))
        for key,f in (("orig_px",1),("proc_px",scale)):
            item["centroid_"+key]=dict(x=x*f,y=y*f)
            item["bbox_"+key]=dict(x1=(x-w/2)*f,y1=(y-h/2)*f,x2=(x+w/2)*f,y2=(y+h/2)*f)
        if bind(item,walls,scale,angle,length):options.append(item)
    for p in rows:
        if p["kind"] in DOORS+WINDOWS and p["score"]>.33:
            add(p["kind"],[p["cx"],p["cy"]],p["w"],p["h"],p["rotation"],p["score"],"oriented_aperture")
    ports=sigmoid(g[16:18])
    for wall in walls:
        a,b=np.array([[wall["x1"],wall["y1"]],[wall["x2"],wall["y2"]]])
        n=round(wall["length_px"]*scale/4)
        if n<5:continue
        grid=np.linspace(a,b,n)
        x,y=np.rint(grid.T*scale/4-.5).astype(int)
        values=ports[:,y.clip(0,g.shape[1]-1),x.clip(0,g.shape[2]-1)]
        for channel,kind in enumerate(("swing","window_single")):
            for cluster in runs((values[channel]>.46)&(values[channel]>=values[1-channel])):
                if len(cluster)<3:continue
                center=grid[cluster].mean(0)
                angle=math.degrees(math.atan2(*(b-a)[::-1]))
                add(kind,center,len(cluster)*4/scale,wall["thickness_px"],angle,
                    float(values[channel,cluster].mean()),"wall_aperture_field")
    kept=[]
    for o in sorted(options,key=lambda p:-p["score"]):
        host=o["host"]
        length=walls[host["wall_index"]]["length_px"]
        if any(q["host"]["wall_index"]==host["wall_index"] and
               abs(q["host"]["t"]-host["t"])*length<.4*(q["host"]["width_orig_px"]+host["width_orig_px"])
               for q in kept):continue
        kept.append(o)
    return kept
