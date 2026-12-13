"""Align small axis deviations while moving each shared graph vertex only once."""
import math
from statistics import median


def straighten(segments):
    edges = [(tuple(s[:2]),tuple(s[2:4])) for s in segments]
    points = {p for edge in edges for p in edge}
    coordinates = {p:list(p) for p in points}
    for dimension in (0,1):
        parent = {p:p for p in points}
        bounds = {p:(p[dimension],p[dimension]) for p in points}
        def root(p):
            while parent[p] != p:
                parent[p] = parent[parent[p]]
                p = parent[p]
            return p
        candidates=[]
        for a,b in edges:
            drift = abs(a[dimension]-b[dimension])
            run = abs(a[1-dimension]-b[1-dimension])
            if run>=6 and drift<=3 and drift<=.07*run:
                candidates.append((drift/run,a,b))
        for _,a,b in sorted(candidates):
            left,right=root(a),root(b)
            lo=min(bounds[left][0],bounds[right][0])
            hi=max(bounds[left][1],bounds[right][1])
            if hi-lo<=3:
                parent[right]=left
                bounds[left]=(lo,hi)
        groups={}
        for p in points:
            groups.setdefault(root(p),[]).append(p[dimension])
        targets={key:round(median(values)) for key,values in groups.items()}
        for p in points:
            coordinates[p][dimension]=targets[root(p)]
    # A collision in one room should not disable alignment across the house.
    # Restore the colliding vertices together to preserve distinct corners.
    while True:
        locations = {}
        for p,v in coordinates.items():
            locations.setdefault(tuple(v),[]).append(p)
        collisions = {p for group in locations.values() if len(group)>1 for p in group}
        if not collisions:
            break
        for p in collisions:
            coordinates[p] = list(p)
    result=[]
    for s,(a,b) in zip(segments,edges):
        x,y=coordinates[a]
        X,Y=coordinates[b]
        orientation="H" if y==Y else "V" if x==X else s[4]
        result.append((x,y,X,Y,orientation,math.hypot(X-x,Y-y)))
    return result
