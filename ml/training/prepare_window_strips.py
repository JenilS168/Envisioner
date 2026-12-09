"""Prepare disjoint image/annotation pairs for training the local wall-opening classifier."""
import hashlib
import json
from pathlib import Path
import sys
import tarfile
from urllib.request import Request, urlopen, urlretrieve
from xml.etree import ElementTree
import zipfile

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML / "regression/public30"))
from originals import ARCHIVE, RemoteZip

CACHE = ML / "training/external_cache/window_study"
PUBLIC = ML / "training/external_cache/public30"
RES = "https://huggingface.co/datasets/Tristan12138/resplan-fp/resolve/6c1feb7592621280b68fe752e2118b2908e189c3"
CUBI = "https://huggingface.co/datasets/Tristan12138/cubicasa5k-skv4/resolve/d235c00ecc6994c97981330fd9d5a05f83e37d15"


def fetch(url, path):
    if not path.exists():
        path.parent.mkdir(parents=True,exist_ok=True)
        temp = path.with_suffix(".partial")
        urlretrieve(url, temp)
        temp.replace(path)


def prepare():
    CACHE.mkdir(exist_ok=True, parents=True)
    fetch(RES+"/val.jsonl", CACHE/"res-val.jsonl")
    fetch(RES+"/images_val.tar", CACHE/"res-images_val.tar")
    fetch(CUBI+"/train.jsonl", CACHE/"cubi-train.jsonl")
    fetch(CUBI+"/images.tar", PUBLIC/"cubi-images.tar")
    excluded = {r["id"] for r in json.loads((ML/"regression/public30/manifest.json").read_text())}
    cases, originals = [], []
    seen = set()
    for name, labels, archive in [
        ("res", CACHE/"res-val.jsonl", CACHE/"res-images_val.tar"),
        ("cubi", CACHE/"cubi-train.jsonl", PUBLIC/"cubi-images.tar"),
    ]:
        rows = [r for r in map(json.loads, labels.read_text().splitlines()) if r["id"] not in excluded]
        rows.sort(key=lambda r: hashlib.sha256(("window-strip-v1/"+r["id"]).encode()).digest())
        with tarfile.open(archive) as images:
            n = 0
            for r in rows:
                data = images.extractfile(r["image"]).read()
                digest = hashlib.sha256(data).digest()
                if digest in seen:
                    continue
                seen.add(digest)
                key = Path(r["image"]).stem
                split = "train" if n < 220 else "validation" if n < 256 else "audit"
                (CACHE/(key+".png")).write_bytes(data)
                (CACHE/(key+".json")).write_text(json.dumps(r["gt"]))
                cases.append(dict(key=key, split=split, source=name, label=key))
                if name=="cubi" and (n<44 or 220<=n<232 or 256<=n<268):
                    originals.append((key, r["id"].split("/")[-1], split))
                n += 1
                if n == 280:
                    break
    with urlopen(Request(ARCHIVE, headers={"Range":"bytes=0-0"}), timeout=60) as response:
        length = int(response.headers["Content-Range"].split("/")[-1])
    with zipfile.ZipFile(RemoteZip(length)) as archive:
        members = {Path(s).parent.name:s for s in archive.namelist() if s.endswith("/F1_scaled.png")}
        for key, sid, split in originals:
            filename = members[sid]
            for ext, member in [(".scan.png",filename),(".svg",filename.replace("F1_scaled.png","model.svg"))]:
                target = CACHE/(key+ext)
                if not target.exists():
                    target.write_bytes(archive.read(member))
            root = ElementTree.parse(CACHE/(key+".svg")).getroot()
            _, _, width, height = map(float,root.attrib["viewBox"].split())
            cases.append(dict(key=key+".scan", split=split, source="scan", label=key, svg_side=max(width,height)))
    (CACHE/"cases.json").write_text(json.dumps(cases,indent=2))
    print(len(cases), "images")


if __name__ == "__main__":
    prepare()
