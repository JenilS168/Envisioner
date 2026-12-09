"""Verify that inference_export.pkl loads through the server's load_model path."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import torch
from pathlib import Path

export_path = Path(__file__).parent / "checkpoints" / "inference_export.pkl"
assert export_path.exists(), f"Export not found: {export_path}"

# Reproduce server.py load_model logic exactly
state_dict = torch.load(str(export_path), map_location="cpu", weights_only=False)
assert isinstance(state_dict, dict), f"Expected dict, got {type(state_dict)}"

# Infer n_classes the same way server.py does
n_classes = state_dict["conv4_.bias"].shape[0]
print(f"n_classes={n_classes}")
assert n_classes == 44, f"Expected 44, got {n_classes}"

from hg_furukawa_original_raw import hg_furukawa_original
model = hg_furukawa_original(n_classes=n_classes)
model.load_state_dict(state_dict, strict=True)
model.eval()

# Test inference with synthetic input
x = torch.randn(1, 3, 256, 256)
with torch.no_grad():
    out = model(x)
assert out.shape == (1, 44, 256, 256), f"Bad output shape: {out.shape}"
assert out.isfinite().all(), "Output has NaN/Inf"

print(f"Output shape: {out.shape} ✓")
print(f"Output range: [{out.min():.2f}, {out.max():.2f}]")
print("inference_export.pkl loads and runs correctly through server.py architecture ✓")
print("Production checkpoint NOT modified ✓")

# Confirm production checkpoint is unchanged
import hashlib
prod = Path(__file__).parent.parent / "model_best_val_loss_var.pkl"
sha = hashlib.sha256(prod.read_bytes()).hexdigest().upper()
expected = "DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2"
assert sha == expected, f"Production hash changed! got {sha}"
print(f"\nProduction checkpoint SHA-256 verified: {sha[:16]}… ✓ (unchanged)")
