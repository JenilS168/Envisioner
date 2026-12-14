"""Align small axis deviations while moving each shared graph vertex only once."""
import math
from statistics import median


def straighten(segments, perimeter=()):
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
            elif perimeter and run>=24 and drift<=3 and drift<=.10*run:
                # A shaded outer boundary can outvote a slight skeleton drift.
                # Keep the same junction for the bevel and its adjoining wall.
                if _outer_coordinate(a,b,dimension,perimeter) is not None:
                    candidates.append((drift/run,a,b))
        for _,a,b in sorted(candidates):
            left,right=root(a),root(b)
            lo=min(bounds[left][0],bounds[right][0])
            hi=max(bounds[left][1],bounds[right][1])
            anchor = _outer_coordinate(a,b,dimension,perimeter) if perimeter else None
            if hi-lo<=3 or (anchor is not None and max(abs(hi-anchor),abs(lo-anchor))<=4):
                parent[right]=left
                bounds[left]=(lo,hi)
        groups={}
        for p in points:
            groups.setdefault(root(p),[]).append(p[dimension])
        targets={key:round(median(values)) for key,values in groups.items()}
        if perimeter:
            for _,a,b in candidates:
                if root(a)!=root(b) or a[dimension]==b[dimension]:
                    continue
                outer = _outer_coordinate(a,b,dimension,perimeter)
                if outer is not None:
                    targets[root(a)] = outer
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


def _outer_coordinate(a,b,dimension,perimeter):
    along = 1-dimension
    lo,hi = sorted((a[along],b[along]))
    if hi-lo<24:
        return None
    choices = []
    for edge in perimeter:
        p,q = edge[:2],edge[2:]
        if abs(p[dimension]-q[dimension])>1:
            continue
        start,end = sorted((p[along],q[along]))
        overlap = min(hi,end)-max(lo,start)
        center = round((p[dimension]+q[dimension])/2)
        if overlap>=.7*(hi-lo) and max(abs(point[dimension]-center) for point in (a,b))<=4:
            choices.append((overlap,center))
    return max(choices)[1] if choices else None
