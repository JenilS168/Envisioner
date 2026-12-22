"""Resolve generic electrical masks on scanned plans. All additions require review."""
import cv2
import numpy as np

from dense_symbols import overlaps


def _templates():
    marks=[]
    for a,b in ((4,35),(10,29),(14,25)):
        for depth in (5,9):
            tag=np.zeros((40,40),np.uint8)
            cv2.polylines(tag,[np.int32([[a,36],[20,20-depth],[20,20+depth],[b,3]])],False,1,1)
            for m in (tag,tag.T,tag[::-1],tag[::-1].T):
                marks.append(m.astype(bool))
    return np.stack(marks)


LIGHTNING=_templates()


def appliance_mark(patch):
    """Recognize a four-ring hob or electrical zigzag within a single bay."""
    if min(patch.shape)<9:
        return None
    view=cv2.resize(patch,(40,40),interpolation=cv2.INTER_LINEAR)
    low,high=np.percentile(view,(7,85))
    if high-low<38:
        return None
    ink=(view<min(205,low+.6*(high-low))).astype(np.uint8)
    density=ink[5:-5,5:-5].mean()
    if not .048<density<.56:
        return None
    rings=set()
    for c in cv2.findContours(ink,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,h=cv2.boundingRect(c)
        a,b=x+w/2,y+h/2
        if (6<=w<=20 and 6<=h<=20 and .57<w/h<1.7 and cv2.contourArea(c)>.41*w*h
                and 4<abs(a-20)<16 and 4<abs(b-20)<16):
            rings.add((a>20,b>20))
    if len(rings)==4:
        return "burners"
    if density>.32:
        return None
    # Require both ends of the diagonal and a distinct center bar. A single
    # slash across an empty cupboard or a hatch is insufficient evidence.
    near=cv2.dilate(ink,np.ones((5,5),np.uint8))
    score=(LIGHTNING*near).sum((1,2))/LIGHTNING.sum((1,2))
    for i in np.flatnonzero(score>.84):
        middle=ink if i%2==0 else ink.T
        if (middle[13:27,17:23].max(1).mean()>=.79 and
                middle[7:33,7:33].mean()<.32 and middle[8:32,7:13].any()
                and middle[8:32,27:33].any()):
            return "electric"
    return None


def bays(patch):
    """Separate adjoining square units at a printed divider in a merged mask."""
    turned=len(patch)>patch.shape[1]
    strip=patch.T if turned else patch
    h,w=strip.shape
    count=round(w/h)
    if count>4 or abs(w/h-count)>.36:
        return
    cuts=[0]
    for i in range(1,count):
        lo,hi=round(i*w/count-.19*h),round(i*w/count+.19*h)
        support=(strip[:,lo:hi]<181).mean(0)
        if not support.size or support.max()<.68:
            return
        cuts.append(lo+int(support.argmax()))
    cuts.append(w)
    for a,b in zip(cuts,cuts[1:]):
        if .7*h<=b-a<=1.35*h:
            yield (0,a,h,b-a) if turned else (a,0,b-a,h)


def dashed_housing(patch):
    """A dashed appliance outline has several dark runs on multiple sides."""
    view=cv2.resize(patch,(48,48))
    light=np.percentile(view,90)
    ink=(view<min(198,light-40)).astype(np.uint8)
    if not .025<ink[7:-7,7:-7].mean()<.42:
        return False
    votes=0
    for side in (ink,ink[::-1],ink.T,ink.T[::-1]):
        strip=side[:7,4:-4]
        profile=strip.max(0)
        runs=np.split(np.flatnonzero(profile),np.flatnonzero(np.diff(np.flatnonzero(profile))>1)+1)
        if .24<profile.mean()<.91 and sum(2<=len(r)<=13 for r in runs)>=3:
            votes+=1
    return votes>=2


def laundry_glyph(patch):
    """Find a broken lightning stroke with a horizontal or vertical center bar.

    Washing-machine symbols on scans often have a dashed diagonal. Closing
    all gaps also closes the lettering, so test the three runs separately.
    """
    if min(patch.shape)<12:
        return False
    gray=cv2.resize(patch,(40,40),interpolation=cv2.INTER_AREA)
    low,high=np.percentile(gray,(8,90))
    if high-low<40:
        return False
    ink=(gray<min(200,low+.52*(high-low))).astype(np.uint8)
    if not .045<ink[5:-5,5:-5].mean()<.28:
        return False
    close=cv2.dilate(ink,np.ones((3,3),np.uint8))
    for mask in (close,close.T,close[::-1],close[::-1].T):
        # Split the two sloping arms around the central horizontal bar.
        for shift in range(-3,4):
            x=np.arange(7,23)
            y=20+shift
            rise=np.rint(.78*(26-x)).astype(int)
            if (mask[y,13:27].mean()>.85 and mask[y+rise,x].mean()>.74
                    and mask[y-rise,39-x].mean()>.74 and mask[y+8,21]==mask[y-8,18]==0):
                return True
    return False


def electrical_fixtures(icons,rooms,original,scale,existing):
    """Use room context to disambiguate appliance marks, never guess from location alone."""
    result=[]
    for x,y,w,h,area in cv2.connectedComponentsWithStats((icons==4).astype(np.uint8))[2][1:]:
        if min(w,h)<8 or min(w,h)>50 or area<.55*w*h:
            continue
        i,j,x2,y2=np.rint(np.array([x,y,x+w,y+h])/scale).astype(int)
        patch=original[max(0,j):y2,max(0,i):x2]
        if min(patch.shape)<10:
            continue
        for a,b,u,v in bays(patch):
            box=patch[b:b+v,a:a+u]
            region=rooms[round((j+b)*scale):round((j+b+v)*scale),round((i+a)*scale):round((i+a+u)*scale)]
            if not region.size:
                continue
            room=int(np.bincount(region.ravel().astype(int)).argmax())
            if (region==room).mean()<.5:
                continue
            mark=appliance_mark(box)
            if mark=="burners" and room in (3,4,11):
                kind="stove"
            elif (room==6 and (region==6).mean()>.76 and
                  (mark=="electric" or (dashed_housing(box) and laundry_glyph(box)))):
                kind="washer_dryer"
                mark="laundry_bolt"
            elif mark=="electric" and room==3:
                # A bolt also marks a dishwasher or a range. Require either an
                # isolated unit or a corner at the end of a counter.
                x0,y0,x1,y1=np.rint(np.array([i+a,j+b,i+a+u,j+b+v])*scale).astype(int)
                neighbors=[rooms[y0:y1,max(0,x0-5):x0],rooms[y0:y1,x1:x1+5],
                           rooms[max(0,y0-5):y0,x0:x1],rooms[y1:y1+5,x0:x1]]
                walls=sum(1 for side in neighbors if side.size and (side==2).mean()>.53)
                if walls<1 or (max(w,h)>min(w,h)*1.45 and walls<2):
                    continue
                kind="fridge"
            else:
                continue
            item=dict(type=kind,cx=float(i+a+u/2),cy=float(j+b+v/2),width=int(u),height=int(v),
                      rotation=0,needs_review=True,evidence="appliance_mask_and_"+mark)
            if not any(overlaps(item,o) for o in existing+result):
                result.append(item)
    return result
