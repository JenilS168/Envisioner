"""Render real ResPlan-FP vector groups with original parametric CAD blocks.

Only annotation geometry and original drawing code are used. Cached v15 train
IDs are a split allowlist. No previous appearance, raster or weights are inputs.
"""
import json, math, random, sys
from collections import Counter
from hashlib import sha256
from pathlib import Path
import cv2
import numpy as np
from build_unified import CACHE, ML, Index, references, fingerprints
from vector_pages import symbol
sys.path.insert(0,str(ML))
from v17_contract import CLASSES, FURNITURE, DOORS, WINDOWS, STAIRS

ROOT=CACHE/"v17"
SOURCE=CACHE/"v11/train.jsonl"
SHA="b80e5d364fb6c39a4f5325d1944bc4f48e13b4e84ea6b6f995aa013a17758e62"
SPLITS={"train":1248,"validation":96,"test":96}
SIZES=((2.5,3.2),(3.5,1.4),(1.45,1.45),(.86,.89),(2.4,1.5),(1.7,1.1),(1.6,1),
       (3.4,1),(2.5,1.32),(1,1),(1,1),(1,.78),(.84,1.22),(1.22,2.65),(1.45,1.45),
       (2,1),(1,1))
POOL={"BATH":[12,11,13,16,14],"KITCHEN":[9,10,11,8,7,4,3],"BEDROOM":[0,6,6,15,3],
      "LIVING":[1,4,3,2,5,7,9,10,11,6],"ROOM":[0,6,6,3,4,1]}
MODES=("monochrome","scan","color","shaded","inverted","hatched")
def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def stamp(name,w,h,q,style,r,pen,shade):
    """Local block coordinates, then a quarter turn. Four cores, three housings and two pens."""
    a,b=(h,w) if q%2 else (w,h)
    im=np.full((b+1,a+1,3),shade,np.uint8)
    ink=(r.randint(16,135),)*3
    core=style%4
    frame=(style//4)%3
    pen=max(1,pen+style//12)
    def xy(u,v):return round(u*a),round(v*b)
    def line(*p):
        cv2.polylines(im,[np.int32([xy(*point) for point in p])],False,ink,pen,cv2.LINE_AA)
    def box(d=0):
        cv2.rectangle(im,xy(d,d),xy(1-d,1-d),ink,pen,cv2.LINE_AA)
    def oval(x,y,rx,ry):
        cv2.ellipse(im,xy(x,y),xy(rx,ry),0,0,360,ink,pen,cv2.LINE_AA)
    if name in STAIRS:
        meta=symbol(im,{"l_shape":"L","u_shape":"U"}.get(name,name),0,0,a,b,0,r,ink,ink,pen,"cad")
        p=np.float32(meta["up"])/[a,b]
        for _ in range(q):p=np.stack((1-p[:,1],p[:,0]),1)
        down,cut=(r.random()<.35),(r.random()<.25)
        if down or r.random()<.4:
            cv2.putText(im,"DN" if down else "UP",xy(.14,.43),0,max(.21,min(a,b)/160),ink,1,cv2.LINE_AA)
        if cut:line((.44,0),(.55,1))
        arrow=[*p.flatten(),int(down),int(cut)]
    else:
        arrow=[0]*6
        if name in ("washer_dryer","stove","fridge","sink","bathtub","toilet","shower"):
            if frame!=2 or name not in ("toilet","sink","bathtub"):box()
            if frame==1:box(.05)
            if name=="stove":
                if core==1:box(.12)
                for x in (.27,.72):
                    for y in (.28,.74):
                        s=r.uniform(.115,.215)
                        oval(x,y,s,s)
                        if core==2:oval(x,y,s*.62,s*.62)
                        if core==3:line((x-.09,y),(x+.09,y))
            elif name=="fridge" and core<3:
                v=(.2,.65,.5)[core]
                line((0,v),(1,v))
                if core==2:line((.5,0),(.5,1))
                cv2.putText(im,r.choice(("F","JK","REF")),xy(.1,.59),0,a/77,ink,1,cv2.LINE_AA)
            elif name=="washer_dryer" and core==0:
                oval(.5,.57,.34,.33)
                line((0,.16),(1,.16))
            elif name in ("washer_dryer","fridge"):
                line((.09,.94),(.63,.38),(.38,.62),(.93,.08)) if core==1 else line((.2,.94),(.68,.48),(.34,.48),(.8,.06))
                if core==2:cv2.putText(im,"PPK",xy(.05,.4),0,a/80,ink,1)
            elif name=="toilet":
                cv2.rectangle(im,xy(.05,0),xy(.95,.24),ink,pen)
                oval(.5,.61,.37,.37)
                if core!=1:oval(.5,.62,.23,.25)
                if core==2:line((.2,.25),(.2,.66))
                if core==3:oval(.5,.12,.06,.04)
            elif name=="shower":
                for x,y in [(0,0),(1,0),(1,1),(0,1)]:line((x,y),(.5,.5))
                oval(.5,.5,.08,.08)
                if core:cv2.ellipse(im,(0,0),xy(.96,.96),0,0,90,ink,pen)
            else:
                if core in (0,2):
                    oval(.5,.52,.45,.44)
                else:
                    for v in (.07,.93):
                        cv2.ellipse(im,xy(.5,.21 if v<.5 else .79),xy(.42,.15),0,
                                    180 if v<.5 else 0,360 if v<.5 else 180,ink,pen)
                    for u in (.08,.92):line((u,.21),(u,.79))
                oval(.5,.23 if core!=2 else .5,.052,.04)
                if core!=3:line((.5,0),(.5,.19))
        else:
            symbol(im,name,0,0,a,b,0,r,ink,ink,pen,"cad")
    return np.rot90(im[:,:,0],-q),arrow

def render(gt,seed,variation=False):
    r=random.Random(seed)
    style=seed%24
    mode=MODES[(seed//24+style)%6]
    pad=r.randint(16,112)
    if variation:
        pad=r.randint(6,84)
        wall_scale=r.choice((.52,.75,.92,1.15,1.42))
        pen_color=r.randint(2,148)
        mode=r.choice(("scan","hatched","shaded","monochrome","color","monochrome"))
    side=1024-2*pad
    angle=r.choice((0,0,0,0,0,0,0,0,-2,2,6,-7))
    turn=r.randrange(4)*90+angle
    f=side/1024
    rot=cv2.getRotationMatrix2D((512,512),-turn,1)
    def px(p):return np.rint(pad+np.array(p)*f).astype(np.int32)
    def tf(p):return np.rint(np.asarray(p)@rot[:,:2].T+rot[:,2]).astype(np.int32)
    def cell(p):return np.clip(tf(p)//4,0,255)
    img=np.full((1024,1024),255,np.uint8)
    target=np.zeros((7,256,256),np.uint8)
    occ=np.zeros((256,256),np.uint8)
    tags=[]
    rad=math.radians(turn)
    def label(k,x,y,w,h,q,arrow=(0,)*6):
        u,v=tf((x+w/2,y+h/2))
        if not (2<u<1021 and 2<v<1021 and len(tags)<96):return
        ang=rad+q*math.pi/2
        a,b=(h,w) if q%2 else (w,h)
        ends=np.reshape(arrow[:4],(2,2))-.5
        pts=(ends*[w,h])@rot[:,:2].T/max(w,h)
        tags.append([CLASSES.index(k)+1,u,v,a,b,math.cos(ang),math.sin(ang),*pts.flatten(),*arrow[4:]])
    for room in gt["rooms"]:
        poly=px(room["polygon"])
        if len(poly)<3:continue
        tone=r.randint(184,249) if mode in ("color","shaded") else 255
        cv2.fillPoly(img,[poly],tone)
        cv2.fillPoly(target[4],[cell(poly)],{"BEDROOM":2,"LIVING":3,"BATH":4,"KITCHEN":5,"HALL":6}.get(room["label"],1))
    walls=[]
    junctions={}
    for wall in gt["walls"]:
        a,b=px([wall["start"],wall["end"]])
        if np.linalg.norm(b-a)<3:continue
        width=int(np.clip(round(wall["thickness"]*f*r.uniform(.65,1.35)),3,29))
        ink=r.randint(0,105) if mode!="shaded" else r.randint(55,156)
        if variation:
            width=max(3,min(30,round(width*wall_scale)))
            ink=pen_color
        cv2.line(img,a,b,ink,width)
        if (mode=="hatched" or r.random()<.16) and width>=6:
            cv2.line(img,a,b,221,width-4)
            if mode=="hatched":
                for p in np.linspace(a,b,int(np.linalg.norm(b-a)/7)).astype(int):
                    cv2.line(img,p-width//4,p+width//4,132)
                    if variation:cv2.line(img,p+[width//3,-width//3],p+[-width//3,width//3],89)
        if variation and mode=="shaded":
            cv2.line(img,a,b,ink,max(1,width-2))
        cv2.line(occ,a//4,b//4,1,max(2,width//4+1))
        u,v=cell([a,b])
        for p,o in ((u,v),(v,u)):junctions.setdefault(tuple(p),[]).append(o-p)
        theta=(math.atan2(*(b-a)[::-1])+rad)%math.pi
        cv2.line(target[0],u,v,1,2)
        cv2.line(target[1],u,v,round(theta*254/math.pi),2)
        cv2.line(target[2],u,v,width,2)
        if wall["type"]=="exterior":cv2.line(target[5],u,v,1,2)
        walls.append((a,b,width,wall))
    for p,dirs in junctions.items():
        if len(dirs)==2 and np.dot(*dirs)<-.94*np.linalg.norm(dirs[0])*np.linalg.norm(dirs[1]):continue
        cv2.circle(target[3],p,1,{1:4,2:1,3:2}.get(len(dirs),3),-1)
    unit=[]
    for a,b,t,wall in walls:
        vertical=abs(b[0]-a[0])<abs(b[1]-a[1])
        if min(abs(b-a))>3:continue
        for op in wall["openings"]:
            cx,cy=px(op["center"])
            s=int(op["width"]*f)
            if s<13:continue
            w,h=(t+2,s) if vertical else (s,t+2)
            x,y=cx-w//2,cy-h//2
            cv2.rectangle(img,(x,y),(x+w,y+h),252,-1)
            window=op["type"]=="window"
            kind=r.choices(WINDOWS if window else DOORS,(7,2,1) if window else (13,2,2,1,1,2))[0]
            q=int(vertical)
            dx,dy=(0,s//2) if vertical else (s//2,0)
            u,v=cell([[cx-dx,cy-dy],[cx+dx,cy+dy]])
            cv2.line(target[6],u,v,2 if window else 1,2)
            label(kind,x,y,w,h,q)
            if not window:unit.append(s)
            if kind in ("swing","double"):
                flip=r.choice((1,-1)) if variation else 1
                for sign in ([1,-1] if kind=="double" else [1]):
                    length=s if kind=="swing" else s//2
                    hinge=(int(cx-sign*dx),int(cy-sign*dy))
                    ang=(90 if vertical else 0)+(180 if sign<0 else 0)
                    cv2.ellipse(img,hinge,(length,length),ang,0,flip*90,105,r.choice((1,2)) if variation else 1,cv2.LINE_AA)
                    tip=(hinge[0]-flip*length*sign*int(vertical),hinge[1]+flip*length*sign*int(not vertical))
                    cv2.line(img,hinge,tip,70,r.choice((1,2)),cv2.LINE_AA)
                    if variation:
                        for point in ((cx-dx,cy-dy),(cx+dx,cy+dy)):
                            cv2.line(img,(point[0]-w//2,point[1]) if vertical else (point[0],point[1]-h//2),
                                     (point[0]+w//2,point[1]) if vertical else (point[0],point[1]+h//2),35,2)
                        if r.random()<.35:cv2.putText(img,"9x21",(cx-12,cy+6),0,.36,90,1,cv2.LINE_AA)
                    cv2.circle(occ,np.int32(hinge)//4,length//4,1,-1)
            elif kind=="bifold":
                points=[(x+(j%2)*w,y+j*h/4) if vertical else (x+j*w/4,y+(j%2)*h) for j in range(5)]
                cv2.polylines(img,[np.int32(points)],False,70,2)
            elif kind!="passage":
                cv2.rectangle(img,(x,y),(x+w,y+h),90,r.choice((1,2)))
                cv2.line(img,(cx-dx,cy-dy),(cx+dx,cy+dy),80,1)
                if variation and window:
                    off=max(2,t//3)
                    for k in (-off,off):
                        ax,ay=(k,0) if vertical else (0,k)
                        cv2.line(img,(cx-dx+ax,cy-dy+ay),(cx+dx+ax,cy+dy+ay),100,1)
                if kind in ("sliding","window_multi","window_bay"):
                    cv2.line(img,(cx-w//2,cy) if vertical else (cx,cy-h//2),
                             (cx+w//2,cy) if vertical else (cx,cy+h//2),80,2)
                if kind=="window_bay":cv2.rectangle(img,(x-4,y-4),(x+w+4,y+h+4),100)
    unit=np.clip(np.median(unit)*.67 if unit else 45,28,74)
    stair=r.choice(STAIRS) if r.random()<.75 else None
    for room in sorted(gt["rooms"],key=lambda t:-len(t["polygon"])):
        poly=px(room["polygon"])//4
        if len(poly)<3:continue
        mask=np.zeros_like(occ)
        cv2.fillPoly(mask,[poly],1)
        choices=list(POOL.get(room["label"],[6,3]))
        r.shuffle(choices)
        if stair:choices.insert(0,17+STAIRS.index(stair))
        if r.random()<.24:choices.append(-1)
        left,top,bw,bh=cv2.boundingRect(poly)
        for j in choices:
            q=r.randrange(4)
            name=CLASSES[j] if 0<=j<17 else STAIRS[j-17] if j>=17 else r.choice(("deck","hatching","label","cabinet"))
            a,b=SIZES[j] if 0<=j<17 else (3.3,1.45) if name=="straight" else (2.6,2.5)
            size=unit*(r.uniform(.52,1.52) if variation else r.uniform(.75,1.2))
            w,h=max(5,int(size*a/4)),max(5,int(size*b/4))
            if q%2:w,h=h,w
            if w>=bw or h>=bh:continue
            region=np.s_[top:top+bh,left:left+bw]
            m=cv2.integral(mask[region]&(1-occ[region]))
            good=(m[h:,w:]+m[:-h,:-w]-m[h:,:-w]-m[:-h,w:])==w*h
            if not good.any():continue
            edge=good & ~np.roll(good,(1,-1,-1,1)[q],q%2)
            options=np.flatnonzero(edge if edge.any() and j!=3 else good)
            y,x=divmod(int(r.choice(options)),good.shape[1])
            x,y=x+left,y+top
            occ[y:y+h,x:x+w]=1
            x,y,w,h=[n*4 for n in (x,y,w,h)]
            tile,arrow=stamp(name,w,h,q,style,r,r.choice((1,1,2)),int(img[y+h//2,x+w//2]))
            if variation:
                if name in STAIRS and r.random()<.46:
                    tile=np.minimum(tile,174)
                if r.random()<.32:
                    tile=cv2.addWeighted(tile,r.uniform(.28,.7),np.full_like(tile,250),.4,0)
            img[y:y+h+1,x:x+w+1]=tile
            if j>=0:label(name,x,y,w,h,q,arrow)
            if name in STAIRS:stair=None
        if r.random()<.86:
            cv2.putText(img,r.choice((room["label"],"WC","KPH","2.9 x 3.1","OH","MH","12.5 m2")),
                        (4*left+bw,4*top+2*bh),0,r.uniform(.32,.66),65,1,cv2.LINE_AA)
    for y in (pad//2,1024-pad//2):
        cv2.line(img,(pad,y),(1024-pad,y),100,1)
        for x in [pad,512,1024-pad]:cv2.line(img,(x-6,y+6),(x+6,y-6),70,1)
        cv2.putText(img,str(r.randrange(1250,18950)),(325,y-3),0,.47,64,1)
    if variation:
        # Interior casework cross-hatching, parallel balcony rails, elevation
        # ticks, offsets and strings are background, never wall targets.
        for j in range(r.randint(3,16)):
            x,y=r.randint(24,920),r.randint(24,920)
            w,h=r.randint(24,120),r.randint(22,62)
            if j%3==0:
                cv2.rectangle(img,(x,y),(x+w,y+h),137,1)
                for step in range(5,w,11):
                    cv2.line(img,(x+step,y),(x+step,y+h),167,1)
            elif j%3==1:
                cv2.putText(img,r.choice(("7.0 m2","JK/PK","HALL","4500","12'-6","14X16")), (x,y),0,.51,89,1,cv2.LINE_AA)
            else:
                yy=y-pad//2
                cv2.line(img,(x,y),(x+w,y),103)
                cv2.line(img,(x,yy),(x+w,yy),114)
        if mode=="shaded":
            img=cv2.addWeighted(img,.63,cv2.GaussianBlur(img,(19,19),5),.37,0)
        if r.random()<.44:
            k=r.randint(440,950)
            img=cv2.resize(cv2.resize(img,(k,k),interpolation=cv2.INTER_AREA),(1024,1024))
        if r.random()<.38:
            img=cv2.addWeighted(img,.46,np.full_like(img,255),.54,0)
    if mode=="scan":
        noise=np.random.default_rng(seed)
        img=cv2.addWeighted(img,.88,cv2.resize(noise.integers(0,220,(9,8),np.uint8),(1024,1024)),.12,0)
        img=cv2.imdecode(cv2.imencode(".jpg",img,[1,45])[1],0)
    if mode=="inverted":img=255-img
    img=cv2.warpAffine(img,rot,(1024,1024),borderValue=0 if mode=="inverted" else 255)
    labels=np.zeros((96,13),np.float32)
    labels[:len(tags)]=tags
    return img,target,labels,mode,style

def groups():
    if digest(SOURCE)!=SHA:raise ValueError("source changed")
    bands=json.loads((CACHE/"v11/bands-split.json").read_bytes())
    allowed={r["id"] for r in bands["train"]}
    reserved={r["id"] for s in ("validation","holdout") for r in bands[s]}
    reserved.update(r["id"] for r in json.loads((ML/"regression/public30/manifest.json").read_bytes()))
    for split in ("validation","test"):
        reserved.update(json.loads(l)["group"] for l in (CACHE/f"v15/layouts/{split}.jsonl").read_bytes().splitlines())
    ids=[json.loads(l)["group"] for l in (CACHE/"v15/layouts/train.jsonl").read_bytes().splitlines()]
    if not set(ids)<=allowed or reserved.intersection(ids):raise ValueError("overlapping layouts")
    db={r["id"]:r["gt"] for r in map(json.loads,SOURCE.read_bytes().splitlines())}
    random.Random(17001).shuffle(ids)
    return iter((key,db[key]) for key in ids)

def build():
    cv2.setNumThreads(1)
    ROOT.mkdir(exist_ok=True)
    index=Index()
    refs={}
    for name,path,(digest0,h) in references():
        index.add(name,digest0,h,reference=True)
        refs[path]=digest0
    groups_iter=groups()
    meta=dict(source=SHA,references=refs,splits={})
    for split,n in SPLITS.items():
        arrays=[np.lib.format.open_memmap(ROOT/f"{split}_{name}.npy","w+",dtype,shape=(n,*shape))
                for name,shape,dtype in (("images",(1024,1024),np.uint8),("fields",(7,256,256),np.uint8),
                                         ("objects",(96,13),np.float32))]
        rows=[]
        while len(rows)<n:
            group,gt=next(groups_iter)
            seed=1700000+sum(len(v) for v in meta["splits"].values())+len(rows)
            image,fields,labels,mode,style=render(gt,seed)
            raw,h=fingerprints(cv2.cvtColor(image,cv2.COLOR_GRAY2BGR))
            if not index.add(group,raw,h):continue
            for a,z in zip(arrays,(image,fields,labels)):a[len(rows)]=z
            rows.append(dict(group=group,seed=seed,style=style,mode=mode,pixels=raw,phash=h[0],
                        targets=sha256(fields.tobytes()+labels.tobytes()).hexdigest()))
            if len(rows)%240==0:print(split,len(rows),flush=True)
        for a in arrays:a.flush()
        meta["splits"][split]=rows
        print(split,len(rows),flush=True)
    (ROOT/"data.json").write_text(json.dumps(meta,sort_keys=True))

def variations():
    cv2.setNumThreads(1)
    meta=json.loads((ROOT/"data.json").read_bytes())
    index=Index()
    for name,path,(v,h) in references():index.add(name,v,h,reference=True)
    for rows in meta["splits"].values():
        for row in rows:index.add(row["group"],row["pixels"],[row["phash"]],reference=True)
    db=dict(groups())
    rows=[]
    arrays=[np.lib.format.open_memmap(ROOT/f"adapt_{name}.npy","w+",dtype,shape=(SPLITS["train"],*shape))
            for name,shape,dtype in (("images",(1024,1024),np.uint8),("fields",(7,256,256),np.uint8),
                                     ("objects",(96,13),np.float32))]
    for i,row in enumerate(meta["splits"]["train"]):
        key=row["group"]
        seed=i+1724000
        while True:
            image,fields,labels,mode,style=render(db[key],seed,True)
            pixel,h=fingerprints(cv2.cvtColor(image,cv2.COLOR_GRAY2BGR))
            if index.add("adapt/"+key,pixel,h):break
            seed+=10007
        for a,z in zip(arrays,(image,fields,labels)):a[i]=z
        rows.append(dict(group=key,seed=seed,mode=mode,style=style,pixels=pixel,phash=h[0],
                         targets=sha256(fields.tobytes()+labels.tobytes()).hexdigest()))
    for a in arrays:a.flush()
    (ROOT/"adapt.json").write_text(json.dumps(rows,sort_keys=True))

if __name__=="__main__":
    variations() if "--adapt" in sys.argv else build()
