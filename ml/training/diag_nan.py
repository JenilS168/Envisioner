"""Quick NaN loss diagnostic for train.py."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import torch
import numpy as np
from pathlib import Path
from train import SynthDataset, compute_loss, _load_model_from_checkpoint, N_TOTAL_OUT

ML_DIR = Path(__file__).parent.parent.resolve()
BASELINE = ML_DIR / "baseline_frozen" / "model_best_val_loss_var.pkl"
DATA_DIR = Path(__file__).parent / "synth_pilot"

device = torch.device("cuda")

# Load model
model, _ = _load_model_from_checkpoint(BASELINE, device)
model.train()

# Load 1 sample without AMP
ds = SynthDataset(DATA_DIR, [0], augment=False)
batch = ds.collate([ds[0]])

x         = batch["image"].to(device)
room_tgt  = batch["room_seg"].to(device)
icon_tgt  = batch["icon_seg"].to(device)
icon_mask = batch["icon_mask"].to(device)

print(f"x dtype={x.dtype} min={x.min():.3f} max={x.max():.3f} mean={x.mean():.3f}")
print(f"room_tgt range: [{room_tgt.min()}, {room_tgt.max()}]")
print(f"icon_tgt range: [{icon_tgt.min()}, {icon_tgt.max()}]")

# Forward without AMP first
with torch.no_grad():
    out = model(x)
print(f"out shape={out.shape} dtype={out.dtype}")
print(f"out min={out.min():.3f} max={out.max():.3f}")
print(f"out finite: {out.isfinite().all()}")

# Check room logits
room_logits = out[:, 21:33]
icon_logits = out[:, 33:44]
print(f"room_logits: min={room_logits.min():.3f} max={room_logits.max():.3f} finite={room_logits.isfinite().all()}")
print(f"icon_logits: min={icon_logits.min():.3f} max={icon_logits.max():.3f} finite={icon_logits.isfinite().all()}")

import torch.nn.functional as F
loss_room = F.cross_entropy(room_logits, room_tgt)
print(f"loss_room (no AMP): {loss_room.item()}")

# Now with AMP
with torch.autocast(device_type="cuda"):
    out_amp = model(x)
print(f"out_amp dtype={out_amp.dtype} finite={out_amp.isfinite().all()}")
room_logits_amp = out_amp[:, 21:33]
loss_room_amp = F.cross_entropy(room_logits_amp.float(), room_tgt)
print(f"loss_room (AMP, cast to float): {loss_room_amp.item()}")

