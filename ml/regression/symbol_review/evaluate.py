import json
import sys
from pathlib import Path
import torch

HERE = Path(__file__).resolve().parent
ML = HERE.parents[1]
sys.path.insert(0, str(ML))
import server

def run(label):
    checkpoint = ML / "training/runs/v2_20261125_114009/envisioner_review.pkl"
    server._device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    server._checkpoint_path = str(checkpoint)
    server._model = server.load_model(str(checkpoint), server._device)
    for name in ("stepped", "compact", "stairs", "garage"):
        image = HERE / (name + ".png")
        if not image.exists():
            image = HERE.parent / "complex_review" / image.name
        result = server.run_inference(image.read_bytes(), image.name)
        (HERE / f"{label}_{name}.json").write_text(json.dumps(result))
        print(name, result["counts"]["graph_true_dangling"], [(x["type"],round(x["cx"]),round(x["cy"])) for x in result["furniture_candidates"]], result.get("stair_candidates", []),flush=True)

if __name__ == "__main__":
    run(sys.argv[1])
