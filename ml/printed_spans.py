"""Recover printed straight boundaries between aligned free wall ends."""
from collections import Counter
from itertools import combinations

import cv2
import numpy as np


def printed_spans(segments, gray):
    degree = Counter(tuple(p) for s in segments for p in (s[:2],s[2:4]))
    ends = [np.array(p) for p,n in degree.items() if n==1]
    choices = []
    pairs = list(combinations(ends, 2))
    for start in ends:
        for s in segments:
            a,b = np.array(s[:2]),np.array(s[2:4])
            span = b-a
            if np.linalg.norm(span)<16:
                continue
            fraction = (start-a)@span/(span@span)
            if .03<fraction<.97:
                pairs.append((start,a+fraction*span))
    for start, end in pairs:
        delta = end-start
        length = np.linalg.norm(delta)
        if not 18 <= length <= .65*max(gray.shape) or min(abs(delta)) > 5:
            continue
        axis = delta/length
        normal = np.array([-axis[1],axis[0]])
        # A wall already leaving either endpoint in this direction covers this span.
        def occupied(p, direction):
            for s in segments:
                a,b=np.array(s[:2]),np.array(s[2:4])
                if np.array_equal(p,b):
                    a,b=b,a
                if np.array_equal(p,a) and (b-a)@direction > .92*np.linalg.norm(b-a):
                    return True
            return False
        if occupied(start,axis) or occupied(end,-axis):
            continue
        centers = np.linspace(start,end,round(length)+1)
        coords = np.rint(centers[:,None,:]+normal*np.arange(-6,7)[None,:,None]).astype(int)
        ink = gray[np.clip(coords[:,:,1],0,gray.shape[0]-1),np.clip(coords[:,:,0],0,gray.shape[1]-1)].astype(float)
        center = ink[:,3:10].min(axis=1)
        surround = np.maximum(ink[:,:2].mean(axis=1),ink[:,-2:].mean(axis=1))
        support = (center<193) & ((surround-center)>38)
        if support.mean() >= .94 and cv2.morphologyEx((~support).astype(np.uint8)[None,:], cv2.MORPH_OPEN,
                                                      np.ones((1,6),np.uint8)).max()==0:
            choices.append((length,tuple(start),tuple(end)))
    used=set()
    result=[]
    for _,a,b in sorted(choices):
        if a not in used and b not in used:
            result.append([*a,*b])
            used.update((a,b))
    return result
