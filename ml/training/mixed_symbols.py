"""Train-only plan symbols, with independent CAD and scan partitions."""
from pathlib import Path
import re
from xml.etree import ElementTree as ET

import cv2
import numpy as np
from PIL import Image

from train_cad_furniture import CACHE, plan_input

KINDS = ["bed","sofa","chair","table","tv_console","nightstand","wardrobe","washer_dryer",
         "sink","bathtub","toilet","stove","fridge","shower"]
SVG_KINDS = {"Closet":"wardrobe","CoatCloset":"wardrobe","Refrigerator":"fridge","Sink":"sink",
             "RoundSink":"sink","DoubleSink":"sink","IntegratedStove":"stove","Toilet":"toilet",
             "Bathtub":"bathtub","ShowerCab":"shower","WashingMachine":"washer_dryer"}


def scan(row):
    path=CACHE/"window_study"
    with Image.open(path/(row["key"]+".png")) as page:
        im,scale=plan_input(page)
    root=ET.parse(path/(row["label"]+".svg")).getroot()
    boxes=[]
    def visit(node,tx):
        if "transform" in node.attrib:
            match=re.fullmatch(r"matrix\((.*)\)",node.get("transform"))
            if not match:
                return
            a,b,c,d,e,f=map(float,re.split("[, ]+",match[1].strip()))
            tx=tx@np.array([[a,c,e],[b,d,f],[0,0,1.]])
        cls=node.get("class","")
        if cls.startswith("FixedFurniture ") and cls.split()[-1] in SVG_KINDS:
            poly=node.find("./{*}g[@class='BoundaryPolygon']/{*}polygon")
            if poly is not None:
                pts=np.fromstring(poly.get("points").replace(","," "),sep=" ").reshape(-1,2)
                if len(pts):
                    points=(pts@tx[:2,:2].T+tx[:2,2])*scale
                    lo,hi=points.min(0),points.max(0)
                    if min(hi-lo)>3 and (lo>=0).all() and (hi<=320).all():
                        boxes.append([KINDS.index(SVG_KINDS[cls.split()[-1]]),*((lo+hi)/2),*(hi-lo)])
        for child in node:
            visit(child,tx)
    visit(root,np.eye(3))
    return im,np.asarray(boxes,dtype=np.float32).reshape(-1,5)


def decorate(gray,rng):
    # Colour tints, local shading, and scan artefacts are converted to the
    # same luminance input as production. No change in label coordinates.
    view=gray.copy()
    style=rng.randrange(5)
    if style==0:
        return view
    if style==1:
        view=cv2.GaussianBlur(view,(3,3),.6)
    generator=np.random.default_rng(rng.randrange(1<<31))
    if style<=2:
        view=np.clip(view.astype(np.int16)+generator.normal(0,rng.uniform(1,10),view.shape),0,255)
    else:
        palette=np.float32([[rng.uniform(.64,1.) for _ in range(4)] for _ in range(4)])
        tint=cv2.resize(palette,gray.shape[::-1],interpolation=cv2.INTER_LINEAR)
        grain=generator.normal(0,4,(gray.shape[0],1))
        view=(view.astype(np.float32)*.78+ rng.uniform(5,48))*tint+grain
    return np.clip(view,0,255).astype(np.uint8)


def symbol(kind,rng):
    fg=rng.randint(0,125)
    fill=rng.choice([255,255,248,rng.randint(160,235)])
    im=np.full((80,80),fill,np.uint8)
    pen=rng.choice([1,2,3,3,4])
    def rect(x,y,u,v,color=fg,thickness=pen):
        cv2.rectangle(im,(x,y),(u,v),color,thickness,cv2.LINE_AA)
    def line(x,y,u,v):
        cv2.line(im,(x,y),(u,v),fg,pen,cv2.LINE_AA)
    def oval(x,y,w,h):
        cv2.ellipse(im,(x,y),(w,h),0,0,360,fg,pen,cv2.LINE_AA)
    rect(2,2,77,77)
    if kind=="bed":
        count=rng.choice([1,2,2])
        for i in range(count):
            x=8+32*i
            rect(x,6,x+(27 if count==2 else 60),20)
        fold=rng.randint(22,34)
        line(3,fold,76,fold)
        if rng.random()<.65:
            line(3,fold+rng.randint(5,19),76,fold)
        if rng.random()<.4:
            rect(6,fold+4,73,74)
    elif kind=="sofa":
        line(4,17,76,17)
        for x in (8,71):
            line(x,17,x,76)
        for x in rng.choice([(29,50),(40,),(24,40,56)]):
            line(x,17,x,74)
        if rng.random()<.65:
            line(9,69,70,69)
    elif kind=="table":
        if rng.random()<.24:
            im.fill(255)
            oval(40,40,38,38)
        elif rng.random()<.45:
            rect(6,6,73,73)
        for y in (9,40,71):
            oval(12,y,6,5)
            oval(68,y,6,5)
    elif kind=="chair":
        rect(6,7,73,23)
        rect(10,26,69,72)
    elif kind=="wardrobe":
        for x in rng.choice([(40,),(26,53)]):
            line(x,3,x,76)
        line(3,4,76,75)
        line(3,75,76,4)
    elif kind=="stove":
        for x in (21,58):
            for y in (21,58):
                r=rng.randint(10,16)
                oval(x,y,r,r)
                if rng.random()<.5:
                    oval(x,y,6,6)
    elif kind=="fridge":
        line(4,67,76,67)
        cv2.putText(im,rng.choice(["R","F"]),(21,55),cv2.FONT_HERSHEY_SIMPLEX,1.6,fg,pen,cv2.LINE_AA)
    elif kind=="shower":
        line(2,2,77,77)
        line(2,77,77,2)
        oval(40,40,5,5)
    elif kind=="toilet":
        im.fill(255)
        rect(4,2,75,21)
        oval(40,49,29,28)
        oval(40,51,19,19)
    else:
        oval(40,42,31,30)
        oval(40,24,4,4)
        if kind=="sink":
            line(40,4,40,20)
        elif rng.random()<.7:
            rect(7,7,72,72)
    return im


def drawing(rng):
    page=np.full((320,320),255,np.uint8)
    boxes=[]
    panels=[10,110,210,310]
    for p in panels:
        cv2.line(page,(10,p),(310,p),rng.randint(0,120),rng.randint(2,5))
        cv2.line(page,(p,10),(p,310),rng.randint(0,120),rng.randint(2,5))
    for x in panels[:-1]:
        for y in panels[:-1]:
            kind=rng.choice(["bed","bed","sofa","sofa","chair","table","wardrobe","sink",
                             "toilet","bathtub","shower","fridge","stove",None,None])
            if not kind:
                cv2.ellipse(page,(x+4,y+4),(28,28),0,0,90,70,1)
                for i in range(6):
                    cv2.line(page,(x+48,y+12+i*6),(x+76,y+12+i*6),95,1)
            else:
                w,h={"bed":(42,48),"sofa":(52,22),"chair":(16,16),"wardrobe":(54,18),
                     "bathtub":(22,46),"toilet":(14,24),"table":(32,46)}.get(kind,(21,21))
                z=rng.uniform(.58,1.38)
                w,h=round(w*z),round(h*z)
                patch=np.rot90(symbol(kind,rng),rng.randrange(4))
                if rng.random()<.5:
                    patch=patch.T
                # Keep the seat row and headboard aligned with the long axis.
                if kind in ("bed","sofa","wardrobe","bathtub","toilet"):
                    patch=symbol(kind,rng)
                    if rng.random()<.5:
                        patch=patch.T
                        w,h=h,w
                l=x+rng.randint(3,97-w)
                t=y+rng.randint(3,97-h)
                page[t:t+h,l:l+w]=cv2.resize(patch,(w,h),interpolation=cv2.INTER_AREA)
                boxes.append([KINDS.index(kind),l+w/2,t+h/2,w,h])
            if rng.random()<.6:
                cv2.putText(page,rng.choice(["BED","WC","12' x 8'","D","Kitchen","Hall","0"]),
                            (x+16,y+85),0,rng.uniform(.22,.36),35,1,cv2.LINE_AA)
    return decorate(page,rng),np.asarray(boxes,dtype=np.float32).reshape(-1,5)
