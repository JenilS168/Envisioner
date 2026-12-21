"""v15. Furnish licensed ResPlan-FP training layouts and simulate raster scans.
No public30 geometry, CAD crops or scan annotations are used to generate pixels.
"""
from collections import Counter
from hashlib import sha256
from pathlib import Path
import json
import random

import cv2
import numpy as np

from build_unified import ML, CACHE, Index, fingerprints, references, check
from vector_pages import SIDE, symbol, KINDS
from train_plan_bands import FILES, URL

OUT=CACHE/"v15"
ROOT=OUT/"layouts"
COUNTS={"train":2400,"validation":300,"test":300}
OLD=CACHE/"v11"
TYPES={
    "BATH":("toilet","sink","washer_dryer","bathtub","shower"),
    "BEDROOM":("bed","wardrobe","desk","chair"),
    "KITCHEN":("stove","sink","fridge","kitchen_counter","kitchen_island"),
    "LIVING":("sofa","table","chair","armchair","coffee_table"),
    "ROOM":("wardrobe","chair","desk")
}
DIMS={"bed":(2.55,3.28),"sofa":(3.4,1.35),"desk":(2.1,1.1),"coffee_table":(1.5,.9),
      "table":(2.6,1.55),"wardrobe":(1.15,1),"toilet":(.81,1.14),"sink":(1.03,.76),
      "bathtub":(1.25,2.7),"chair":(.78,.8),"armchair":(1.3,1.28),"kitchen_island":(2.1,1.3),
      "kitchen_counter":(3.2,1),"shower":(1.38,1.38)}
Y,X=np.indices((SIDE,SIDE),dtype=np.float32)


def degrade(gray,seed):
    """Apply camera and print artefacts without translating label coordinates."""
    r=np.random.default_rng(seed)
    u=r.uniform
    img=gray.astype(np.float32)
    if u()<.4:
        # Drop short runs of ink, rather than treating a blank room as a symbol.
        gaps=cv2.resize(r.random((122,152),dtype=np.float32),(SIDE,SIDE))
        img[gaps<u(.04,.19)]=245
    if u()<.55:
        angle=u(.1,1.46)
        phase=(X*np.cos(angle)+Y*np.sin(angle))*u(.65,2.1)
        shade=np.sin(phase)*np.cos(phase+Y*1.25)
        img-=np.where(shade>.54,u(6,48),0)
    if u()<.55:
        img=cv2.GaussianBlur(img,(3,3),u(.3,.87))
    vignette=((X-u(95,225))**2+(Y-u(95,225))**2)/(SIDE**2)
    lighting=cv2.resize(r.normal(0,u(2,12),(5,7)).astype(np.float32),(SIDE,SIDE),interpolation=cv2.INTER_CUBIC)
    img=img*u(.89,1.02)+lighting-vignette*u(4,75)+r.normal(0,u(.8,7),gray.shape)
    img=np.clip(img,0,255).astype(np.uint8)
    if u()<.74:
        ok,buf=cv2.imencode(".jpg",img,[cv2.IMWRITE_JPEG_QUALITY,int(u(26,87))])
        if not ok:
            raise IOError("JPEG scan simulation failed")
        img=cv2.imdecode(buf,cv2.IMREAD_GRAYSCALE)
    return img


def glyph(kind,w,h,q,r,pen):
    """Alternative hollow plumbing, appliance, rail and upholstery conventions."""
    a,b=(h,w) if q%2 else (w,h)
    tile=np.full((b+1,a+1),255,np.uint8)
    ink=r.randint(10,120)
    def pt(x,y):
        return (round(x*a),round(y*b))
    def line(x,y,u,v):
        cv2.line(tile,pt(x,y),pt(u,v),ink,pen,cv2.LINE_AA)
    def box(x=0,y=0,u=1,v=1):
        cv2.rectangle(tile,pt(x,y),pt(u,v),ink,pen,cv2.LINE_AA)
    def circle(x,y,rx,ry):
        cv2.ellipse(tile,pt(x,y),pt(rx,ry),0,0,360,ink,pen,cv2.LINE_AA)
    def text(token):
        font=cv2.FONT_HERSHEY_SIMPLEX
        tw,th=cv2.getTextSize(token,font,1,pen)[0]
        size=min(a/tw,b/th)*r.uniform(.60,.83)
        cv2.putText(tile,token,(round((a-tw*size)/2),round((b+th*size)/2)),font,size,ink,pen,cv2.LINE_AA)
    if kind not in ("sink","toilet","chair"):
        box()
    if kind in ("washer_dryer","fridge"):
        if r.random()<.64:
            # Electrical appliance zigzag. A washer often has a dashed housing.
            line(0,.24,.53,.72)
            line(.53,.72,.48,.26)
            line(.48,.26,1,.76)
            if kind=="washer_dryer":
                for x in range(3,a,7):
                    tile[:pen+1,x:x+3]=255
                    tile[-pen-1:,x:x+3]=255
                for y in range(3,b,7):
                    tile[y:y+3,:pen+1]=255
                    tile[y:y+3,-pen-1:]=255
        else:
            text(r.choice(("PK","WM","PP","W/D")) if kind=="washer_dryer" else r.choice(("JK","REF","K","J/P")))
    elif kind=="wardrobe":
        if r.random()<.76:
            for j in range(0,10,2):
                line(.5,j/10,.5,(j+1)/10)
        else:
            text(r.choice(("SK","K","S","KK")))
    elif kind=="sink":
        if r.random()<.45: box()
        circle(.5,.52,.47,.44)
        circle(.50,.52,.04,.05)
        if r.random()<.72: line(.5,0,.5,.23)
        if r.random()<.48: circle(.5,.5,.36,.32)
    elif kind=="toilet":
        box(.04,0,.96,.25)
        if r.random()<.28: box(.07,.25,.93,1)
        else: circle(.5,.62,.39,.37)
        if r.random()<.5: circle(.5,.61,.24,.22)
    elif kind=="bathtub":
        box(.08,.06,.92,.69)
        cv2.ellipse(tile,pt(.50,.65),pt(.42,.3),0,0,180,ink,pen,cv2.LINE_AA)
        line(.12,.69,.88,.69)
        circle(.5,.16,.06,.03)
    elif kind=="bed":
        n=r.randint(1,2)
        for i in range(n): box((i+.09)/n,.04,(i+.91)/n,.24)
        line(.02,.30,.98,.30)
    elif kind=="sofa":
        box(.1,.22,.90,.99)
        for f in (.37,.63):line(f,.22,f,.99)
    elif kind=="chair":
        box(.08,.2,.92,.99)
        line(0,.04,1,.04)
        line(0,.04,0,.72)
        line(1,.04,1,.72)
    else:
        # Reuse the project's original vector definitions for the other glyphs.
        rgb=cv2.cvtColor(tile,cv2.COLOR_GRAY2BGR)
        symbol(rgb,kind,0,0,a,b,0,r,(ink,)*3,(ink,)*3,pen,"cad")
        tile=rgb[:,:,0]
    return np.rot90(tile,-q)


def furnish(gt,seed):
    r=random.Random(seed)
    factor=r.choice((2,3,4))
    n=SIDE*factor
    canvas=np.full((n,n),255,np.uint8)
    occupied=np.zeros((n,n),np.uint8)
    result=[]
    def px(p):
        return np.rint(np.array(p)*(n-1)/1024).astype(int)
    def add(kind,x,y,w,h,q):
        poly=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
        poly=poly[q:]+poly[:q]
        if len(result)<64 and min(x,y)>=0 and x+w<n and y+h<n and min(w,h)>factor*2:
            result.append(dict(kind=kind,angle=90*q,polygon=(np.array(poly)/factor).tolist(),negative=False))
    widths=[]
    for wall in gt["walls"]:
        start,end=px(wall["start"]),px(wall["end"])
        if np.array_equal(start,end): continue
        t=max(2,round(wall["thickness"]*n/1024))
        cv2.line(canvas,start,end,r.randint(18,145),t)
        if r.random()<.42 and t>=5:
            cv2.line(canvas,start,end,232,max(1,t-4))
        cv2.line(occupied,start,end,1,t+1)
        vertical=abs(end[0]-start[0])<abs(end[1]-start[1])
        if min(abs(end-start))>3:
            continue
        for mark in wall["openings"]:
            cx,cy=map(int,px(mark["center"]))
            length=round(mark["width"]*n/1024)
            if length<6*factor:continue
            w,h=(t,length) if vertical else (length,t)
            x,y=cx-w//2,cy-h//2
            cv2.rectangle(canvas,(x,y),(x+w,y+h),248,-1)
            if mark["type"]=="window":
                cv2.rectangle(canvas,(x,y),(x+w,y+h),80,1)
                cv2.line(canvas,(cx-w//2 if not vertical else cx,cy-h//2 if vertical else cy),
                         (cx+w//2 if not vertical else cx,cy+h//2 if vertical else cy),90,1)
                add("single",x,y,w,h,int(vertical))
            else:
                widths.append(length)
                angle=3 if vertical else 0
                x,y=(cx,y) if vertical else (x,cy)
                if x+length>=n or y+length>=n: continue
                add("swing",x,y,length,length,angle)
                cv2.ellipse(canvas,(x,y),(length,length),0,0,90,120,1,cv2.LINE_AA)
                cv2.line(canvas,(x,y),(x+length,y) if vertical else (x,y+length),100,r.randint(1,2))
                cv2.rectangle(occupied,(x,y),(x+length,y+length),1,-1)
    unit=int(np.clip(np.median(widths)*.7 if widths else 16*factor,10*factor,26*factor))
    pen=r.choice((1,1,2,2,3))
    for room in gt["rooms"]:
        if len(result)>=55:break
        label=room["label"]
        mask=np.zeros_like(canvas)
        poly=px(room["polygon"])
        if len(poly)<3:continue
        cv2.fillPoly(mask,[poly],1)
        places=list(TYPES.get(label,()))
        if label=="LIVING":
            places=list(TYPES["KITCHEN"][:3])+places
        if label=="BEDROOM":
            places+=["wardrobe","wardrobe"]
        if label=="BATH":
            r.shuffle(places)
        left,top,bw,bh=cv2.boundingRect(poly)
        for kind in places:
            if len(result)>=64:break
            a,b=DIMS.get(kind,(1,1))
            w,h=max(6,round(unit*a*r.uniform(.9,1.12))),max(6,round(unit*b*r.uniform(.91,1.10)))
            q=r.randrange(4)
            if q%2:w,h=h,w
            if w>=bw or h>=bh:continue
            # Find rectangles fully inside this room, favouring contact with a wall.
            free=(mask[top:top+bh,left:left+bw] & (1-occupied[top:top+bh,left:left+bw]))
            cells=cv2.integral(free)
            nrows,ncols=h+1,w+1
            inside=(cells[nrows:,ncols:]-cells[:-nrows,ncols:]-cells[nrows:,:-ncols]+cells[:-nrows,:-ncols])
            good=inside==nrows*ncols
            if not good.any():continue
            if kind not in ("table","chair","coffee_table"):
                forward=np.roll(good,(1,-1,-1,1)[q],axis=q%2)
                border=good & ~forward
                if border.any():good=border
            possible=np.flatnonzero(good)
            y,x=divmod(int(r.choice(possible)),good.shape[1])
            y+=top
            x+=left
            add(kind,x,y,w,h,q)
            stamp=glyph(kind,w,h,q,r,pen)
            canvas[y:y+h+1,x:x+w+1]=stamp
            occupied[y:y+h+1,x:x+w+1]=1
            if r.random()<.12:
                token=r.choice(("600","12.5","W","2H","B","1","-","350"))
                cv2.putText(canvas,token,(x,y+int(.66*h)),0,r.uniform(.29,.55)*factor/2,75,1,cv2.LINE_AA)
        if r.random()<.87:
            word=r.choice((label,"KPH","OH","JK","MH","ET","14.6 m2","3.5 x 4.1"))
            cv2.putText(canvas,word,(left+bw//3,top+bh//2),0,r.uniform(.21,.45)*factor,55,pen,cv2.LINE_AA)
    for _ in range(r.randrange(1,9)):
        start=(r.randrange(n),r.randrange(n))
        end=(start[0]+r.randrange(-n//4,n//4),start[1]+r.randrange(-n//4,n//4))
        cv2.line(canvas,start,end,r.randint(127,227),r.randint(1,6),cv2.LINE_AA)
    for i in range(2):
        y=r.choice((r.randint(5,35),n-r.randint(5,35)))
        cv2.line(canvas,(n//8,y),(7*n//8,y),110,1)
        for j in (1,4,7):
            x=j*n//8
            cv2.line(canvas,(x-4,y+6),(x+4,y-6),75,2)
    page=cv2.resize(canvas,(SIDE,SIDE),interpolation=cv2.INTER_AREA)
    return cv2.cvtColor(degrade(page,seed),cv2.COLOR_GRAY2BGR),result


def prepare():
    cv2.setNumThreads(1)
    ROOT.mkdir(parents=True,exist_ok=True)
    if sha256((OLD/"train.jsonl").read_bytes()).hexdigest()!=FILES["train.jsonl"]:
        raise ValueError("ResPlan training source changed")
    table=json.loads((OLD/"bands-split.json").read_bytes())
    banned={r["id"] for r in json.loads((ML/"regression/public30/manifest.json").read_bytes())}
    banned.update(r["id"] for k in ("validation","holdout") for r in table[k])
    index=Index()
    for group,_,(digest,hashes) in references():
        index.add(group,digest,hashes,reference=True)
    for split in ("train","validation","test"):
        path=CACHE/"v14/multiscale/sheets"/(split+".jsonl")
        for line in path.read_bytes().splitlines():
            p=json.loads(line)
            index.add(p["group"],p["pixels"],[int(p["phash"],16)],reference=True)
    # All additional drawings come only from the established band TRAIN
    # partition. Never sample the band's validation or independent holdout.
    bands=np.load(OLD/"bands.npy",mmap_mode="r")
    records={o["id"]:o for o in table["train"]}
    pool=iter((OLD/"train.jsonl").read_bytes().splitlines())
    report=dict(source=URL,annotation_sha256=FILES["train.jsonl"],splits={},rejected=0)
    for split,n in COUNTS.items():
        counts=Counter()
        with (ROOT/(split+".jsonl")).open("wb") as f:
            i=0
            while i<n:
                gt=json.loads(next(pool))
                key=gt["id"]
                if key in banned or key not in records:continue
                row=records[key]
                source=255-bands[row["index"],0]
                if sha256(source.tobytes()).hexdigest()!=row["digest"]:
                    raise ValueError(key)
                raw,ph=fingerprints(cv2.cvtColor(source,cv2.COLOR_GRAY2BGR))
                if not index.add(key,raw,ph):
                    report["rejected"]+=1
                    continue
                seed=1500000+row["index"]
                page,objects=furnish(gt["gt"],seed)
                try:
                    check(objects)
                except AssertionError:
                    report["rejected"]+=1
                    continue
                digest,hashes=fingerprints(page)
                if not objects or not index.add("page/"+key,digest,hashes):
                    report["rejected"]+=1
                    continue
                path=key.replace("/","_")+".png"
                if not cv2.imwrite(str(ROOT/path),page):
                    raise IOError(path)
                obj=dict(group=key,source=raw,source_phash=f"{ph[0]:016x}",path=path,seed=seed,
                         style="scan",pixels=digest,phash=f"{hashes[0]:016x}",objects=objects)
                f.write((json.dumps(obj,separators=(",",":"))+"\n").encode())
                counts.update(o["kind"] for o in objects)
                i+=1
                if i%400==0:print(split,i,flush=True)
        report["splits"][split]=dict(count=n,instances=counts,sha256=sha256((ROOT/(split+".jsonl")).read_bytes()).hexdigest())
        print(split,n,sum(counts.values()),flush=True)
    (ROOT/"audit.json").write_text(json.dumps(report,indent=2))


def rows(split):
    audit=json.loads((ROOT/"audit.json").read_bytes())
    data=(ROOT/(split+".jsonl")).read_bytes()
    if sha256(data).hexdigest()!=audit["splits"][split]["sha256"]:
        raise ValueError("layout annotations changed")
    for line in data.splitlines():
        row=json.loads(line)
        im=cv2.imread(str(ROOT/row["path"]))
        if sha256(im.tobytes()).hexdigest()!=row["pixels"]:
            raise ValueError(row["group"])
        yield im,row


if __name__=="__main__":
    prepare()
