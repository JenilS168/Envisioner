"""Check the candidate image's complete model inventory with the standard library."""
from hashlib import sha256
import json
from pathlib import Path

MANIFEST="2aa487e92b3e62fcd7289791ccec61af84e970cf0acae1d850445637ecce6f37"
NOTICE="8133fc4ac8b3ac4a9a23b1200242be8e426ff5c19ad0c551809acfdda2c9c5d4"
OCR="7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2"
LICENSE="cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"
SOURCE="multi_domain_v17_v2"
BANDS="ac328e7549a1da10dbbc57ad254d84158e8d9e1c62692210c6a42dbd9d74bdba"

def verify(path,expected):
    if path.is_symlink() or sha256(path.read_bytes()).hexdigest()!=expected:
        raise ValueError(f"Unverified package asset {path}")

def package(root=None):
    root=root or Path(__file__).resolve().parents[1]
    weights=root/"models/v17"
    ocr=root/"ocrdata"
    verify(weights/"SHA256SUMS",MANIFEST)
    verify(weights/"NOTICE.md",NOTICE)
    verify(ocr/"eng.traineddata",OCR)
    verify(ocr/"LICENSE",LICENSE)
    files={name:sha for sha,name in (row.split() for row in (weights/"SHA256SUMS").read_text().splitlines())}
    if set(files)!={"fields.onnx","bands.onnx","config.json"} or (
        {p.name for p in weights.iterdir()}!=set(files)|{"SHA256SUMS","NOTICE.md"}
        or {p.name for p in ocr.iterdir()}!={"LICENSE","eng.traineddata"}):
        raise ValueError("Unexpected runtime asset")
    for name,digest in files.items():verify(weights/name,digest)
    config=json.loads((weights/"config.json").read_bytes())
    if config["source"]!=SOURCE or config["clean"]["source"]!=BANDS:
        raise ValueError("Unexpected training provenance")
    for model,record in (("fields.onnx","structure"),("bands.onnx","clean")):
        if files[model]!=config[record]["sha256"] or max(config[record]["errors"])>=.002:
            raise ValueError("Model or parity mismatch")
    blockers=list(config.get("commercial_blockers",[
        "cubicasa_noncommercial_review",
        "floorplancad_noncommercial_review",
        "resplan_attribution_review",
    ]))
    return dict(release="plan-symbols-17",manifest=MANIFEST,files={**files,"eng.traineddata":OCR},
                data="CubiCasa5k (train only) + FloorPlanCAD (train only) + ResPlan-FP + generated v14/packs",
                language="Tesseract English Apache 2.0",commercial_blockers=blockers)

if __name__=="__main__":
    print(json.dumps(package(Path.cwd()),indent=2))
