"""Recognize printed labels and match explicit dimensions to nearby ruled spans."""
import re
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOMS = {"BEDROOM":"Bedroom", "KITCHEN":"Kitchen", "BATH":"Bath", "BATHROOM":"Bath",
         "LIVING":"Living Room", "DINING":"Dining Room", "BALCONY":"Balcony",
         "GARAGE":"Garage", "FOYER":"Foyer", "PORCH":"Porch",
         "KEITTIÖ":"Kitchen","KEITTIO":"Kitchen","MAKUUHUONE":"Bedroom",
         "KPH":"Bathroom","PARVEKE":"Balcony"}
DATA = Path(__file__).with_name("ocrdata")
SYMBOL_TEXT = {"JK":"fridge","JK/PK":"fridge","PPK":"washer_dryer","AMME":"bathtub",
               "REF":"fridge","REFRIGERATOR":"fridge","FRIDGE":"fridge","W/D":"washer_dryer",
               "WASHER":"washer_dryer","DRYER":"washer_dryer","DESK":"desk","PIANO":"piano",
               "DRESSER":"dresser","WARDROBE":"wardrobe","RUG":"rug","STOVE":"stove",
               "TV":"tv_console","ISLAND":"kitchen_island","BOOKCASE":"bookshelf"}


def metres(text):
    value = text.lower().replace("′","'").replace("’","'").replace("″",'"').strip()
    imperial = re.fullmatch(r"(\d{1,3})'(?:(?:\s*-?\s*)(\d{1,2})\s*\x22?)?",value)
    if imperial:
        feet, inches = imperial.groups()
        if int(inches or 0) >= 12:
            return None
        return round(int(feet)*.3048 + int(inches or 0)*.0254, 5)
    metric = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*(mm|cm|m)", value)
    if metric:
        return float(metric[1].replace(",",".")) / {"mm":1000,"cm":100,"m":1}[metric[2]]
    if re.fullmatch(r"[1-9]\d{3,4}",value):
        return int(value)/1000
    return None


def horizontal_span(gray, box):
    # Require a ruled line which crosses the label's horizontal centre and
    # terminates at two printed ticks. Room-size text alone has no endpoints.
    x,y,w,h = box
    cx = x+w//2
    radius = min(gray.shape[1],max(12*w,gray.shape[1]//2,150))
    left,right = max(0,cx-radius),min(gray.shape[1],cx+radius)
    top,bottom = max(0,y-3*h),min(gray.shape[0],y+4*h)
    ink = (gray[top:bottom,left:right]<165).astype(np.uint8)
    if min(ink.shape)<3:
        return None
    rows = cv2.morphologyEx(ink,cv2.MORPH_OPEN,np.ones((1,max(14,w)),np.uint8))
    candidates = []
    for contour in cv2.findContours(rows,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
        a,b,width,height = cv2.boundingRect(contour)
        if width < 1.5*w or not a+2 < cx-left < a+width-2 or height>max(4,h//3):
            continue
        row = b+height//2
        # Dimension chains share a continuous rule. Locate the actual pair
        # of cross-ticks enclosing this label, including diagonal tick slashes.
        depth = max(3,min(18,round(h*.20)))
        above = ink[max(0,b-depth):b]
        below = ink[b+height:b+height+depth]
        if min(len(above),len(below))<3:
            continue
        spread = np.ones((1,max(5,depth*2+1)),np.uint8)
        def crosses(band):
            return cv2.dilate(band,spread).mean(0)>=.70
        hits = np.flatnonzero(crosses(above)&crosses(below))
        hits = hits[(hits>=a-2)&(hits<=a+width+1)]
        if not hits.size:
            continue
        ticks = [round(np.median(group)) for group in np.split(hits,np.flatnonzero(np.diff(hits)>1)+1)
                 if len(group)<=4*depth+4]
        starts = [t for t in ticks if t<x-left]
        ends = [t for t in ticks if t>x+w-left]
        if starts and ends and min(ends)-max(starts)>=1.5*w:
            distance = abs(top+row-y-h/2)
            if distance<=2.25*h:
                candidates.append((distance,max(starts)+left,min(ends)+left,top+row))
    if candidates:
        _,a,b,row = min(candidates)
        return dict(x1=a,y1=row,x2=b,y2=row)


ROOMS.update({
    "LIVINGROOM":"Living Room","DININGROOM":"Dining Room","DININGAREA":"Dining Area",
    "MASTERBEDROOM":"Master Bedroom","PRIMARYBEDROOM":"Primary Bedroom",
    "POWDERROOM":"Powder Room","POUDERROOM":"Powder Room","HALL":"Hall","HALLWAY":"Hallway",
    "WC":"WC","STUDY":"Study","OFFICE":"Office","UTILITY":"Utility","LAUNDRY":"Laundry",
    "PANTRY":"Pantry","VERANDA":"Veranda","VERANDAH":"Veranda","TERRACE":"Terrace",
    "MH":"Bedroom","OH":"Living Room","ET":"Foyer","K+RT":"Kitchen / Dining Room",
    "KHH":"Utility","TERASSI":"Terrace","SAUNA":"Sauna","PH":"Bath","VAR":"Storage",
    "UTILITYROOM":"Utility","LAUNDRYROOM":"Laundry",
})


def dimension_span(gray,box,vertical=False):
    x,y,w,h = box
    if vertical or h>w*1.35:
        line = horizontal_span(gray.T,(y,x,h,w))
        if line:
            return dict(x1=line["y1"],y1=line["x1"],x2=line["y2"],y2=line["x2"])
        if vertical:
            return None
    return horizontal_span(gray,box)


def phrases(words):
    """Merge only spatial neighbours, never the last word in a different room."""
    i = 0
    while i<len(words):
        word,conf,a,b,c,d = words[i]
        token = word.upper().strip(".,:")
        for j in (3,2):
            group = words[i:i+j]
            if len(group)!=j:
                continue
            together = "".join(v[0].upper().strip(".,:") for v in group)
            if together not in ROOMS and metres(together) is None:
                continue
            if all(-1<=q[2]-p[4]<=1.55*(d-b) and abs(q[3]+q[5]-b-d)<=(d-b)
                   for p,q in zip(group,group[1:])):
                word,token = "".join(p[0] for p in group),together
                conf = min(p[1] for p in group)
                c = group[-1][4]
                i += j-1
                break
        if (i+1<len(words) and words[i+1][0].upper()=="WIDE" and
                0<=words[i+1][2]-c<2*(d-b) and abs(words[i+1][3]-b)<d-b):
            i += 1
            continue
        yield word,re.sub(r"^(MH|OH|WC)\d{1,2}$",r"\1",token),conf,a,b,c,d
        i += 1


def ocr_tiles(view):
    h,w = view.shape
    for y in range(0,h,1024):
        for x in range(0,w,1024):
            left,top = max(0,x-80),max(0,y-80)
            tile = view[top:y+1104,left:x+1104]
            if tile.min()>225:
                continue
            yield tile,left,top,0
            # Local background compensation for shaded/hatch-filled plans.
            # Avoid repeating the entire large-plan recognition pass.
            small = tile[::4,::4]
            if max(h,w)<=1150 and min(tile.shape)>64 and ((small>45)&(small<225)).mean()>.014:
                yield cv2.adaptiveThreshold(tile,255,cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                             cv2.THRESH_BINARY,29,15),left,top,0
    margin = min(420,max(1,round(w*.21)))
    for left in (0,w-margin):
        strip = view[:,left:left+margin]
        lines = cv2.morphologyEx((strip<165).astype(np.uint8),cv2.MORPH_OPEN,
                                 np.ones((max(28,h//14),1),np.uint8))
        long_thin = [(x,y,b,hgt) for x,y,b,hgt,_ in cv2.connectedComponentsWithStats(lines)[2][1:]
                     if hgt>max(35,h*.10) and b<=max(4,w//400)]
        if not long_thin:
            continue
        if max(h,w)>1250:
            # Only scan narrow strips next to long, thin exterior dimension
            # rules. Door jambs and filled walls should not trigger margin OCR.
            x0 = max(0,min(x for x,*_ in long_thin)-max(36,w//35))
            x1 = max(x+b for x,_,b,_ in long_thin)+max(36,w//35)
            strip = strip[:,x0:x1]
            left += x0
        for turn in (-1,1):
            yield np.rot90(strip,turn),left,0,turn


def stair_words(reader, view, stairs):
    """Give tiny direction legends at flight ends their own text line."""
    from tesserocr import PSM
    reader.SetPageSegMode(PSM.SINGLE_WORD)
    for item in stairs[:6]:
        if item.get("type","straight") not in ("straight","l_shape") or item.get("direction_verified"):
            continue
        width = item["width"]
        horizontal = item["rotation"]%180!=0
        for side in (-1,1):
            distance = side*(item["run"]/2+.33*width)
            x = item["cx"]+(distance if horizontal else 0)
            y = item["cy"]+(0 if horizontal else distance)
            votes = []
            for dy in (-.07,0,.07):
                left,right = round(x-.32*width),round(x+.32*width)
                top,bottom = round(y+width*(dy-.29)),round(y+width*(dy+.29))
                if left<0 or top<0 or right>view.shape[1] or bottom>view.shape[0]:
                    continue
                patch = view[top:bottom,left:right]
                if patch.size<40 or np.ptp(patch)<32:
                    continue
                if np.median(patch)<125:
                    patch=255-patch
                if np.ptp(patch)<115:
                    patch=cv2.normalize(patch,None,0,255,cv2.NORM_MINMAX)
                reader.SetImage(Image.fromarray(patch).resize((110,80)))
                word = reader.GetUTF8Text().strip().upper()
                if word in ("UP","DN","DOWN") and reader.MeanTextConf()>=45:
                    votes.append((word,reader.MeanTextConf()))
            if len(votes)>=2 and len(set(v[0] for v in votes))==1 and max(c for _,c in votes)>=60:
                yield votes[0][0],x,y


def margin_dimensions(reader, image, view):
    """Read a centred dimension outside a continuous, ticked exterior rule."""
    from tesserocr import PSM
    h,w = view.shape
    if min(h,w)<180:
        return
    reader.SetPageSegMode(PSM.SINGLE_LINE)
    for right in (False,True):
        # Include sheets centred on a square scan with wide paper margins.
        band = max(12,round(.21*w))
        page = view[:,::-1] if right else view
        ink = (page[:,:band]<197).astype(np.uint8)
        rule = cv2.morphologyEx(ink,cv2.MORPH_CLOSE,np.ones((max(3,h//120),1),np.uint8))
        runs = cv2.morphologyEx(rule,cv2.MORPH_OPEN,np.ones((h//3,1),np.uint8))
        candidates = sorted(cv2.boundingRect(c) for c in
                            cv2.findContours(runs,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0])
        for x,y,b,length in candidates:
            if x<10 or b>max(3,w//220) or length<.43*h or y<2 or y+length>=h-1:
                continue
            u = x+b//2
            reach = max(5,round(.012*w))
            if u+reach>=band:
                continue
            lo,hi = max(0,y-2*reach),min(h,y+length+2*reach)
            ticks = ink[lo:hi,u-reach:u+reach+1]
            # A tick must cross the line. One-sided wall returns don't qualify.
            span = max(3,round(reach*.55))
            cross = (ticks[:,:reach].sum(1)>=span)&(ticks[:,reach+1:].sum(1)>=span)
            rows = np.flatnonzero(cross)+lo
            if not rows.size:
                continue
            top,bottom = int(rows[0]),int(rows[-1])
            if max(abs(top-y),abs(bottom-y-length))>2*reach:
                continue
            # Use the middle of the tick rather than the outside of a thick line.
            ends = np.split(rows,np.where(np.diff(rows)>1)[0]+1)
            top,bottom = int(np.median(ends[0])),int(np.median(ends[-1]))
            if bottom-top<.4*h:
                continue
            # A ruled chain contains several labels and must be read separately.
            if np.any((rows>top+2*reach)&(rows<bottom-2*reach)):
                continue
            mid = (top+bottom)//2
            radius = min(length//3,max(30,round(.116*length)))
            depth = min(x,max(15,round(.062*length)))
            strip = page[mid-radius:mid+radius,x-depth:x]
            if strip.size==0 or (strip<175).mean()>.16 or (strip<135).sum()<8:
                continue
            left = w-x if right else x-depth
            crop = image.crop((left,mid-radius,left+depth,mid+radius)).convert("RGB")
            rgb = np.asarray(crop)
            # Suppress coloured drafting frames while retaining black figures.
            votes = []
            views=[(rgb.max(2),130),(rgb[:,:,1],130),(rgb[:,:,2],130)]
            if np.array_equal(rgb[:,:,0],rgb[:,:,1]) and np.array_equal(rgb[:,:,0],rgb[:,:,2]):
                # RGB copies of a grayscale scan are not independent votes.
                # Crop to the centred digits at multiple ink thresholds so a
                # faint enclosing label frame doesn't become a digit.
                views=[]
                source=rgb[:,:,0]
                for level,pad in ((135,2),(155,2),(170,3)):
                    a,b,c,d=cv2.boundingRect((source<level).astype(np.uint8))
                    if not (c>=4 and 1.6*c<d<8*c and abs(b+d/2-radius)<.2*radius):
                        continue
                    patch=source[max(0,b-pad):b+d+pad,max(0,a-pad):a+c+pad]
                    if not any(np.array_equal(patch,prev) for prev,_ in views):
                        views.append((patch,100))
            for turn in (-1,1):
                for source,height in views:
                    rotated = Image.fromarray(np.rot90(source,turn))
                    reader.SetImage(rotated.resize((int(height*rotated.width/rotated.height) if height==100
                                                    else round(height*rotated.width/rotated.height),height)))
                    token = reader.GetUTF8Text().strip().replace(" ","").strip("(){}[]")
                    # The very small prime before the dash can vanish. Require
                    # the inch suffix and agreement of both contrast views.
                    token = token.replace("°-","'-").replace("-O","-0").replace("”",'"')
                    if "-" in token and token.endswith("°"):
                        token = token[:-1]+'"'
                    token = re.sub(r'^(\d{1,2})-(\d{1,2}")$',r"\1'-\2",token)
                    value = metres(token)
                    if value and .5<=value<=100:
                        votes.append((value,token,reader.MeanTextConf()))
                if len(votes)>=2 and len({p[0] for p in votes})==1 and max(p[2] for p in votes)>=55:
                    value,token,confidence = max(votes,key=lambda p:p[2])
                    col = w-1-u if right else u
                    yield dict(text=token,refLine=dict(x1=col,y1=top,x2=col,y2=bottom),
                               refLengthMeters=value,confidence=round(confidence/100,3))
                    break
                votes.clear()
            break


def room_dimensions(words,walls):
    """A dimension pair must independently agree on scale across both wall spans."""
    if not walls:
        return
    for i,(word,conf,x,y,u,v) in enumerate(words):
        if not word[:1].isdigit() or conf<35 or v<=y:
            continue
        text=word
        for j in range(i,min(i+7,len(words))):
            if j>i:
                token,score,a,b,c,d=words[j]
                if score<30 or not -2<=a-u<=2*(v-y) or abs((b+d)-(v+y))>v-y:
                    break
                text+=token
                u=c
                conf=min(conf,score)
            parts=re.split("[xX×]",text.replace("”",'"').replace("–","-"))
            if len(parts)!=2 or not parts[1]:
                continue
            left,right=parts
            if right.lower().endswith("m") and re.fullmatch(r"\d+[.,]\d+",left):
                left+="m"
            width,height=metres(left),metres(right)
            if not width or not height or not 1<=min(width,height)<=max(width,height)<=30:
                continue
            cx,cy=(x+u)/2,(y+v)/2
            xs,ys=[],[]
            for w in walls:
                a,b,c,d=(w[k] for k in ("x1","y1","x2","y2"))
                if abs(a-c)<.08*abs(b-d) and min(b,d)-2<=cy<=max(b,d)+2:
                    xs.append((a+c)/2)
                if abs(b-d)<.08*abs(a-c) and min(a,c)-2<=cx<=max(a,c)+2:
                    ys.append((b+d)/2)
            a=max((z for z in xs if z<cx),default=None)
            c=min((z for z in xs if z>cx),default=None)
            b=max((z for z in ys if z<cy),default=None)
            d=min((z for z in ys if z>cy),default=None)
            if None in (a,b,c,d) or not (a<=x<u<=c and b<=y<v<=d):
                break
            if .89<=width*(d-b)/(height*(c-a))<=1.12:
                yield dict(text=text,refLine=dict(x1=a,y1=b,x2=c,y2=b),refLengthMeters=width,
                           confidence=round(min(.88,conf/100),3))
            break


def enlarged_print(image,gray):
    """Soft upsampled color sheets contain no extra strokes at tile resolution."""
    if max(image.size)<1250 or min(image.size)<400 or image.mode!="RGB":
        return False
    sample=np.asarray(image.resize((128,128),Image.Resampling.BILINEAR))
    if (np.ptp(sample,axis=2)>60).mean()<.05:
        return False
    edges=np.abs(np.diff(gray[::8].astype(np.int16),axis=1))
    return (edges>70).mean()<.002


def repeated_width(words,walls):
    """A width printed above the exterior and repeated in the sheet footer."""
    if not walls:
        return
    left=min(min(w["x1"],w["x2"]) for w in walls)
    right=max(max(w["x1"],w["x2"]) for w in walls)
    top=min(min(w["y1"],w["y2"]) for w in walls)
    bottom=max(max(w["y1"],w["y2"]) for w in walls)
    for text,q,x,y,u,v in words:
        if not (q>=50 and 0<=top-v<=2*(v-y) and abs((x+u-left-right)/2)<.2*(right-left)):
            continue
        length=metres(text)
        if not length or not 2<=length<=60:
            continue
        for i,(word,score,a,b,c,d) in enumerate(words):
            if b<=bottom or score<55:
                continue
            if i+1<len(words):
                nxt,conf,l,t,_,_=words[i+1]
                if -1<=l-c<d-b and abs(t-b)<.5*(d-b) and conf>=20 and nxt.startswith("-"):
                    word+=nxt
            if metres(word)==length:
                return dict(text=text,refLengthMeters=length,confidence=round(min(q,score)/100,3),
                            refLine=dict(x1=left,y1=top,x2=right,y2=top))


def module_dimension(words,openings):
    """Pair adjacent joinery callouts such as 10x21 M and 14x21 M.

    A construction module is 100 mm. Require an explicit M, two different
    widths on the same host, and agreement of the measured pixels per module.
    Ordinary room sizes, area labels and a single model number never qualify.
    """
    pairs=[]
    for i,(token,conf,x,y,u,v) in enumerate(words):
        match=re.fullmatch(r"(\d{1,2})[xX×](\d{2})(M?)",token)
        if not match or conf<80 or v<=y:
            continue
        w,h=map(int,match.groups()[:2])
        if not (6<=w<=35 and 10<=h<=30):
            continue
        unit=bool(match[3])
        if i+1<len(words):
            word,q,a,b,c,e=words[i+1]
            unit|=word=="M" and q>=75 and 0<=a-u<v-y and abs(b-y)<.5*(v-y)
        for item in openings:
            box=item["bbox_orig_px"]
            l,r=box["x1"],box["x2"]
            cy=(box["y1"]+box["y2"])/2
            if (r-l<3*(box["y2"]-box["y1"]) or abs(cy-(y+v)/2)>4.5*(v-y)
                    or abs((x+u-l-r)/2)>.24*(r-l)):
                continue
            for width,height,left,right,row,explicit,quality in pairs:
                if not (height==h and width!=w and (unit or explicit) and
                        abs(row-cy)<.10*(r-l) and max(l,left)>=min(r,right)-2 and
                        abs(l+r-left-right)<4*max(r-l,right-left)):
                    continue
                if abs((r-l)*width/((right-left)*w)-1)>.045:
                    continue
                if width>w:
                    l,r,cy,w=left,right,row,width
                return dict(text=f"{w}x{h} M",refLengthMeters=w/10,
                            confidence=round(min(.85,quality/100,conf/100),3),
                            refLine=dict(x1=l,y1=round(cy),x2=r,y2=round(cy)))
            pairs.append((w,h,l,r,cy,unit,conf))


def interrupted_rule(view, box, token, confidence, openings):
    """A vertical dimension split by a three-digit label. Infer cm only when
    at least two separate door spans independently support that reading.
    """
    if confidence<90 or not re.fullmatch(r"[1-9]\d{2}",token):
        return
    h,w=view.shape
    x,y,u,v=box
    font=u-x
    if font<5 or min(x,w-u)>.095*w or not 1.4*font<v-y<4*font:
        return
    mid=(y+v)//2
    if y<3*font or h-v<3*font:
        return
    ink=view[:,x:u]<210
    support=np.minimum(ink[y-3*font:y-2*font].mean(0),ink[v+2*font:v+3*font].mean(0))
    if not support.size or support.max()<.8:
        return
    col=x+int(np.rint(np.median(np.flatnonzero(support>=.8))))
    half=max(4,round(.7*font))
    if not half<=col<w-half:
        return
    strip=view[:,col-half:col+half+1]<210
    cross=(strip[:,:half].mean(1)>=.48)&(strip[:,half+1:].mean(1)>=.48)
    ticks=np.flatnonzero(cross)
    a=ticks[ticks<y-2*font]
    b=ticks[ticks>v+2*font]
    if not a.size or not b.size:
        return
    top,bottom=int(a[-1]),int(b[0])
    length=bottom-top
    if length<10*font or abs(mid-(top+bottom)/2)>.045*length:
        return
    if min(strip[top:y-2*font,half].mean(),strip[v+2*font:bottom,half].mean())<.78:
        return
    metres_per_px=int(token)/100/length
    spans=[]
    for o in openings:
        if o.get("type")!="door" or o.get("ambiguous"):
            continue
        p=o["bbox_orig_px"]
        dx,dy=p["x2"]-p["x1"],p["y2"]-p["y1"]
        if min(dx,dy)>0 and max(dx,dy)>3*min(dx,dy) and .68<=max(dx,dy)*metres_per_px<=1.12:
            spans.append((p["x1"],p["y1"]))
    if not any(np.hypot(a-c,b-d)*metres_per_px>1.2 for a,b in spans for c,d in spans):
        return
    return dict(text=token,refLine=dict(x1=col,y1=top,x2=col,y2=bottom),
                refLengthMeters=int(token)/100,confidence=.8)


def supported_number(token,confidence,line,openings):
    """Interpret short bare dimensions only with two independent door spans."""
    if confidence<85 or not re.fullmatch(r"[1-9]\d{2}",token):
        return None
    span=np.hypot(line["x2"]-line["x1"],line["y2"]-line["y1"])
    if span<50:
        return None
    lengths=[]
    for unit in (100,1000):
        length=int(token)/unit
        ppm=span/length
        evidence=[]
        for o in openings:
            b=o["bbox_orig_px"]
            dx,dy=b["x2"]-b["x1"],b["y2"]-b["y1"]
            if (o["type"]=="door" and not o.get("ambiguous") and max(dx,dy)>3*min(dx,dy)
                    and .68<=max(dx,dy)/ppm<=1.12):
                evidence.append((b["x1"],b["y1"]))
        if any(np.hypot(x-u,y-v)>1.2*ppm for x,y in evidence for u,v in evidence):
            lengths.append(length)
    return lengths[0] if len(lengths)==1 else None


def aligned_modules(reader,view,openings):
    """Read small module callouts above a row of windows missed by page OCR.

    Require three consistent widths in two sizes and at least one complete
    width × height token. A single number never establishes the unit.
    """
    from tesserocr import PSM
    boxes=[o["bbox_orig_px"] for o in openings if o["type"]=="window"]
    panes=[((b["x1"]+b["x2"])/2,b["y1"],b["x2"]-b["x1"]) for b in boxes
           if b["x2"]-b["x1"]>max(40,1.8*(b["y2"]-b["y1"])) and b["y1"]>46]
    if len(panes)<3:
        return
    for _,y,_ in panes:
        row=sorted(p for p in panes if abs(p[1]-y)<12)
        if not (3<=len(row)<=10 and max(t[2] for t in row)>1.4*min(t[2] for t in row)):
            continue
        reader.SetPageSegMode(PSM.SINGLE_LINE)
        reader.SetVariable("tessedit_char_whitelist","0123456789Xx")
        def recognize(im):
            fine=cv2.resize(im,None,fx=4,fy=4,interpolation=cv2.INTER_CUBIC)
            reader.SetImage(Image.fromarray(cv2.copyMakeBorder(fine,10,10,10,10,cv2.BORDER_CONSTANT,value=255)))
            return reader.GetUTF8Text().strip().upper()
        hits=[]
        for cx,cy,span in row:
            left=max(0,round(cx-65))
            patch=view[max(0,round(cy-106)):round(cy-3),left:round(cx+65)]
            ink=cv2.dilate((patch<168).astype(np.uint8),np.ones((1,9),np.uint8))
            candidates=[(b,a,w,h) for a,b,w,h,_ in cv2.connectedComponentsWithStats(ink)[2][1:]
                        if 8<=h<=28 and 2.4*h<=w<=5.3*h and abs(a+w/2+left-cx)<h and b>0]
            for b,a,w,h in sorted(candidates)[:3]:
                mark=patch[b:b+h,a+4:a+w-4]
                s=recognize(mark)
                full=re.fullmatch(r"([6-9]|[12]\d)X(1\d|2\d)",s)
                if full:
                    hits.append((cx,cy,span,int(full[1]),s))
                else:
                    prefix=recognize(mark[:,:round(mark.shape[1]*(.28 if mark.shape[1]<3*h else .40))])
                    if re.fullmatch(r"[6-9]|[12]\d",prefix):
                        hits.append((cx,cy,span,int(prefix),None))
        for x,y,width,units,token in hits:
            if not token:
                continue
            agree={a:m for a,b,w,m,_ in hits if abs(w*units/(width*m)-1)<.09}
            if len(agree)>=3 and len(set(agree.values()))>=2:
                return dict(text=token+" M",refLengthMeters=units/10,confidence=.78,
                            refLine=dict(x1=round(x-width/2),y1=round(y),x2=round(x+width/2),y2=round(y)))
        break


def soft_monochrome(image,view):
    return (max(image.size)>=1500 and min(image.size)>=400 and
            np.percentile(view[::8,::8],.5)<100 and
            (np.abs(np.diff(view[::8].astype(np.int16),axis=1))>70).mean()<.002 and
            (image.mode=="L" or np.ptp(np.asarray(image.resize((64,64)).convert("RGB")),axis=2).max()<4))


def read_plan_text(image, include_symbols=False, stair_hints=None, stairs=(), gray=None, walls=(), openings=(),
                   *, normalize=None, shared_reader=None):
    from contextlib import nullcontext
    from tesserocr import PyTessBaseAPI, PSM, RIL
    labels, suggestions, symbols = [], {}, []
    view = np.asarray(image.convert("L")) if gray is None else gray
    # The HTTP worker already sampled image detail for the tile budget.
    if normalize is None:
        normalize=soft_monochrome(image,view) or enlarged_print(image,view)
    if normalize:
        size=tuple(round(n*640/max(image.size)) for n in image.size)
        small=image.resize(size,Image.Resampling.LANCZOS)
        sx,sy=image.width/small.width,image.height/small.height
        def scaled(row):
            return {k:v/(sx if k in ("cx","width","x1","x2") else sy)
                    if k in ("x1","x2","y1","y2","cx","cy","width","run") else v for k,v in row.items()}
        hints=[]
        result=read_plan_text(small,include_symbols,hints if stair_hints is not None else None,
                              list(map(scaled,stairs)),walls=list(map(scaled,walls)),
                              openings=[dict(o,bbox_orig_px=scaled(o["bbox_orig_px"])) for o in openings],
                              normalize=False,shared_reader=shared_reader)
        if stair_hints is not None:
            stair_hints.extend((t,x*sx,y*sy) for t,x,y in hints)
        for row in result[0]+(result[2] if include_symbols else []):
            for k,factor in (("cx",sx),("cy",sy),("width",sx),("height",sy)):
                if k in row:
                    row[k]*=factor
        for dim in result[1]:
            for k,value in dim["refLine"].items():
                dim["refLine"][k]=round(value*(sx if k.startswith("x") else sy))
        return result
    page_zoom = 4 if max(image.size)<=512 else 2 if max(image.size)<1250 else 1
    unrotated=[]
    with (nullcontext(shared_reader) if shared_reader is not None else
          PyTessBaseAPI(path=str(DATA),lang="eng",psm=PSM.SPARSE_TEXT)) as reader:
        if shared_reader is not None:
            reader.SetPageSegMode(PSM.SPARSE_TEXT)
            reader.ClearAdaptiveClassifier()
        seen=set()
        for tile,left,top,turn in ocr_tiles(view):
            # The dedicated margin reader below still handles exterior ticks.
            # Avoid repeating sparse-page OCR once the small sheet already
            # has room labels or a dense page has a verified reference.
            if turn and len(labels)>=3 and (suggestions or max(view.shape)<=680):
                continue
            # An adaptive copy is useful on weak print, but redundant after
            # multiple labels and two independent room dimensions are legible.
            if ((left,top,turn) in seen and not turn and len(labels)>=3 and
                    (max(view.shape)<=680 or len(suggestions)>=2 or not stairs and (view[::4,::4]<225).mean()>.26)):
                continue
            seen.add((left,top,turn))
            # Margin OCR reads the same long strip in two directions. Keep
            # full magnification on the body and the separate tick-label ROI.
            # Dense plans often print narrow utility/balcony names vertically.
            # Keep the full pitch for those small rotated glyphs.
            zoom=min(page_zoom,2) if turn and 3<=len(labels)<5 else page_zoom
            crop = Image.fromarray(np.ascontiguousarray(tile))
            if zoom>1:
                method = Image.Resampling.LANCZOS if zoom==4 else Image.Resampling.BICUBIC
                crop = crop.resize((crop.width*zoom,crop.height*zoom),method)
            reader.SetImage(crop)
            reader.Recognize()
            it = reader.GetIterator()
            if not it:
                continue
            words = []
            while True:
                if not it.Empty(RIL.WORD):
                    word = (it.GetUTF8Text(RIL.WORD) or "").strip()
                    words.append((word,it.Confidence(RIL.WORD),*(n//zoom for n in it.BoundingBox(RIL.WORD))))
                if not it.Next(RIL.WORD):
                    break
            if not turn:
                absolute=[(s,q,x+left,y+top,u+left,v+top) for s,q,x,y,u,v in words]
                unrotated.extend(absolute)
                for dim in room_dimensions(absolute,walls):
                    key=tuple(dim["refLine"].values())
                    if key not in suggestions or dim["confidence"]>suggestions[key]["confidence"]:
                        suggestions[key]=dim
            else:
                for token,q,x,y,u,v in words:
                    if turn==1:
                        box=(left+tile.shape[0]-v,x,left+tile.shape[0]-y,u)
                    else:
                        box=(left+y,tile.shape[1]-u,left+v,tile.shape[1]-x)
                    dim=interrupted_rule(view,box,token,q,openings)
                    if dim:
                        suggestions.setdefault(tuple(dim["refLine"].values()),dim)
            for word,token,conf,a,b,c,d in phrases(words):
                if conf<65 or a>=c or b>=d:
                    continue
                if turn==1:
                    a,b,c,d = tile.shape[0]-d,a,tile.shape[0]-b,c
                elif turn==-1:
                    a,b,c,d = b,tile.shape[1]-c,d,tile.shape[1]-a
                a,c,b,d = a+left,c+left,b+top,d+top
                cx,cy = (a+c)/2,(b+d)/2
                if token in ROOMS and (len(token)>2 or conf>=82):
                    if not any(abs(q["cx"]-cx)<.8*(c-a) and abs(q["cy"]-cy)<.8*(d-b)
                               for q in labels):
                        labels.append(dict(name=ROOMS[token],cx=cx,cy=cy,confidence=round(conf/100,3)))
                if stair_hints is not None and token in ("UP","DN","DOWN") and conf>=80:
                    stair_hints.append((token,cx,cy))
                if include_symbols and token in SYMBOL_TEXT and conf>=80:
                    symbols.append((SYMBOL_TEXT[token],a,b,c,d))
                length = metres(word)
                if not length and re.fullmatch(r"[1-9]\d{2}",word) and conf>=85:
                    ruled=dimension_span(view,(a,b,c-a,d-b),vertical=bool(turn))
                    if ruled:
                        length=supported_number(word,conf,ruled,openings)
                if length and .25<=length<=100:
                    line = dimension_span(view,(a,b,c-a,d-b),vertical=bool(turn))
                    if line:
                        key = tuple(line.values())
                        if key not in suggestions or conf/100>suggestions[key]["confidence"]:
                            suggestions[key] = dict(text=word,refLine=line,refLengthMeters=length,
                                                    confidence=round(conf/100,3))
        width=repeated_width(unrotated,walls)
        if width:
            suggestions.setdefault(tuple(width["refLine"].values()),width)
        if not suggestions:
            modular=module_dimension(unrotated,openings)
            if modular:
                suggestions[tuple(modular["refLine"].values())]=modular
        for suggestion in margin_dimensions(reader,image,view):
            suggestions[tuple(suggestion["refLine"].values())] = suggestion
        if stair_hints is not None and stairs:
            stair_hints.extend(stair_words(reader,view,stairs))
        if not suggestions and max(view.shape)>=900:
            suggestion=aligned_modules(reader,view,openings)
            if suggestion:
                suggestions[tuple(suggestion["refLine"].values())]=suggestion
    result = labels, sorted(suggestions.values(),key=lambda s:-s["confidence"])[:8]
    return (*result,framed_symbols(view,symbols)) if include_symbols else result


def framed_symbols(gray, tokens):
    result = []
    for kind,a,b,c,d in tokens:
        h,w = d-b,c-a
        rx,ry = min(180,max(30,w*4)),min(140,max(30,h*9))
        left,top = max(0,a-rx),max(0,b-ry)
        crop = gray[top:d+ry,left:c+rx]
        contours = cv2.findContours((crop<190).astype(np.uint8),cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]
        for contour in sorted(contours,key=cv2.contourArea):
            x,y,width,height = cv2.boundingRect(contour)
            if x==0 or y==0 or x+width>=crop.shape[1] or y+height>=crop.shape[0]:
                continue
            x,y = x+left,y+top
            if not (x<a and y<b and c<x+width and d<y+height and 1.8*w*h<=width*height<=32*w*h
                    and cv2.contourArea(contour)>=.72*width*height):
                continue
            result.append(dict(type=kind,cx=x+width/2,cy=y+height/2,width=width,height=height,
                               rotation=0 if width>=height else 90,evidence="printed_furniture_label",needs_review=True))
            break
    return result
