"""Compare v13 against frozen v11 band exports independently of the shared fallback."""
import json
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
import torch

ML=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ML),str(ML/"regression/public30")]
import score
from plan_bands import band_plan
from server import run_wall_extraction

CACHE=ML/"training/external_cache/v11"
OUT=CACHE.parent/"v13/holdout"


def audit():
    cv2.setNumThreads(1)
    torch.set_num_threads(2)
    OUT.mkdir(exist_ok=True,parents=True)
    splits=json.loads((CACHE/"bands-split.json").read_bytes())
    cases=splits["holdout"]
    for field in ("id","digest"):
        seen=set()
        for group in ("train","validation","holdout"):
            distinct={r[field] for r in splits[group]}
            assert seen.isdisjoint(distinct)
            seen.update(distinct)
    refs={v["id"]:v["gt"] for v in map(json.loads,(CACHE/"train.jsonl").read_bytes().splitlines())}
    data=np.load(CACHE/"bands.npy",mmap_mode="r")
    keys=[]
    coverage={"before":0,"after":0}
    paired=[]
    for i,row in enumerate(cases):
        gray=255-data[row["index"],0]
        old=CACHE/"holdout"/("after-"+row["id"].split("/")[-1]+".raw.json")
        new=band_plan(gray,2)
        coverage["before"]+=int(old.exists())
        coverage["after"]+=int(new is not None)
        if old.exists():
            assert new is not None, row["id"]
        if new is None:
            continue
        paired.append((row["id"],old.exists()))
        result=run_wall_extraction(np.zeros((512,512),np.uint8),2,256,256,vector=new)
        key="after-"+row["id"].split("/")[-1]
        raw=dict(schema_version="1.1",input=dict(filename=key,original_width=256,original_height=256,
                processing_width=512,processing_height=512,scale=2),segments_original_px=result["segments"],
                opening_candidates=new[1],counts={},timings={"total_ms":0})
        if old.exists():
            # Reuse GLBs only if every input to the editor is identical.
            assert json.loads(old.read_bytes())==raw, row["id"]
        else:
            (OUT/(key+".raw.json")).write_text(json.dumps(raw))
            keys.append(key)
        if i%100==0:
            print(i,coverage,flush=True)
    (OUT/"keys.json").write_text(json.dumps(keys))
    with (OUT/"exports.log").open("w") as log:
        subprocess.run(["node","ml/regression/public30/export.mjs",str(OUT),str(OUT/"keys.json")],
                       cwd=ML.parent,check=True,stdout=log,stderr=log)
    groups={"before":[],"after":[],"all_accepted":[]}
    for identifier,common in paired:
        gt=refs[identifier]
        walls=[[w["start"],w["end"]] for w in gt["walls"]]
        marks=[dict(o,start=w["start"],end=w["end"]) for w in gt["walls"] for o in w["openings"]]
        for version in (["before","after"] if common else ["after"]):
            key="after-"+identifier.split("/")[-1]
            folder=CACHE/"holdout" if common else OUT
            pred=json.loads((folder/(key+".geometry.json")).read_bytes())
            metrics=dict(recall=score.wall_coverage(walls,pred["walls"]),precision=score.wall_coverage(pred["walls"],walls),
                         rooms=score.rooms([r["polygon"] for r in gt["rooms"]],pred["rooms"]),
                         doors=score.openings(marks,pred["openings"],"door"),
                         windows=score.openings(marks,pred["openings"],"window"))
            metrics["passed"]=int(all(len(set(metrics[k]))==1 for k in ("rooms","doors","windows")) and
                                min(score.fraction(metrics[k]) for k in ("precision","recall"))>=.95)
            if common:
                groups[version].append(metrics)
            if version=="after":
                groups["all_accepted"].append(metrics)
    output=dict(plans=len(cases),accepted=coverage,paired=len(groups["before"]),exports=len(keys))
    for name,records in groups.items():
        output[name]={k:np.sum([r[k] for r in records],axis=0).tolist() for k in records[0]}
    print(output,flush=True)
    (OUT.parent/"holdout.json").write_text(json.dumps(output,indent=2))


if __name__=="__main__":
    audit()
