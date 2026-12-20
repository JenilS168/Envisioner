"""Fail closed on missing weights, stale corpus, source overlap or unapproved release."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import torch

from build_unified import ML, ROOT, OUT, COUNTS, Index, check, fingerprints, references, rows
from vector_pages import KINDS, STYLES

# Entries are evidence statuses, not a grant of rights. Use an explicit allow
# list so adding an unreviewed checkpoint cannot silently permit distribution.
STATUS={
    "unified_v14.pt":"original_generated_only",
    "eng.traineddata":"apache_license_in_ocrdata",
    "plan_bands.pt":"resplan_attribution_review",
    "envisioner_review.pkl":"cubicasa_noncommercial_review",
    "structure.onnx":"cubicasa_noncommercial_review",
    "cad_furniture.pt":"floorplancad_noncommercial_review",
    "catalog_cad.pt":"floorplancad_noncommercial_review",
    "catalog_plus.pt":"floorplancad_noncommercial_review",
    "mixed_symbols.pt":"floorplancad_and_scan_noncommercial_review",
}
ALLOWED={"original_generated_only","apache_license_in_ocrdata"}


def require(condition,message):
    if not condition:
        raise ValueError(message)


def inventory():
    models=ML/"models"
    results={}
    for manifest in sorted(models.rglob("SHA256SUMS*")):
        for line in manifest.read_text(encoding="utf8").splitlines():
            digest,name=line.split()
            path=manifest.parent/name
            require(path.resolve().is_relative_to(models.resolve()),name)
            require(name not in results and sha256(path.read_bytes()).hexdigest()==digest,name)
            results[name]=dict(sha256=digest,rights=STATUS.get(name,"unknown"))
    actual={p.name for p in models.rglob("*") if p.suffix in (".pt",".pkl",".onnx",".npz")}
    require(set(results)==actual,"unmanifested or missing model")
    ocr=ML/"ocrdata/eng.traineddata"
    digest=sha256(ocr.read_bytes()).hexdigest()
    require(digest=="7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2","OCR hash mismatch")
    results[ocr.name]=dict(sha256=digest,rights=STATUS[ocr.name])
    return results


def audit():
    data=json.loads((ROOT/"audit.json").read_bytes())
    checkpoint=ML/"models/phase2/unified_v14.pt"
    bundle=torch.load(checkpoint,map_location="cpu",weights_only=True)
    require(bundle["corpus"]==sha256((ROOT/"audit.json").read_bytes()).hexdigest(),"wrong corpus")
    require(bundle["kinds"]==KINDS and set(bundle["cuts"])==set(KINDS),"class contract")
    for split in ("test","validation"):
        record=json.loads((OUT/(split+".json")).read_bytes())
        require(record["split"]==split and record["sha256"]==sha256(checkpoint.read_bytes()).hexdigest(),
                "metrics from another checkpoint")
        require(all(bundle["cuts"][k]==record["classes"][k]["cut"] for k in KINDS),"changed cut")
    index=Index()
    current={}
    for group,path,(digest,hashes) in references():
        current[path]=digest
        index.add(group,digest,hashes,reference=True)
    require(all(current.get(r["path"])==r["pixels"] for r in data["references"]),"missing or changed control")
    counts={}
    for split,n in COUNTS.items():
        styles=Counter()
        kinds=Counter()
        for im,row in rows(split):
            key=row["group"]
            digest,hashes=fingerprints(im)
            require(row["phash"]==f"{hashes[0]:016x}" and row["pixels"]==digest,key)
            require(index.add(key,digest,hashes),"duplicate or evaluation leak "+key)
            check(row["objects"])
            styles[row["style"]]+=1
            kinds.update(o["kind"] for o in row["objects"])
        require(styles==Counter({s:n//len(STYLES) for s in STYLES}),split)
        require(kinds==data["splits"][split]["instances"],"annotation counts")
        positives=sum(kinds[k] for k in KINDS)
        counts[split]=dict(groups=n,styles=styles,positive=positives,negative=sum(kinds.values())-positives)
    return dict(references=len(current),corpus=bundle["corpus"],counts=counts)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--check-data",action="store_true")
    parser.add_argument("--require-commercial",action="store_true")
    args=parser.parse_args()
    models=inventory()
    blocked=[k for k,v in models.items() if v["rights"] not in ALLOWED]
    report=dict(files=models,commercial_blockers=blocked)
    if args.check_data:
        report.update(audit())
    print(json.dumps(report,indent=2))
    if args.require_commercial and blocked:
        raise SystemExit("Commercial release blocked by unresolved model rights")
