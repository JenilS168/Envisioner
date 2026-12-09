import json
import sys
from pathlib import Path

import torch

HERE = Path(__file__).resolve().parent
ML = HERE.parents[1]
sys.path.insert(0, str(ML))
import server

if __name__ == "__main__":
    label = sys.argv[1]
    checkpoint = ML / "training/runs/v2_20261125_114009/envisioner_review.pkl"
    server._device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    server._checkpoint_path = str(checkpoint)
    server._model = server.load_model(str(checkpoint), server._device)
    for image in sorted(HERE.glob("plan?.png")):
        result = server.run_inference(image.read_bytes(), image.name)
        (HERE / f"{label}_{image.stem}.json").write_text(json.dumps(result))
        print(image.stem, [(x["type"],round(x["cx"]),round(x["cy"])) for x in result["furniture_candidates"]],[(round(x["cx"]),round(x["cy"])) for x in result["stair_candidates"]], flush=True)
