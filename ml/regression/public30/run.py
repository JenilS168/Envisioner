"""Replay two pinned public test splits with the local Envisioner inference pipeline."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
from urllib.request import urlretrieve

from PIL import Image
import torch

HERE = Path(__file__).resolve().parent
ML = HERE.parents[1]
CACHE = ML / "training/external_cache/public30"
sys.path.insert(0, str(ML))
import server

SOURCES = [
    ("cubi", "cubicasa5k-skv4", "d235c00ecc6994c97981330fd9d5a05f83e37d15", "images.tar", 6),
    ("res", "resplan-fp", "6c1feb7592621280b68fe752e2118b2908e189c3", "images_test.tar", 4),
]


def sample_cases():
    cases = []
    seen = set()
    for name, repo, revision, archive, per_group in SOURCES:
        base = f"https://huggingface.co/datasets/Tristan12138/{repo}/resolve/{revision}"
        for filename in ["test.jsonl", archive]:
            target = CACHE / f"{name}-{filename}"
            if not target.exists():
                partial = target.with_suffix(".partial")
                urlretrieve(f"{base}/{filename}", partial)
                partial.replace(target)
        rows = sorted(map(json.loads, (CACHE / f"{name}-test.jsonl").read_text().splitlines()),
                      key=lambda r: (r["n_walls"], r["id"]))
        with tarfile.open(CACHE / f"{name}-{archive}") as images:
            for i, band in enumerate(["low", "middle", "high"]):
                group = rows[i*len(rows)//3:(i+1)*len(rows)//3]
                group.sort(key=lambda r: hashlib.sha256(("envisioner-public30-v1/"+r["id"]).encode()).digest())
                count = 0
                for r in group:
                    key = Path(r["image"]).stem
                    data = images.extractfile(r["image"]).read()
                    with Image.open(io.BytesIO(data)) as image:
                        image = image.convert("RGB")
                        digest = hashlib.sha256(str(image.size).encode()+image.tobytes()).hexdigest()
                    if digest in seen:
                        continue
                    seen.add(digest)
                    (CACHE / f"{key}.png").write_bytes(data)
                    (CACHE / f"{key}.gt.json").write_text(json.dumps(r))
                    cases.append(dict(key=key, id=r["id"], source=name, band=band, sha256_rgb=digest))
                    count += 1
                    if count == per_group:
                        break
                assert count == per_group
    return cases


if __name__ == "__main__":
    CACHE.mkdir(parents=True, exist_ok=True)
    scans = "--scans" in sys.argv
    if scans:
        cases = [c for c in json.loads((HERE / "manifest.json").read_text()) if c["source"] == "cubi"]
    else:
        cases = sample_cases()
        (HERE / "manifest.json").write_text(json.dumps(cases, indent=2)+"\n")
    server._device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    server._checkpoint_path = str(ML / "models/envisioner_review.pkl")
    server._model = server.load_model(server._checkpoint_path, server._device)
    print(server.PIPELINE_VERSION, server._device, flush=True)
    for index, case in enumerate(cases, 1):
        key = case["key"] + (".scan" if scans else "")
        path = CACHE / f"{key}.png"
        result = server.run_inference(path.read_bytes(), path.name)
        (CACHE / f"{key}.raw.json").write_text(json.dumps(result))
        print(index, key, result["counts"]["graph_segments"], flush=True)
