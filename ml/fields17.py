"""Bounded ONNX execution. Only one crop and its activations are live at a time."""
import math
from functools import lru_cache
from pathlib import Path
import cv2
import numpy as np
from v17_contract import CLASSES,FURNITURE,STAIRS,DOORS,WINDOWS,STRIDE
from band_geometry import solve_bands

WEIGHTS=Path(__file__).resolve().parent/"models"/"v17"

def sigmoid(x):
    return 1/(1+np.exp(-np.clip(x,-30,30)))

@lru_cache(maxsize=2)
def engine(name):
    import onnxruntime as ort
    config=ort.SessionOptions()
    config.intra_op_num_threads=1
    config.inter_op_num_threads=1
    config.execution_mode=ort.ExecutionMode.ORT_SEQUENTIAL
    config.enable_mem_pattern=False
    config.enable_cpu_mem_arena=False
    config.add_session_config_entry("session.intra_op.allow_spinning","0")
    return ort.InferenceSession(str(WEIGHTS/(name+".onnx")),config,providers=["CPUExecutionProvider"])

def bands(gray):
    ratio=256/max(gray.shape)
    w,h=[max(1,round(z*ratio)) for z in gray.shape[::-1]]
    page=np.zeros((1,1,256,256),np.float32)
    page[0,0,:h,:w]=1-cv2.resize(gray,(w,h),interpolation=cv2.INTER_AREA if ratio<1 else cv2.INTER_LINEAR)/255
    return sigmoid(engine("bands").run(None,{"ink":page})[0][0,:,:h,:w]),ratio

def clean(gray):
    return solve_bands(gray,512/max(gray.shape),bands)

def forward(view):
    x=np.ascontiguousarray(view,dtype=np.float32)
    x*=(-1/255)
    x+=1
    g,o=engine("fields").run(None,{"ink":x[None,None]})
    return g[0],o[0]

def family(kind):
    if kind in DOORS+WINDOWS:return "opening"
    return "stairs" if kind in STAIRS else "item"

def decode(out,scale=1,offset=(0,0),tile=False,page_hw=None):
    center=sigmoid(out[0])
    y,x=np.where((center>=.13)&(center==cv2.dilate(center,np.ones((3,3),np.uint8))))
    if not len(y):return []
    order=np.argsort(-center[y,x],kind="stable")[:300]
    x,y=x[order],y[order]
    data=out[:,y,x].T
    prob=data[:,13:]
    prob=np.exp(prob-prob.max(1,keepdims=True))
    prob/=prob.sum(1,keepdims=True)
    cats=prob.argmax(1)
    xy=STRIDE*(np.stack([x,y],1)+sigmoid(data[:,1:3]))
    wh=np.exp(np.clip(data[:,3:5],-3,2))*48
    score=prob.max(1)*center[y,x]
    result=[]
    for j in np.flatnonzero(score>=.09):
        cx,cy=xy[j]
        w,h=wh[j]
        if tile:
            # Relax tile-border cutoff and allow objects touching the real page border.
            ox,oy=offset
            margins=[]
            if ox>0:margins.append(cx)
            if oy>0:margins.append(cy)
            if page_hw is None or ox+640<page_hw[1]:margins.append(640-cx)
            if page_hw is None or oy+640<page_hw[0]:margins.append(640-cy)
            if margins and min(margins)<.16*max(w,h):continue
        k=CLASSES[cats[j]]
        theta=math.degrees(math.atan2(*data[j,5:7][::-1]))%360
        norm=float(np.linalg.norm(data[j,5:7]))
        if k in FURNITURE and norm<0.35:
            # Avoid inflating axis-aligned boxes with near-zero orientation noise.
            angle=0.0
        else:
            angle=90*round(theta/90) if abs(theta-90*round(theta/90))<12 else theta
        loc=xy[j]/scale+offset
        row=dict(kind=k,score=float(score[j]),cx=float(loc[0]),cy=float(loc[1]),
                 w=float(w/scale),h=float(h/scale),rotation=round(angle%360,2),
                 orientation=min(1.,norm),tile=tile)
        if k in STAIRS:
            ends=data[j,7:11].reshape(2,2)*max(w,h)/scale+loc
            row.update(arrow=ends.tolist(),down=float(sigmoid(data[j,11])),
                       cut=float(sigmoid(data[j,12])))
        result.append(row)
    return result

def nms(rows,threshold=.35):
    kept=[]
    for a in sorted(rows,key=lambda p:-p["score"]):
        def box(p):return ((p["cx"],p["cy"]),(p["w"],p["h"]),p["rotation"])
        for b in kept:
            if family(a["kind"])!=family(b["kind"]):continue
            if max(abs(a[c]-b[c]) for c in ("cx","cy"))>max(a["w"],a["h"])+max(b["w"],b["h"]):continue
            _,pts=cv2.rotatedRectangleIntersection(box(a),box(b))
            if pts is None:continue
            area=cv2.contourArea(cv2.convexHull(pts))
            aa,bb=a["w"]*a["h"],b["w"]*b["h"]
            if area>threshold*(aa+bb-area) or (a["kind"]==b["kind"] and area>.74*min(aa,bb)):
                if a["kind"]==b["kind"] and a.get("tile")!=b.get("tile"):
                    b["multiscale"]=True
                break
        else:
            kept.append(a)
            if len(kept)>=160:break
    return kept

def tile_origins(gray,limit=6):
    """Cover both ends exactly. Spread the bounded crop budget across detailed ink."""
    h,w=gray.shape
    if max(h,w)<1120:return []
    small=cv2.resize(gray,(max(1,w//8),max(1,h//8)),interpolation=cv2.INTER_AREA)
    energy=cv2.integral((cv2.absdiff(small,cv2.blur(small,(5,5)))>20).astype(np.uint8))
    def starts(length):
        n=max(0,length-640)
        return np.linspace(0,n,math.ceil(n/504)+1).round().astype(int)
    candidates=[]
    for y in starts(h):
        for x in starts(w):
            u,v=x//8,y//8
            s,t=min(u+80,small.shape[1]),min(v+80,small.shape[0])
            weight=energy[t,s]+energy[v,u]-energy[v,s]-energy[t,u]
            if weight>50:candidates.append((int(weight),int(x),int(y)))
    if not candidates:return []
    # Greedy overlap-penalized selection spreads tiles across the whole plan.
    picked=[]
    pool=sorted(candidates,reverse=True)
    while pool and len(picked)<limit:
        best_i,best_val=0,-1.0
        for i,(wt,x,y) in enumerate(pool):
            overlap=0.0
            for px,py in picked:
                ix=max(0,min(x+640,px+640)-max(x,px))
                iy=max(0,min(y+640,py+640)-max(y,py))
                overlap=max(overlap,(ix*iy)/(640*640))
            val=wt*(1.0-0.65*overlap)
            if val>best_val:
                best_val,best_i=val,i
        _,bx,by=pool.pop(best_i)
        picked.append((bx,by))
    return picked

def predict(gray):
    h,w=gray.shape
    # Pad away from the page border, retaining the inverse transform.
    scale=992/max(h,w)
    sw,sh=[max(1,round(n*scale)) for n in (w,h)]
    image=np.full((1024,1024),255,np.uint8)
    image[16:16+sh,16:16+sw]=cv2.resize(gray,(sw,sh),interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
    geo,ob=forward(image)
    candidates=decode(ob,scale,(-16/scale,-16/scale))
    g=geo[:,4:4+math.ceil(sh/4),4:4+math.ceil(sw/4)].copy()
    del geo,ob
    total=np.ones(g.shape[1:],np.float32)
    tiles=tile_origins(gray)
    for x,y in tiles:
        view=np.full((640,640),255,np.uint8)
        cut=gray[y:y+640,x:x+640]
        view[:len(cut),:cut.shape[1]]=cut
        fields,head=forward(view)
        candidates.extend(decode(head,1,(x,y),True,page_hw=(h,w)))
        # Native structure uses the central 512 px with a 64 px context halo.
        # Fade the halo instead of pasting labels over the overview.
        u,v=round(x*scale/4),round(y*scale/4)
        nx=min(g.shape[2]-u,round(640*scale/4))
        ny=min(g.shape[1]-v,round(640*scale/4))
        if min(nx,ny)<2:continue
        dim=round(640*scale/4)
        axis=np.minimum(1,np.minimum(np.arange(dim)+1,np.arange(dim,0,-1))/(.1*dim))
        weight=(.55*np.outer(axis,axis)[:ny,:nx]).astype(np.float32)
        field=cv2.resize(fields.transpose(1,2,0),(dim,dim),interpolation=cv2.INTER_LINEAR)[:ny,:nx].transpose(2,0,1)
        field[3]*=scale
        g[:,v:v+ny,u:u+nx]+=field*weight
        total[v:v+ny,u:u+nx]+=weight
        del head,fields
    g/=total
    valid=[p for p in candidates if 0<=p["cx"]<w and 0<=p["cy"]<h]
    return g,nms(valid),scale,len(tiles)
