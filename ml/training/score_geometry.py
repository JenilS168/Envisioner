"""Score annotated source coordinates against the release HTTP and editor replay."""
import json
from pathlib import Path

import numpy as np
from scipy.optimize import linear_sum_assignment

ML = Path(__file__).resolve().parents[1]
OUT = ML/"training/external_cache/release"


def angular_error(angle, target):
    return abs((angle-target+90)%180-90)


def openings(name, kind, landmarks):
    hosts = [h for h in json.loads((OUT/f"{name}.hosts.json").read_bytes()) if h["type"]==kind]
    if not hosts: return {"marked":len(landmarks),"matched":0}
    delta = np.array([[[h["x"]-x,h["y"]-y] for h in hosts] for x,y,_ in landmarks])
    dist = np.linalg.norm(delta,axis=-1)
    angles = np.array([[angular_error(h["angle"],angle) for h in hosts] for _,_,angle in landmarks])
    good = (dist<=8) & (angles<=10)
    rows,cols = linear_sum_assignment(np.where(good,dist,1e6))
    errors = [round(dist[r,c],2) for r,c in zip(rows,cols) if good[r,c]]
    return dict(marked=len(landmarks),matched=len(errors),center_errors_px=errors)


def score():
    ref = json.loads((ML/"fixtures/plan_a_review_landmarks.json").read_bytes())
    raw = json.loads((OUT/"control.raw.json").read_bytes())
    edges = np.array([[s[k] for k in ("x1","y1","x2","y2")] for s in raw["segments_original_px"]])
    start,end = edges[:,:2],edges[:,2:]
    vec = end-start
    lengths = np.maximum((vec*vec).sum(1),1)
    angles = np.degrees(np.arctan2(vec[:,1],vec[:,0]))

    def closest(points,axis):
        rel=points[:,None,:]-start
        t=((rel*vec).sum(-1)/lengths).clip(0,1)
        distance=np.linalg.norm(rel-t[:,:,None]*vec,axis=-1)
        distance[:,angular_error(angles,axis)>20] = np.inf
        idx=distance.argmin(1)
        return distance[np.arange(len(idx)),idx],idx

    angle_errors,wall_errors = [],[]
    for x,y,X,Y in ref["walls"]:
        axis = np.degrees(np.arctan2(Y-y,X-x))
        points=np.linspace([x,y],[X,Y],int(np.hypot(X-x,Y-y))+1)
        distance,idx=closest(points,axis)
        wall_errors.extend(distance)
        angle_errors.extend(angular_error(angles[idx[distance<=4]],axis))
    # Intersections visibly shared by horizontal and vertical printed walls.
    junctions = np.array([[74,63],[186,63],[289,63],[333,63],[74,187],[74,227],
                          [74,325],[170,325],[232,325],[74,416],[170,416]])
    # At a connected corner/T, both directions meet at the same graph vertex.
    points = np.unique(np.vstack([start,end]),axis=0)
    shared = []
    for point in points:
        incident=angles[(start==point).all(1)|(end==point).all(1)]
        if np.any(angular_error(incident,0)<10) and np.any(angular_error(incident,90)<10):
            shared.append(point)
    errors = np.linalg.norm(junctions[:,None]-shared,axis=-1).min(1) if shared else np.full(len(junctions),np.inf)
    return dict(control={
        "wall_samples_within_4px":int((np.array(wall_errors)<=4).sum()), "wall_samples":len(wall_errors),
        "matched_wall_angle_p95_degrees":round(float(np.percentile(angle_errors,95)),2),
        "marked_junctions":len(junctions),"junctions_connected_within_5px":int((errors<=5).sum()),
        "doors":openings("control","door",[(*p,a) for p,a in zip(ref["doors"],[0,0,0,0,90])]),
        "windows":openings("control","window",[(*p,a) for p,a in zip(ref["windows"],[0,0,0,90,90,90,90,0,90,90])])
    },passage_bedroom_doors=openings("plan3","door",[(160,160,90),(246,161,90)]))


if __name__ == "__main__":
    import sys
    if "--phase2-extra" in sys.argv:
        OUT = ML/"training/external_cache/phase2/plan-symbols-16/calibrated"
        if "--v17" in sys.argv:
            OUT = OUT.parents[1]/"plan-symbols-17/calibrated"
    results=score()
    print(json.dumps(results,indent=2))
    destination = OUT if "--phase2-extra" in sys.argv else Path(__file__).parent
    (destination/"geometry_evaluation.json").write_text(json.dumps(results,indent=2)+"\n")
