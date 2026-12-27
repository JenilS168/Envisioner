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
    "unified_v16.pt":"cubicasa_noncommercial_and_resplan_review",
    "unified_v15.pt":"resplan_attribution_review",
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
        if models/"v17" in manifest.parents:continue
        for line in manifest.read_text(encoding="utf8").splitlines():
            digest,name=line.split()
            path=manifest.parent/name
            require(path.resolve().is_relative_to(models.resolve()),name)
            require(name not in results and sha256(path.read_bytes()).hexdigest()==digest,name)
            results[name]=dict(sha256=digest,rights=STATUS.get(name,"unknown"))
    actual={p.name for p in models.rglob("*") if models/"v17" not in p.parents
            and p.suffix in (".pt",".pkl",".onnx",".npz")}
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
    return dict(references=len(current),corpus=bundle["corpus"],counts=counts,
                transfer=audit_transfer(index),fixture_replay=audit_replay(index))


def audit_replay(index):
    """Check the actual training pixels, reserved groups and frozen validation cuts."""
    import cv2
    from fixture_replay import BASE, PARENT, OUT, CACHE, source_index, partitions, digest
    from train_v16 import provenance
    path=ML/"models/phase2/unified_v16.pt"
    bundle=torch.load(path,map_location="cpu",weights_only=True)
    require(digest(BASE)==PARENT and all(bundle[k]==v for k,v in provenance().items()),"v16 source mismatch")
    require(bundle["kinds"]==KINDS and set(bundle["cuts"])==set(KINDS),"v16 class contract")
    for split in ("validation","test"):
        results=json.loads((OUT/("polish_"+split+".json")).read_bytes())
        expected={"generated","layouts"}|({"scans"} if split=="validation" else set())
        require(set(results)==expected,"missing v16 measurements")
        for name,record in results.items():
            require(record["sha256"]==digest(path),"stale v16 "+name)
            classes=record["classes"]
            require(all(row["cut"]==bundle["cuts"][k] for k,row in classes.items()),"changed v16 cuts")
    meta=json.loads((OUT/"tiles.json").read_bytes())
    sources=source_index()
    require(sources=={k:{f:v for f,v in row.items() if f!="mined"}
                      for k,row in meta["sources"].items()},"changed v16 drawing or SVG")
    for row in partitions()["validation"][1]:
        img=cv2.imread(str(CACHE/"window_study"/(row["key"]+".png")))
        require(index.add(row["label"],*fingerprints(img)),"validation source collision")
    seen=Counter()
    images=np.load(OUT/"tiles.npy",mmap_mode="r")
    for i,(img,row) in enumerate(zip(images,meta["tiles"],strict=True)):
        key=row["group"]
        require(key=="pack" or sources[key]["split"]=="train","reserved scan in replay")
        raw,ph=fingerprints(cv2.cvtColor(img,cv2.COLOR_GRAY2BGR))
        require(row["pixels"]==raw and index.add("tile/"+str(i),raw,ph),"duplicate or changed replay tile")
        seen[key]+=1
    require(set(seen)-{"pack"}=={k for k,r in sources.items() if r["split"]=="train"},"missing scan")
    require(len(images)==meta["real"]+seen["pack"],"tile count")
    return dict(scans=len(seen)-1,real_tiles=meta["real"],packs=seen["pack"],
                mined=sum(row.get("mined",0) for row in meta["sources"].values()),
                sha256=digest(path),**provenance())


def audit_transfer(index):
    """Reconstruct source and rendered fingerprints, including all negative controls."""
    import cv2
    import scan_pages as pages
    from train_transfer import BASE, BASE_SHA, digest, provenance
    path=ML/"models/phase2/unified_v15.pt"
    data=torch.load(path,map_location="cpu",weights_only=True)
    require(digest(BASE)==BASE_SHA,"v14 checkpoint changed")
    require(all(data[k]==v for k,v in provenance().items()),"unverified transfer source")
    require(data["kinds"]==KINDS and set(data["cuts"])==set(KINDS),"v15 class contract")
    for name in ("validation","test"):
        results=json.loads((pages.OUT/(name+".json")).read_bytes())
        for dataset in ("generated","layouts"):
            result=results["v15_"+dataset]
            require(result["sha256"]==digest(path),"stale transfer measurements")
            require(all(result["classes"][k]["cut"]==data["cuts"][k] for k in KINDS),"stale cut")
    meta=json.loads((pages.ROOT/"audit.json").read_bytes())
    require(digest(pages.OLD/"train.jsonl")==meta["annotation_sha256"]==pages.FILES["train.jsonl"],
            "changed source annotations")
    source=json.loads((pages.OLD/"bands-split.json").read_bytes())
    allowed={r["id"]:r for r in source["train"]}
    reserved={r["id"] for s in ("validation","holdout") for r in source[s]}
    reserved.update(r["id"] for r in json.loads((ML/"regression/public30/manifest.json").read_bytes()))
    bands=np.load(pages.OLD/"bands.npy",mmap_mode="r")
    counts={}
    for split,n in pages.COUNTS.items():
        kinds=Counter()
        groups=set()
        for im,row in pages.rows(split):
            key=row["group"]
            require(key in allowed and key not in reserved,"reserved layout "+key)
            mark=allowed[key]
            gray=255-bands[mark["index"],0]
            require(sha256(gray.tobytes()).hexdigest()==mark["digest"],"wrong footprint "+key)
            raw,ph=fingerprints(cv2.cvtColor(gray,cv2.COLOR_GRAY2BGR))
            require(raw==row["source"] and row["source_phash"]==f"{ph[0]:016x}","source "+key)
            require(index.add(key,raw,ph),"duplicate source "+key)
            rendered,hashes=fingerprints(im)
            require(rendered==row["pixels"] and row["phash"]==f"{hashes[0]:016x}","pixels "+key)
            require(index.add("page/"+key,rendered,hashes),"duplicate rendering "+key)
            check(row["objects"])
            kinds.update(o["kind"] for o in row["objects"])
            groups.add(key)
        require(len(groups)==n and kinds==meta["splits"][split]["instances"],"wrong split "+split)
        counts[split]=dict(layouts=n,instances=sum(kinds.values()))
    return dict(counts=counts,epoch=data["epoch"],sha256=digest(path),**provenance())


def candidate17(check_data=False):
    """Verify just the files of the separate ONNX build, never grandfather legacy assets."""
    from verify17 import package
    results=package()
    if check_data:
        from audit17 import check_data as corpus
        from pages17 import ROOT as cache, digest
        meta=json.loads((ML/"models/v17/config.json").read_bytes())
        info=meta["structure"]
        for file,expected in (("data.json",info["data"]),("adapt.json",info["adapt"]),
                              ("adapted.pt",info["weights"]),("metrics.json",meta["metrics"])):
            require(digest(cache/file)==expected,file)
        require(corpus(adapt=True)==meta["corpus"],"changed training inputs")
        results["corpus"]=meta["corpus"]
    return results


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--check-data",action="store_true")
    parser.add_argument("--require-commercial",action="store_true")
    parser.add_argument("--release",choices=["plan-symbols-16","plan-symbols-17"],default="plan-symbols-16")
    args=parser.parse_args()
    if args.release=="plan-symbols-17":
        report=candidate17(args.check_data)
        print(json.dumps(report,indent=2))
        if args.require_commercial and report["commercial_blockers"]:
            raise SystemExit("Unresolved candidate rights")
        raise SystemExit(0)
    models=inventory()
    blocked=[k for k,v in models.items() if v["rights"] not in ALLOWED]
    report=dict(files=models,commercial_blockers=blocked)
    if args.check_data:
        report.update(audit())
    print(json.dumps(report,indent=2))
    if args.require_commercial and blocked:
        raise SystemExit("Commercial release blocked by unresolved model rights")
