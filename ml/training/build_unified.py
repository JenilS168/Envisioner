"""Generate and independently check one split per drawing, before model training."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

import cv2
import numpy as np

from vector_pages import render, STYLES, SIDE, KINDS, STAIRS, NEG

ML=Path(__file__).resolve().parents[1]
CACHE=ML/"training/external_cache"
OUT=CACHE/"v14"/"multiscale"
ROOT=OUT/"sheets"
COUNTS=dict(train=4800, validation=600, test=720)


def fingerprints(im):
    digest=sha256(cv2.cvtColor(im,cv2.COLOR_BGR2RGB).tobytes()).hexdigest()
    gray=cv2.resize(cv2.cvtColor(im,cv2.COLOR_BGR2GRAY),(32,32),interpolation=cv2.INTER_AREA)
    hashes=[]
    for i in range(4):
        a=np.rot90(gray,i)
        for b in (a,a[:,::-1]):
            f=cv2.dct(b.astype(np.float32))[:8,:8].flatten()
            f[0]=0
            bits=int.from_bytes(np.packbits(f>np.median(f)).tobytes(),"big")
            hashes.extend([bits,bits ^ ((1<<63)-1)])
    return digest,hashes


class Index:
    """Six disjoint bit slices guarantee all <=5-bit neighbors are checked."""
    def __init__(self):
        self.groups=set()
        self.pixels=set()
        self.buckets={}

    @staticmethod
    def keys(h):
        for n in range(6):
            yield n,(h>>(11*n)) & 2047

    def add(self,group,digest,hashes,reference=False):
        if not reference:
            if group in self.groups or digest in self.pixels:
                return False
            for h in hashes:
                for k in self.keys(h):
                    if any((h^other).bit_count()<=5 for other in self.buckets.get(k,())):
                        return False
        self.pixels.add(digest)
        self.groups.add(group)
        for k in self.keys(hashes[0]):
            self.buckets.setdefault(k,[]).append(hashes[0])
        return True


def references():
    sys.path.insert(0,str(ML/"regression"))
    from phase2_extra import cases
    keys=json.loads((CACHE/"window_study/public30/keys.json").read_bytes())
    paths={CACHE/"public30"/(key+".png") for key in keys}
    extras=cases()
    if len(paths)!=30 or len(extras)!=21:
        raise RuntimeError("missing evaluation references")
    paths.update(extras.values())
    paths.update((CACHE/"public30").glob("*.png"))
    for folder in (ML/"regression",ML/"fixtures"):
        paths.update(p for p in folder.rglob("*") if p.suffix.lower() in (".png",".jpg",".jpeg",".webp"))
    for row in json.loads((CACHE/"window_study/cases.json").read_bytes()):
        if row["source"]=="scan" and row["split"]=="audit":
            paths.add(CACHE/"window_study"/(row["key"]+".png"))
    for path in sorted(paths):
        im=cv2.imread(str(path))
        if im is None:
            raise FileNotFoundError(path)
        yield path.stem.split(".")[0],path.relative_to(ML).as_posix(),fingerprints(im)


def check(labels):
    seen=set()
    for o in labels:
        p=np.array(o["polygon"])
        assert p.shape==(4,2) and 0<=p.min() and p.max()<SIDE
        assert o["negative"]==(o["kind"] in NEG) and o["kind"] in NEG+KINDS
        assert o["angle"] in (0,90,180,270)
        assert np.dot(p[1]-p[0],p[2]-p[1])==0
        center=tuple(p.mean(axis=0)//4)
        assert center not in seen
        seen.add(center)
        if o["kind"] in STAIRS:
            assert len(o["treads"])>=5 and o["up"][0]!=o["up"][1]
            if o["kind"] in ("L","U"):
                assert len(o["flights"])==2 and o["landings"]
        for leaf in o.get("leaves",[]):
            assert leaf["arc"][-1]==leaf["tip"]


def generate():
    cv2.setNumThreads(1)
    ROOT.mkdir(parents=True,exist_ok=True)
    index=Index()
    refs=[]
    for group,path,(digest,hashes) in references():
        index.add(group,digest,hashes,reference=True)
        refs.append(dict(group=group,path=path,pixels=digest,phash=f"{hashes[0]:016x}"))
    print("Excluded",len(refs),"reference rasters",flush=True)
    report=dict(references=refs,splits={},rejected=0)
    seed=1410000
    for split,n in COUNTS.items():
        kinds=Counter()
        with (ROOT/(split+".jsonl")).open("wb") as stream:
            i=0
            while i<n:
                seed+=1
                group=f"vector14-{seed}"
                style=STYLES[i%len(STYLES)]
                im,objects=render(seed,style)
                check(objects)
                digest,hashes=fingerprints(im)
                if not index.add(group,digest,hashes):
                    report["rejected"]+=1
                    continue
                i+=1
                kinds.update(o["kind"] for o in objects)
                if not cv2.imwrite(str(ROOT/(group+".png")),im):
                    raise IOError(group)
                row=dict(group=group,pixels=digest,phash=f"{hashes[0]:016x}",style=style,objects=objects)
                stream.write((json.dumps(row,separators=(",",":"))+"\n").encode())
        report["splits"][split]=dict(count=n,instances=kinds,sha256=sha256((ROOT/(split+".jsonl")).read_bytes()).hexdigest())
        print(split,n,sum(kinds.values()),flush=True)
    (ROOT/"audit.json").write_text(json.dumps(report,indent=2))


def rows(split):
    path=ROOT/(split+".jsonl")
    audit=json.loads((ROOT/"audit.json").read_bytes())
    if sha256(path.read_bytes()).hexdigest()!=audit["splits"][split]["sha256"]:
        raise ValueError("annotation manifest changed")
    with path.open("rb") as stream:
        for line in stream:
            row=json.loads(line)
            im=cv2.imread(str(ROOT/(row["group"]+".png")))
            if sha256(cv2.cvtColor(im,cv2.COLOR_BGR2RGB).tobytes()).hexdigest()!=row["pixels"]:
                raise ValueError(row["group"])
            yield im,row


if __name__=="__main__":
    generate()
