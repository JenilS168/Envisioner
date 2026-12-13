"""Recognize printed labels and match explicit dimensions to nearby ruled spans."""
import re
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOMS = {"BEDROOM":"Bedroom", "KITCHEN":"Kitchen", "BATH":"Bath", "BATHROOM":"Bath",
         "LIVING":"Living Room", "DINING":"Dining Room", "BALCONY":"Balcony",
         "GARAGE":"Garage", "FOYER":"Foyer", "PORCH":"Porch"}
DATA = Path(__file__).with_name("ocrdata")
SYMBOL_TEXT = {"REF":"fridge","REFRIGERATOR":"fridge","FRIDGE":"fridge","W/D":"washer_dryer",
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
    metric = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*(mm|m)", value)
    if metric:
        return float(metric[1].replace(",",".")) / (1000 if metric[2]=="mm" else 1)
    if re.fullmatch(r"[1-9]\d{3,4}",value):
        return int(value)/1000
    return None


def dimension_span(gray, box):
    # Require a ruled line which crosses the label's horizontal centre and
    # terminates at two printed ticks. Room-size text alone has no endpoints.
    x,y,w,h = box
    cx = x+w//2
    radius = min(1600,max(10*w,150))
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
        near = ink[max(0,row-h):row+h+1]
        def tick(pos):
            return near[:,max(0,pos-2):pos+3].any(1).sum() >= max(6,height+4)
        if tick(a) and tick(a+width-1):
            candidates.append((abs(top+row-y-h/2),a+left,a+left+width-1,top+row))
    if candidates:
        _,a,b,row = min(candidates)
        return dict(x1=a,y1=row,x2=b,y2=row)


def read_plan_text(image, include_symbols=False):
    from tesserocr import PyTessBaseAPI, PSM, RIL
    gray = image.convert("L")
    labels, suggestions, symbols = [], [], []
    # Work in source pixels on overlapping bands so large plans retain small
    # print. Retain only the words centred in each tile's own interior.
    view = np.asarray(gray)
    with PyTessBaseAPI(path=str(DATA),lang="eng",psm=PSM.SPARSE_TEXT) as reader:
        for y in range(0,image.height,1024):
            for x in range(0,image.width,1024):
                left,top = max(0,x-80),max(0,y-80)
                crop = gray.crop((left,top,min(image.width,x+1104),min(image.height,y+1104)))
                zoom = 4 if max(image.size)<=512 else 2 if max(image.size)<1000 else 1
                if zoom>1:
                    method = Image.Resampling.LANCZOS if zoom==4 else Image.Resampling.BICUBIC
                    crop = crop.resize((crop.width*zoom,crop.height*zoom),method)
                reader.SetImage(crop)
                reader.Recognize()
                it = reader.GetIterator()
                if not it:
                    continue
                previous_bed = None
                while True:
                    if not it.Empty(RIL.WORD):
                        word = (it.GetUTF8Text(RIL.WORD) or "").strip()
                        conf = it.Confidence(RIL.WORD)
                        a,b,c,d = it.BoundingBox(RIL.WORD)
                        a,c = left+a//zoom,left+c//zoom
                        b,d = top+b//zoom,top+d//zoom
                        cx,cy = (a+c)/2,(b+d)/2
                        token = word.strip(".,:").upper()
                        label = ROOMS.get(token)
                        if token=="ROOM" and previous_bed:
                            start,edge,mid,confidence = previous_bed
                            if 0<=a-edge<=1.5*(d-b) and abs(mid-cy)<=.4*(d-b):
                                label,cx,conf = "Bedroom",(start+c)/2,min(conf,confidence)
                        previous_bed = (a,c,cy,conf) if token=="BED" else None
                        if conf>=65 and x<=cx<x+1024 and y<=cy<y+1024:
                            if label:
                                labels.append(dict(name=label,cx=cx,cy=cy,confidence=round(conf/100,3)))
                            kind = SYMBOL_TEXT.get(word.upper().strip(".,:"))
                            if kind and conf>=80 and include_symbols:
                                symbols.append((kind,a,b,c,d))
                            length = metres(word)
                            if length and .25<=length<=100:
                                line = dimension_span(view,(a,b,c-a,d-b))
                                if line:
                                    suggestions.append(dict(text=word,refLine=line,refLengthMeters=length,
                                                            confidence=round(conf/100,3)))
                    if not it.Next(RIL.WORD):
                        break
    result = labels, sorted(suggestions,key=lambda s:-s["confidence"])[:8]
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
