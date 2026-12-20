"""Original procedural symbol sheets. Coordinates in pixels, clockwise angle from local +x.
All drawing primitives are authored here. No tracing, model output or reference pixels.
"""
import math
import random

import numpy as np
import cv2

STYLES = ("cad", "scan", "shaded", "color", "inverted", "minimal")
SIDE = 320
FURNITURE = ("bed", "sofa", "armchair", "chair", "table", "coffee_table", "wardrobe",
             "kitchen_counter", "kitchen_island", "stove", "fridge", "sink", "toilet",
             "bathtub", "shower", "desk", "washer_dryer")
DOORS = ("swing", "double", "sliding", "pocket", "passage")
WINDOWS = ("single", "multi_bay", "recessed")
STAIRS = ("straight", "L", "U", "spiral")
NEG = ("hatching", "deck", "ticks", "north", "label", "cabinet")
KINDS = FURNITURE + DOORS + WINDOWS + STAIRS
# Approximate plan footprint at network input. Door boxes include the sweep.
SIZES = ((30,36),(38,15),(17,17),(11,10),(26,17),(20,12),(29,10),
         (40,10),(27,14),(12,12),(12,13),(12,9),(10,15),(15,30),(16,16),
         (25,14),(13,13),(18,18),(30,15),(30,5),(28,4),(18,5),
         (22,4),(34,5),(27,9),(43,17),(38,37),(36,32),(32,32))


def render(seed, style):
    r = random.Random(seed)
    noise = np.random.default_rng(seed)
    # Supersample thin plotting pens. Their integrated ink is often only
    # a fraction of one input pixel after resizing a plan to inference size.
    factor = r.choice((1,1,2,2,3))
    s = SIDE*factor
    im = np.full((s,s,3), 255, np.uint8)
    annotations = []
    ink = r.randint(0,90)
    wall = (ink,)*3
    line = (min(185,ink+r.randrange(0,100)),)*3
    thick = r.choice((1,1,1,2))
    if style in ("color","shaded"):
        wall = tuple(r.randrange(15,135) for _ in range(3))
        im[:] = tuple(r.randint(212,255) for _ in range(3))
    # Variable strip packing, including empty space, with independent room boundaries.
    gaps = [r.randint(46,66)*factor for _ in range(7)]
    y = r.randint(1,10)*factor
    sparse = style=="minimal" or r.random()<.15
    if factor>1:
        line=wall
    structural=r.randint(2,6)*factor
    for row in gaps:
        if y+row>s-1:
            break
        x = r.randint(1,16)*factor
        if r.random()<.7:
            cv2.line(im, (x,y), (s-6,y), wall, structural)
        while x+48*factor<s:
            col = min(s-x-1,r.randint(47,76)*factor)
            if r.random()<.35:
                cv2.line(im,(x,y),(x,y+row),wall,structural)
            if style=="color" and r.random()<.4:
                cv2.rectangle(im,(x+3,y+3),(x+col-3,y+row-3),tuple(r.randint(175,255) for _ in range(3)),-1)
            if r.random()>.08:
                k = r.choice(KINDS+NEG)
                if sparse and r.random()<.48:
                    k=r.choice(NEG)
                q = r.randrange(4)
                w,h = SIZES[KINDS.index(k)] if k in KINDS else (r.randrange(18,40),r.randrange(11,34))
                zoom = r.uniform(.64,1.6)*factor
                if q%2:
                    w,h=h,w
                w=min(col-7*factor,max(3*factor,round(w*zoom*r.uniform(.88,1.12))))
                h=min(row-7*factor,max(3*factor,round(h*zoom*r.uniform(.88,1.12))))
                left=x+r.randint(3*factor,col-w-3*factor)
                top=y+r.randint(3*factor,row-h-3*factor)
                if k in FURNITURE and r.random()<.65:
                    # A wall behind the fixture, with randomly offset contact.
                    off=r.randint(0,4)*factor
                    cv2.line(im,(x,top-off),(x+col,top-off),wall,structural)
                annotations.append(symbol(im,k,left,top,w,h,q,r,line,wall,thick,style))
            x+=col
        y+=row
    if factor>1:
        im=cv2.resize(im,(SIDE,SIDE),interpolation=cv2.INTER_AREA)
        def project(value):
            if isinstance(value,dict):
                return {k:project(v) for k,v in value.items()}
            if isinstance(value,(tuple,list)):
                if len(value)==2 and isinstance(value[0],int):
                    return [n/factor for n in value]
                return [project(v) for v in value]
            return value
        annotations=project(annotations)
        s=SIDE
    if style=="shaded":
        field=cv2.resize(noise.normal(0,13,(18,18)).astype("float32"),(s,s),interpolation=cv2.INTER_CUBIC)
        im=np.clip(im.astype("float32")+field[...,None]+noise.normal(0,5,(s,s,1)),0,255).astype("uint8")
    if style=="scan" or r.random()<.18:
        im=cv2.GaussianBlur(im,(3,3),r.uniform(.38,.86))
        im=np.clip(im.astype("float32")+noise.normal(-4,r.uniform(2,13),(s,s,1)),0,255).astype("uint8")
    if style=="inverted":
        im=255-im
    return im,annotations


def symbol(im,k,x,y,w,h,q,r,ink,wall,thick,style):
    """Draw from local unit-square coordinates. Record transformed vector landmarks."""
    def pt(u,v):
        for _ in range(q):
            u,v=1-v,u
        return round(x+w*u),round(y+h*v)
    def stroke(a,b,c,d,color=ink,t=1):
        cv2.line(im,pt(a,b),pt(c,d),color,t,cv2.LINE_AA)
    def rect(a=0,b=0,c=1,d=1,t=1,color=ink):
        cv2.rectangle(im,pt(a,b),pt(c,d),color,t,cv2.LINE_AA)
    def ellipse(a,b,c,d):
        rx,ry=(d,c) if q%2 else (c,d)
        cv2.ellipse(im,pt(a,b),(round(rx*w),round(ry*h)),0,0,360,ink,1,cv2.LINE_AA)
    def arrow(a,b,c,d):
        cv2.arrowedLine(im,pt(a,b),pt(c,d),wall,1,cv2.LINE_AA,tipLength=.23)
    def poly(a,b,c,d):
        return [pt(a,b),pt(c,b),pt(c,d),pt(a,d)]
    obj=dict(kind=k,angle=q*90,polygon=poly(0,0,1,1),negative=k in NEG)
    if k in FURNITURE:
        if style in ("color","shaded"):
            rect(t=-1,color=tuple(r.randrange(130,245) for _ in range(3)))
        if k not in ("toilet","sink","table","coffee_table","chair"):
            rect(t=thick)
        if k=="bed":
            n=r.randint(1,2)
            for j in range(n):
                rect((j+.08)/n,.05,(j+.92)/n,.25)
            stroke(0,.32,1,.32)
            if r.random()<.45: stroke(1,.32,.55,.52)
        elif k in ("sofa","armchair"):
            n=r.randint(2,4) if k=="sofa" else 1
            rect(.12,.24,.88,.99)
            for j in range(1,n):
                u=.12+.76*j/n
                stroke(u,.24,u,1)
        elif k=="chair":
            rect(0,.22,1,1)
            stroke(0,0,1,0,ink,thick)
        elif k in ("table","coffee_table"):
            if r.random()<.35: ellipse(.5,.5,.5,.5)
            else: rect()
            if k=="table":
                for a in (.12,.55):
                    for b in (-.24,1):
                        rect(a,b,a+.28,b+.24)
            elif r.random()<.65:
                rect(.12,.15,.88,.85)
        elif k=="wardrobe":
            stroke(0,0,1,1)
            stroke(0,1,1,0)
        elif k=="kitchen_counter":
            for a in (.25,.5,.75): stroke(a,0,a,1)
            stroke(0,.2,1,.2)
        elif k=="kitchen_island":
            rect(.35,.2,.65,.8)
            stroke(.5,.2,.5,.8)
        elif k=="stove":
            for a in (.27,.73):
                for b in (.27,.73): ellipse(a,b,.16,.16)
        elif k=="fridge":
            stroke(0,.65,1,.65)
            stroke(.14,.25,.14,.55,ink,2)
        elif k in ("sink","bathtub"):
            if k=="sink": rect()
            ellipse(.5,.51,.4,.39)
            ellipse(.5,.28,.05,.05)
            stroke(.5,0,.5,.2)
        elif k=="toilet":
            rect(0,0,1,.27)
            ellipse(.5,.63,.4,.37)
            ellipse(.5,.62,.22,.23)
        elif k=="shower":
            ellipse(.5,.5,.1,.1)
            for a,b in ((0,0),(1,0),(0,1),(1,1)): stroke(a,b,.5,.5)
        elif k=="desk":
            rect(.05,.05,.28,.95)
            rect(.44,.18,.8,.46)
        elif k=="washer_dryer":
            ellipse(.5,.58,.36,.35)
            stroke(0,.18,1,.18)
    elif k in DOORS+WINDOWS:
        axis=0 if k in ("swing","double") else .5
        obj["jambs"]=[pt(0,axis),pt(1,axis)]
        for a,b in ((-.36,0),(1,1.36)): stroke(a,axis,b,axis,wall,r.randint(2,5)*(len(im)//SIDE))
        if k in ("swing","double"):
            obj["leaves"]=[]
            for a,direction in [(0,1)]+([(1,-1)] if k=="double" else []):
                stroke(a,0,a,1,wall,thick)
                arc=[pt(a+direction*math.cos(t*math.pi/32)/(2 if k=="double" else 1),
                        math.sin(t*math.pi/32)) for t in range(17)]
                obj["leaves"].append(dict(hinge=pt(a,0),tip=pt(a,1),arc=arc))
                cv2.polylines(im,[np.array(arc)],False,ink,1,cv2.LINE_AA)
        elif k=="sliding":
            rect(0,0,.55,.5)
            rect(.45,.5,1,1)
        elif k=="pocket":
            stroke(0,.5,.82,.5)
            arrow(.4,1,1,1)
        elif k=="passage":
            for a in (0,1): stroke(a,0,a,1,wall,2)
        else:
            rect()
            stroke(0,.5,1,.5)
            if k=="multi_bay":
                for a in (.33,.67): stroke(a,0,a,1,wall,thick)
            if k=="recessed": rect(.11,.07,.89,.45)
    elif k in STAIRS:
        obj.update(treads=[],landings=[],flights=[])
        def flight(a,b,c,d,vertical=False):
            rect(a,b,c,d)
            n=r.randint(6,11)
            for i in range(1,n):
                u=a+(c-a)*i/n
                v=b+(d-b)*i/n
                t=(a,v,c,v) if vertical else (u,b,u,d)
                obj["treads"].append([pt(*t[:2]),pt(*t[2:])])
                stroke(*t)
            obj["flights"].append(poly(a,b,c,d))
        if k=="straight":
            flight(0,0,1,1)
            direction=(.14,.5,.86,.5)
        elif k=="L":
            flight(0,.6,.6,1)
            flight(.6,0,1,.6,True)
            obj["landings"].append(poly(.6,.6,1,1))
            stroke(.6,1,1,1)
            stroke(1,1,1,.6)
            stroke(.8,.14,.8,.8)
            direction=(.8,.8,.1,.8)
        elif k=="U":
            flight(0,0,.79,.46)
            flight(0,.54,.79,1)
            obj["landings"].append(poly(.79,0,1,1))
            rect(.79,0,1,1)
            stroke(.12,.77,.9,.77)
            stroke(.9,.77,.9,.23)
            direction=(.9,.23,.1,.23)
        else:
            ellipse(.5,.5,.5,.5)
            ellipse(.5,.5,.08,.08)
            for j in range(12):
                a=j*math.pi/6
                p=(.5+.5*math.cos(a),.5+.5*math.sin(a))
                stroke(.5,.5,*p)
                obj["treads"].append([pt(.5,.5),pt(*p)])
            direction=(.25,.22,.75,.22)
        arrow(*direction)
        obj["up"]=[pt(*direction[:2]),pt(*direction[2:])]
    elif k=="north":
        ellipse(.5,.5,.4,.4)
        arrow(.5,1,.5,0)
    elif k in ("hatching","deck","cabinet"):
        rect()
        n=r.randint(5,12)
        for j in range(1,n): stroke(j/n,0,min(1,j/n+(.3 if k=="hatching" else 0)),1)
        if k=="cabinet": stroke(0,.15,1,.15)
    elif k=="ticks":
        arrow(0,.5,1,.5)
        for a in (0,1): stroke(a,0,a,1)
    elif k=="label":
        if r.random()<.85:
            text=r.choice(("BEDROOM","LIVING","ROOM 2","34.5","9' X 10'","HALL","WC","M.H.","KITCHEN","UP","3.5m"))
            font=cv2.FONT_HERSHEY_SIMPLEX
            tw,th=cv2.getTextSize(text,font,1,1)[0]
            size=min(w/tw,h/th)
            cv2.putText(im,text,(x,y+round((h+th*size)/2)),font,size,wall,1,cv2.LINE_AA)
            return obj
        for a in (.03,.29,.55,.81):
            stroke(a,.3,a,.7)
            stroke(a,.3,a+.14,.3)
            stroke(a,.5,a+.12,.5)
            if r.random()<.5: stroke(a+.14,.3,a+.14,.7)
    return obj
