"""Check the candidate image's complete model inventory with the standard library."""
from hashlib import sha256
import json
from pathlib import Path

MANIFEST="8932deee6ba720d75c47bfd64dbf7d825097ca75c16a40d5899a64bb3a65bdb7"
NOTICE="aa196d27fd5825efe6244a74ed848f77dfc93a80840332fc55f27a9fd5062596"
OCR="7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2"
LICENSE="cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"
SOURCE="b80e5d364fb6c39a4f5325d1944bc4f48e13b4e84ea6b6f995aa013a17758e62"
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
    return dict(release="plan-symbols-17",manifest=MANIFEST,files={**files,"eng.traineddata":OCR},
                data="ResPlan-FP CC BY 4.0 with attribution and original rendered blocks",
                language="Tesseract English Apache 2.0",commercial_blockers=[])

if __name__=="__main__":
    print(json.dumps(package(Path.cwd()),indent=2))
