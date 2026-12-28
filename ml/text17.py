"""Recognize aligned text strips in a bounded contact sheet per drawing."""
from functools import lru_cache
import math,re
import cv2
import numpy as np
from PIL import Image
from plan_text import (DATA, ROOMS, dimension_span, metres, supported_number, phrases, room_dimensions,
                       repeated_width,module_dimension,read_plan_text,soft_monochrome,enlarged_print,
                       aligned_modules,interrupted_rule,margin_dimensions)

@lru_cache(maxsize=1)
def recognizer():
    from tesserocr import PyTessBaseAPI,PSM
    # The production server processes one conversion at a time.
    return PyTessBaseAPI(path=str(DATA),lang="eng",psm=PSM.SPARSE_TEXT)

def strips(view,turns=(0,1,-1)):
    from tesserocr import RIL,PSM
    # Keep the coordinate map for every resized and rotated row.
    scale=min(1.,1700/max(view.shape))
    size=tuple(max(1,round(n*scale)) for n in view.shape[::-1])
    small=cv2.resize(view,size,interpolation=cv2.INTER_AREA) if scale<1 else view
    boxes=[]
    for turn in turns:
        plane=np.rot90(small,turn)
        ink=(plane<168).astype(np.uint8)
        components=cv2.connectedComponentsWithStats(ink)[2][1:]
        parts=np.zeros_like(ink)
        for x,y,w,h,n in components:
            if 6<=h<=39 and 1<=w<=2*h and .09*w*h<n and n>=8:
                parts[y:y+h,x:x+w]=1
        joined=cv2.dilate(parts,np.ones((2,12),np.uint8))
        for x,y,w,h,_ in cv2.connectedComponentsWithStats(joined)[2][1:]:
            if not (9<=h<=40 and max(32,2*h)<w<14*h):continue
            if turn and min(y,len(plane)-y)>.21*len(plane):continue
            priority=2*(min(y,len(plane)-y)<.16*len(plane))+min(1,w/90)-.25*abs(turn)
            boxes.append((priority,turn,max(0,x-2),max(0,y-3),w+4,h+6))
    if not boxes:return []
    atlas=np.full((8*46,3*354),255,np.uint8)
    placed=[]
    ordered=sorted(boxes,reverse=True)
    # An exterior dimension chain must not evict the room names from the atlas.
    body=[row for row in ordered if not row[1]][:14]
    for _,turn,x,y,w,h in (body+[row for row in ordered if row not in body])[:24]:
        plane=np.rot90(small,turn)
        cut=plane[y:y+h,x:x+w]
        z=min(33/h,337/w)
        u,v=354*(len(placed)%3)+6,46*(len(placed)//3)+5
        chip=cv2.resize(cut,None,fx=z,fy=z,interpolation=cv2.INTER_CUBIC)
        atlas[v:v+chip.shape[0],u:u+chip.shape[1]]=chip
        placed.append((turn,x,y,z,u,v))
    api=recognizer()
    api.SetPageSegMode(PSM.SPARSE_TEXT)
    api.ClearAdaptiveClassifier()
    api.SetImage(Image.fromarray(atlas))
    api.Recognize()
    it=api.GetIterator()
    rows=[[] for _ in placed]
    if it:
        while True:
            if not it.Empty(RIL.WORD):
                a,b,c,d=it.BoundingBox(RIL.WORD)
                j=a//354+3*(b//46)
                if j<len(placed) and (c-1)//354==a//354 and (d-1)//46==b//46:
                    turn,x,y,z,u,v=placed[j]
                    xy=[round((k+(t-o)/z)/scale) for k,t,o in ((x,a,u),(y,b,v),(x,c,u),(y,d,v))]
                    rows[j].append(((it.GetUTF8Text(RIL.WORD) or "").strip(),it.Confidence(RIL.WORD),*xy))
            if not it.Next(RIL.WORD):break
    return [(meta[0],row) for meta,row in zip(placed,rows) if row]

def aligned_dimensions(gray,walls,openings):
    """Rectify long oblique wall strips and map confirmed tick pairs back to the page."""
    eligible=[w for w in walls if w.get("length_px",0)>.19*max(gray.shape)
              and w.get("orientation")=="D"]
    for wall in sorted(eligible,key=lambda w:-w["length_px"])[:2]:
        start=np.array([wall["x1"],wall["y1"]],float)
        end=np.array([wall["x2"],wall["y2"]],float)
        if end[0]<start[0]:start,end=end,start
        length=np.linalg.norm(end-start)
        if length<90:continue
        axis=(end-start)/length
        if min(abs(axis))<.09:continue
        ratio=min(1.,1300/length)
        depth=min(128,max(38,round(length*ratio*.14)))
        basis=np.stack([axis,[-axis[1],axis[0]]],1)/ratio
        origin=start-basis@[depth,depth]
        crop=cv2.warpAffine(gray,np.column_stack([basis,origin]),(round(length*ratio)+2*depth,2*depth),
                            flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderValue=255)
        for _,words in strips(crop,(0,)):
            for word,_,conf,a,b,c,d in phrases(words):
                size=metres(word)
                if conf<80 or not size or not .25<=size<=100:continue
                line=dimension_span(crop,(a,b,c-a,d-b))
                if not line:continue
                pair=np.array([[line["x1"],line["y1"]],[line["x2"],line["y2"]]])@basis.T+origin
                if np.any(pair<0) or np.any(pair>=gray.shape[::-1]):continue
                ppm=np.linalg.norm(pair[1]-pair[0])/size
                widths=[o["host"]["width_orig_px"]/ppm for o in openings if o["type"]=="door" and "host" in o]
                good=sum(.68<w<1.18 for w in widths)
                if len(widths)>=3 and not good:continue
                yield dict(text=word,refLengthMeters=size,confidence=min(.99,conf/100+.04*(good>=2)),
                           refLine=dict(zip(("x1","y1","x2","y2"),np.rint(pair).astype(int).flatten().tolist())))

def compact_labels(view,reader):
    """Batch prominent horizontal words at a common glyph height."""
    from tesserocr import RIL,PSM
    glyphs=cv2.connectedComponentsWithStats((view<145).astype(np.uint8))[2][1:]
    parts=np.zeros_like(view)
    for x,y,w,h,n in glyphs:
        if 8<=h<=32 and 1<=w<=1.55*h and n>=max(9,.13*w*h):
            parts[y:y+h,x:x+w]=1
    joined=cv2.dilate(parts,np.ones((1,8),np.uint8))
    boxes=[]
    for x,y,w,h,_ in cv2.connectedComponentsWithStats(joined)[2][1:]:
        if not (11<=h<=32 and max(24,1.75*h)<w<12*h):continue
        boxes.append((h,x,y,w))
    boxes=sorted(boxes,reverse=True)[:12]
    if not boxes:return []
    atlas=np.full((64*((len(boxes)+1)//2),780),255,np.uint8)
    placed=[]
    for i,(h,x,y,w) in enumerate(boxes):
        a,b=max(0,x),max(0,y-2)
        chip=view[b:y+h+2,a:x+w]
        z=min(36/h,360/w)
        chip=cv2.resize(chip,None,fx=z,fy=z,interpolation=cv2.INTER_CUBIC)
        u,v=390*(i%2)+8,64*(i//2)+8
        atlas[v:v+len(chip),u:u+chip.shape[1]]=chip
        placed.append((x+w/2,y+h/2))
    reader.SetPageSegMode(PSM.SPARSE_TEXT)
    reader.ClearAdaptiveClassifier()
    reader.SetImage(Image.fromarray(atlas))
    reader.Recognize()
    it=reader.GetIterator()
    labels=[]
    if it:
        while True:
            if not it.Empty(RIL.WORD):
                a,b,c,d=it.BoundingBox(RIL.WORD)
                j=a//390+2*(b//64)
                word=(it.GetUTF8Text(RIL.WORD) or "").strip().upper()
                if (j<len(placed) and (c-1)//390==a//390 and (d-1)//64==b//64 and
                        word in ROOMS and it.Confidence(RIL.WORD)>=75):
                    x,y=placed[j]
                    labels.append(dict(name=ROOMS[word],cx=x,cy=y,confidence=round(it.Confidence(RIL.WORD)/100,3)))
            if not it.Next(RIL.WORD):break
    return labels

def compact_reference(image,gray,reader):
    """Use a verified marginal tick pair only on soft or compact sheets.

    Keep the high quality resampling on colored marginal rules. The central
    words need only luminance, already available from the model input.
    """
    if min(image.size)<180:return
    w,h=[round(n*640/max(image.size)) for n in image.size]
    if min(w,h)<180:return
    sx,sy=image.width/w,image.height/h
    if image.mode=="RGB" and max(image.size)>1200:
        small=Image.fromarray(cv2.resize(gray,(w,h),interpolation=cv2.INTER_AREA)).convert("RGB")
        band=round(w*.215)
        for x in (0,w-band):
            box=(x*sx,0,min(image.width,(x+band)*sx),image.height)
            small.paste(image.resize((band,h),Image.Resampling.LANCZOS,box),(x,0))
    else:
        small=image.resize((w,h),Image.Resampling.LANCZOS)
    view=np.asarray(small.convert("L"))
    dimensions=list(margin_dimensions(reader,small,view))
    if not dimensions:return
    labels=compact_labels(view,reader)
    if len(labels)<2:return
    for label in labels:
        label["cx"]*=sx
        label["cy"]*=sy
    for item in dimensions:
        item["refLine"]={k:round(v*(sx if k.startswith("x") else sy)) for k,v in item["refLine"].items()}
    return labels,dimensions[:8],[]


def _dim_metres(text):
    return metres(text.replace("”",'"').replace("“",'"').replace("’","'").replace("‘","'").replace("–","-"))


def paired_room_dimensions(words,walls):
    """Match co-linear dimension pairs whose small 'x' separator dropped in strip OCR.

    Enforces the exact same enclosing-wall aspect-ratio check as room_dimensions.
    """
    if not walls or len(words)<2:return []
    items=[]
    for word,conf,a,b,c,d in words:
        if conf<35 or d<=b:continue
        val=_dim_metres(word)
        if val and 1.0<=val<=30.0:
            items.append((word,val,conf,a,b,c,d))
    out=[]
    items.sort(key=lambda r:((r[4]+r[6])/2,r[3]))
    for i,(w1,v1,q1,a1,b1,c1,d1) in enumerate(items):
        h1=d1-b1
        cy1=(b1+d1)/2
        for w2,v2,q2,a2,b2,c2,d2 in items[i+1:]:
            h2=d2-b2
            cy2=(b2+d2)/2
            gap=a2-c1
            if abs(cy1-cy2)>max(h1,h2) or gap<-2 or gap>3.5*max(h1,h2):continue
            cx,cy=(a1+c2)/2,(cy1+cy2)/2
            xs,ys=[],[]
            for w in walls:
                x1,y1,x2,y2=(w[k] for k in ("x1","y1","x2","y2"))
                if abs(x1-x2)<.08*abs(y1-y2) and min(y1,y2)-2<=cy<=max(y1,y2)+2:
                    xs.append((x1+x2)/2)
                if abs(y1-y2)<.08*abs(x1-x2) and min(x1,x2)-2<=cx<=max(x1,x2)+2:
                    ys.append((y1+y2)/2)
            l=max((z for z in xs if z<cx),default=None)
            r=min((z for z in xs if z>cx),default=None)
            t=max((z for z in ys if z<cy),default=None)
            bt=min((z for z in ys if z>cy),default=None)
            if None in (l,r,t,bt) or not (l<=a1<c2<=r and t<=min(b1,b2)<max(d1,d2)<=bt):continue
            if .89<=v1*(bt-t)/(v2*(r-l))<=1.12:
                out.append(dict(text=f"{w1}x{w2}",refLine=dict(x1=l,y1=t,x2=r,y2=t),
                                refLengthMeters=v1,confidence=round(min(.86,min(q1,q2)/100),3)))
                break
    return out


def read(image,gray,walls,openings,*,require_stair_text=False):
    hints=[]
    # A previous diagram's module recognition sets a digits-only whitelist.
    api=recognizer()
    api.SetVariable("tessedit_char_whitelist","")
    soft=soft_monochrome(image,gray) or enlarged_print(image,gray)
    if max(gray.shape)<=720 or soft:
        if not require_stair_text:
            compact=compact_reference(image,gray,api)
            if compact:return compact
        # Fast batched path on compact sheets avoids 4x full-page Tesseract (>800ms).
        if not soft and max(gray.shape)<=720:
            up=cv2.resize(gray,None,fx=2.0,fy=2.0,interpolation=cv2.INTER_CUBIC)
            labels,dims,hints=[],[],[]
            flat=[]
            for turn,words in strips(up,(0,)):
                scaled=[(t,c,a//2,b//2,x//2,y//2) for t,c,a,b,x,y in words]
                flat.extend(scaled)
                for word,token,conf,a,b,c,d in phrases(words):
                    a,b,c,d=a//2,b//2,c//2,d//2
                    x,y=(a+c)/2,(b+d)/2
                    if token in ROOMS and conf>=67:
                        labels.append(dict(name=ROOMS[token],cx=x,cy=y,confidence=round(conf/100,3)))
                    if token in ("UP","DN","DOWN") and conf>=77:
                        hints.append((token,x,y))
                    length=_dim_metres(word)
                    if conf>=74 and length and .25<=length<100:
                        line=dimension_span(gray,(a,b,c-a,d-b),vertical=False)
                        if line:
                            dims.append(dict(text=word,refLine=line,refLengthMeters=length,confidence=min(.99,conf/100)))
            flat_sorted=sorted(flat,key=lambda r:(round((r[3]+r[5])/12),r[2]))
            dims.extend(room_dimensions(flat_sorted,walls))
            if not dims:
                dims.extend(paired_room_dimensions(flat_sorted,walls))
            if not dims:
                for dim in (repeated_width(flat_sorted,walls),module_dimension(flat_sorted,openings)):
                    if dim:dims.append(dim)
            if not dims:
                dims.extend(list(aligned_dimensions(gray,walls,openings))[:4])
            if labels or dims or not require_stair_text:
                return labels,sorted({tuple(d["refLine"].values()):d for d in dims}.values(),key=lambda d:-d["confidence"])[:8],hints
        labels,dims=read_plan_text(image,gray=gray,stair_hints=hints,walls=walls,openings=openings,
                                   normalize=soft,shared_reader=api)
        if not dims:dims=list(aligned_dimensions(gray,walls,openings))[:8]
        return labels,dims,hints
    labels=[]
    dims=[]
    flat=[]
    for turn,words in strips(gray):
        if not turn:
            flat.extend(words)
            dims.extend(room_dimensions(words,walls))
        for word,token,conf,a,b,c,d in phrases(words):
            if turn==1:a,b,c,d=gray.shape[1]-d,a,gray.shape[1]-b,c
            elif turn==-1:a,b,c,d=b,gray.shape[0]-c,d,gray.shape[0]-a
            x,y=(a+c)/2,(b+d)/2
            if token in ROOMS and conf>=67:
                labels.append(dict(name=ROOMS[token],cx=x,cy=y,confidence=round(conf/100,3)))
            if token in ("UP","DN","DOWN") and conf>=77:hints.append((token,x,y))
            if turn:
                partial=interrupted_rule(gray,(a,b,c,d),word,conf,openings)
                if partial:dims.append(partial)
            length=_dim_metres(word)
            if conf<74 or not (length or re.fullmatch(r"[1-9]\d{2}",word)):continue
            line=dimension_span(gray,(a,b,c-a,d-b),vertical=bool(turn))
            if not line:continue
            length=length or supported_number(word,conf,line,openings)
            if not length or not .25<=length<100:continue
            scale=math.hypot(line["x1"]-line["x2"],line["y1"]-line["y2"])/length
            widths=[o["host"]["width_orig_px"]/scale for o in openings if o["type"]=="door" and "host" in o]
            ok=sum(.68<w<1.18 for w in widths)
            if len(widths)>=3 and not ok:continue
            dims.append(dict(text=word,refLine=line,refLengthMeters=length,confidence=min(.99,conf/100+.04*(ok>=2))))
    flat_sorted=sorted(flat,key=lambda r:(round((r[3]+r[5])/12),r[2]))
    if not dims:
        dims.extend(paired_room_dimensions(flat_sorted,walls))
    for dim in (repeated_width(flat_sorted,walls),module_dimension(flat_sorted,openings)):
        if dim:dims.append(dim)
    if not dims and max(gray.shape)>=900:
        dim=aligned_modules(api,gray,openings)
        if dim:dims.append(dim)
    if not dims:dims.extend(aligned_dimensions(gray,walls,openings))
    unique={tuple(d["refLine"].values()):d for d in dims}
    return labels,sorted(unique.values(),key=lambda d:-d["confidence"])[:8],hints
