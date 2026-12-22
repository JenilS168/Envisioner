"""Train-only real scan crops, v15 hard negatives and procedural fixture variants."""
from collections import Counter
from hashlib import sha256
import json
import random
import cv2
import numpy as np
import torch

from build_unified import CACHE, ML, Index, fingerprints, references
from train_mixed import partitions, scan, KINDS as LEGACY
from unified_symbols import SheetNet, decode, pixels
from vector_pages import KINDS
from scan_pages import degrade

OUT=CACHE/"v16"
BASE=ML/"models/phase2/unified_v15.pt"
PARENT="89c25d024525a5b908b8fb59bcab1a6048a3f86808ff068543bd9ccb8b710ee4"
WET=("washer_dryer","bathtub","stove","fridge","toilet","sink")


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def source_index():
    """Check whole drawings before any crop, including the calibration partition."""
    index=Index()
    for key,_,(raw,hashes) in references():
        index.add(key,raw,hashes,reference=True)
    for folder in (CACHE/"v14/multiscale/sheets", CACHE/"v15/layouts"):
        for split in ("validation","test","train"):
            with (folder/(split+".jsonl")).open(encoding="utf8") as rows:
                for row in rows:
                    r=json.loads(row)
                    index.add(r["group"],r["pixels"],[int(r["phash"],16)],reference=True)
                    if "source" in r:
                        index.add(r["group"],r["source"],[int(r["source_phash"],16)],reference=True)
    split=partitions()
    sources={}
    for group in ("validation","train"):
        for row in split[group][1]:
            uid=row["label"]
            raster=CACHE/"window_study"/(row["key"]+".png")
            raw,ph=fingerprints(cv2.imread(str(raster)))
            if row["split"]!=group or not index.add(uid,raw,ph):
                raise ValueError("overlapping source "+uid)
            sources[uid]=dict(split=group,pixels=raw,svg=digest(raster.with_name(uid+".svg")))
    return sources


def variant(kind,r):
    """Render at high resolution so downsampling preserves thin rims and gaps."""
    img=np.full((96,96),255,np.uint8)
    color=r.randint(0,108)
    pen=r.randint(2,5)
    def line(a,b):
        cv2.line(img,a,b,color,pen,cv2.LINE_AA)
    def rect(x=2,y=2,u=93,v=93):
        cv2.rectangle(img,(x,y),(u,v),color,pen,cv2.LINE_AA)
    def oval(x,y,w,h):
        cv2.ellipse(img,(x,y),(w,h),0,0,360,color,pen,cv2.LINE_AA)
    def word(txt):
        f=cv2.FONT_HERSHEY_SIMPLEX
        size=min(1.5,76/cv2.getTextSize(txt,f,1,pen)[0][0])
        w,h=cv2.getTextSize(txt,f,size,pen)[0]
        cv2.putText(img,txt,((96-w)//2,(96+h)//2),f,size,color,pen,cv2.LINE_AA)
    if kind!="toilet" and (kind!="sink" or r.random()<.7):
        rect()
    style=r.randrange(4)
    if kind=="bathtub":
        if style==0:
            oval(48,48,39,41)
        else:
            for y in (18,73):
                cv2.ellipse(img,(48,y),(37,10 if y==18 else 15),0,180 if y==18 else 0,
                            360 if y==18 else 180,color,pen,cv2.LINE_AA)
            for x in (11,85):line((x,18),(x,73))
        oval(48,20,5,3)
        if style==2:line((48,2),(48,15))
    elif kind=="stove":
        for x,y in ((26,26),(70,26),(26,70),(70,70)):
            rad=r.randint(13,20)
            if style==0:
                line((x-9,y),(x+9,y))
                line((x,y-9),(x,y+9))
            else:
                oval(x,y,rad,rad)
                if style==1:oval(x,y,rad-7,rad-7)
        if style==3:line((3,88),(93,88))
    elif kind in ("fridge","washer_dryer"):
        if style==0:
            word(r.choice(("PK","WM","W/D","PP")) if kind=="washer_dryer" else r.choice(("REF","JK","F","FR")))
        elif style in (1,2):
            cv2.polylines(img,[np.int32([[4,87],[46,29],[46,67],[92,7]])],False,color,pen)
            if kind=="washer_dryer":
                for x in range(7,90,17):img[:,x:x+7][np.r_[0:7,89:96]]=255
                for y in range(7,90,17):img[y:y+7,np.r_[0:7,89:96]]=255
        elif kind=="washer_dryer":
            rect(4,3,91,19)
            oval(48,56,32,31)
            oval(48,56,23,23)
        else:
            line((48,3),(48,92))
            for x in (39,57):line((x,34),(x,62))
    elif kind=="toilet":
        rect(9,2,86,24)
        oval(48,57,37,36)
        if style!=1:oval(48,59,25,24)
        if style==2:line((20,30),(76,30))
    else:
        oval(48,50,40,35)
        if style==0:oval(48,50,31,28)
        oval(48,40,5,6)
        if style!=2:line((48,2),(48,29))
    return img


def label(kind,x,y,w,h,q):
    return dict(kind=kind,angle=q*90,negative=False,
                polygon=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]])


def packs(n):
    r=random.Random(1634)
    for j in range(n):
        img=np.full((320,320),255,np.uint8)
        boxes=[]
        for y in range(10,295,61):
            for x in range(9,293,60):
                x0,y0=x+r.randrange(9),y+r.randrange(8)
                ink=r.randint(10,120)
                if r.random()<.35:
                    # Negative tiles include break lines, ticks, labels and corner hatches.
                    gap=r.randint(3,8)
                    mode=r.randrange(4)
                    if mode==0:
                        cv2.putText(img,r.choice(("DN","12.5","KPH","600","BR")),(x0,y0+22),0,.4,ink,1)
                    for i in range(0,34,gap):
                        if mode==1:cv2.line(img,(x0+i,y0),(x0+i,y0+26),ink,1)
                        if mode==2:cv2.line(img,(x0+i,y0),(x0,y0+i),ink,1)
                        if mode==3:cv2.line(img,(x0+i,y0+12),(x0+i+4,y0+6),ink,1)
                    if mode==3:cv2.line(img,(x0,y0+9),(x0+36,y0+9),ink,1)
                    continue
                k=r.choice(WET)
                w=r.randint(9,21)
                h=round(w*dict(bathtub=2,toilet=1.4,sink=.85).get(k,1))
                q=r.randrange(4)
                if q%2:w,h=h,w
                tile=cv2.resize(np.rot90(variant(k,r),-q),(w,h),interpolation=cv2.INTER_AREA)
                img[y0:y0+h,x0:x0+w]=tile
                boxes.append(label(k,x0,y0,w,h,q))
                if r.random()<.65:cv2.line(img,(x0-3,y0-1),(x0-3,y0+h+2),ink,r.randint(1,4))
        yield degrade(img,j+160000),boxes


def load_train(row):
    img=cv2.imread(str(CACHE/"window_study"/(row["key"]+".png")),0)
    boxes=scan(row)[1]
    return img,boxes


def resize(img,longest):
    s=longest/max(img.shape)
    page=cv2.resize(img,tuple(round(v*s) for v in img.shape[::-1]),interpolation=cv2.INTER_AREA)
    return cv2.addWeighted(page,.65,cv2.dilate(page,np.ones((3,3),np.uint8)),.35,0)


@torch.inference_mode()
def mine(model,img,boxes):
    page=resize(img,448)
    buf=np.zeros((448,448),np.uint8)
    buf[:len(page),:page.shape[1]]=pixels(page)
    found=decode(model(torch.from_numpy(buf)[None,None].float()/255),KINDS,.14)[0]
    hits=[]
    for p in found:
        if p["kind"] not in LEGACY[6:]:continue
        x,y=p["cx"]/1.4,p["cy"]/1.4
        if not any(abs(x-u)<w*.75+3 and abs(y-v)<h*.75+3 for _,u,v,w,h in boxes):
            hits.append((x,y))
    return hits[:16]


def crops(img,boxes,hits,n,r):
    rare=[(x,y) for k,x,y,*_ in boxes if LEGACY[int(k)] in WET]
    for i in range(n):
        side=r.choice((320,384,416,448,448,480,512,576))
        page=resize(img,side)
        scale=side/320
        anchors=hits if i%2 and hits else rare
        x,y=r.choice(anchors or [(160,160)])
        left,top=[int(np.clip(v*scale-r.randint(65,255),min(0,size-320),max(0,size-320)))
                  for v,size in zip((x,y),page.shape[::-1])]
        patch=cv2.warpAffine(page,np.float32([[1,0,-left],[0,1,-top]]),(320,320),borderValue=255)
        q=r.randrange(4)
        targets=[]
        for k,u,v,w,h in boxes:
            x,y=u*scale-left,v*scale-top
            w,h=w*scale,h*scale
            for _ in range(q):
                x,y=320-y,x
                w,h=h,w
            if min(x-w/2,y-h/2,320-x-w/2,320-y-h/2)<0:continue
            targets.append(label(LEGACY[int(k)],x-w/2,y-h/2,w,h,0))
        if targets:
            yield np.ascontiguousarray(np.rot90(patch,-q)),targets


def prepare(dry=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(1)
    OUT.mkdir(exist_ok=True,parents=True)
    if digest(BASE)!=PARENT:raise ValueError("changed parent")
    sources=source_index()
    print("Verified",len(sources),"unique scans",flush=True)
    net=SheetNet(len(KINDS)).eval()
    net.load_state_dict(torch.load(BASE,map_location="cpu",weights_only=True)["state"])
    images=[]
    annotations=[]
    index=Index()
    # Also exclude near-duplicate tiles of reserved full pages.
    for key,_,(raw,h) in references():index.add(key,raw,h,reference=True)
    for row in partitions()["validation"][1]:
        img=cv2.imread(str(CACHE/"window_study"/(row["key"]+".png")))
        index.add(row["label"],*fingerprints(img),reference=True)
    def collect(group,items):
        for img,boxes in items:
            raw,ph=fingerprints(cv2.cvtColor(img,cv2.COLOR_GRAY2BGR))
            if not index.add(group+str(len(images)),raw,ph):continue
            images.append(img)
            annotations.append(dict(group=group,objects=boxes,pixels=raw))
    r=random.Random(161616)
    for row in partitions()["train"][1]:
        img,boxes=load_train(row)
        hits=mine(net,img,boxes)
        sources[row["label"]]["mined"]=len(hits)
        collect(row["label"],crops(img,boxes,hits,40,r))
    real=len(images)
    collect("pack",packs(800))
    print("Prepared",real,len(images)-real,"tiles, mined",sum(q.get("mined",0) for q in sources.values()))
    np.save(OUT/"tiles.npy",np.stack(images))
    (OUT/"tiles.json").write_text(json.dumps(dict(sources=sources,real=real,tiles=annotations),
                                            default=float,separators=(",",":")))


if __name__=="__main__":
    prepare()
