"""Verify furniture outlines and their interior marks at the source resolution."""
import cv2
import numpy as np


def boxes(gray):
    # Detect faint CAD outlines and local contrast on textured paper.
    edge = cv2.subtract(cv2.GaussianBlur(gray,(0,0),2),gray)
    found = []
    for mask in (edge>3, gray<242, gray<210):
        contours,_ = cv2.findContours(mask.astype(np.uint8),cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            x,y,w,h=cv2.boundingRect(contour)
            if min(w,h)<4 or max(w,h)>max(gray.shape)*.30:
                continue
            if cv2.contourArea(contour)<.74*(w-1)*(h-1):
                continue
            if any(max(abs(x-a),abs(y-b),abs(w-c),abs(h-d))<=2 for a,b,c,d in found):
                continue
            found.append((x,y,w,h))
    return found


def shape_candidates(gray):
    rects=boxes(gray)
    result=[]
    for x,y,w,h in rects:
        if min(w,h)<11 or not .3<=w/h<=3.3:
            continue
        cx,cy=x+w/2,y+h/2
        seats=[]
        pillows=[]
        for a,b,c,d in rects:
            sx,sy=a+c/2,b+d/2
            area_ratio=(c*d)/(w*h)
            if .035<=area_ratio<=.35 and .45<c/d<2.2:
                dx,dy=abs(sx-cx)/w,abs(sy-cy)/h
                if ((dx<.56 and .50<dy<.85) or (dy<.56 and .50<dx<.85)):
                    if not any(abs(sx-q[0])<.55*c and abs(sy-q[1])<.55*d for q in seats):
                        seats.append((sx,sy))
            if (a>=x and b>=y and a+c<=x+w+1 and b+d<=y+h+1 and .055<=area_ratio<=.33):
                along = (sy-cy)/h if h>w else (sx-cx)/w
                across = (sx-cx)/w if h>w else (sy-cy)/h
                ratio = c/d if h>w else d/c
                if .18<abs(along)<.46 and abs(across)<.37 and 1.0<ratio<4:
                    pillows.append(along)
        if len(seats)>=4 and (sum(sx<cx-.32*w for sx,sy in seats)>=2 and sum(sx>cx+.32*w for sx,sy in seats)>=2
                              or sum(sy<cy-.32*h for sx,sy in seats)>=2 and sum(sy>cy+.32*h for sx,sy in seats)>=2):
            result.append(dict(type="table",cx=cx,cy=cy,width=w,height=h,rotation=90 if h>w else 0,
                               score=1.,evidence="tabletop_and_seats",needs_review=True))
        if pillows and 1.07<max(w,h)/min(w,h)<2.75 and (min(pillows)*max(pillows)>0):
            angle=(0 if np.mean(pillows)<0 else 180) if h>w else (270 if np.mean(pillows)<0 else 90)
            result.append(dict(type="bed",cx=cx,cy=cy,width=w,height=h,rotation=angle,score=1.,
                               evidence="bed_outline_and_pillow",needs_review=True))
    return result


def agreement(a,b):
    if a["type"]!=b["type"]:
        return False
    return all(abs(a[center]-b[center]) <= .24*max(a[span],b[span]) and
               .55 < a[span]/b[span] < 1.9 for center,span in (("cx","width"),("cy","height")))
