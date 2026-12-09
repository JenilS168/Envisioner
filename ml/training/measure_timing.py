"""Measure actual step times for runtime estimate."""
import sys, time, torch
sys.path.insert(0, "ml")
sys.path.insert(0, "ml/training")
from pathlib import Path
from train import SynthDataset, compute_loss
from hg_furukawa_original_raw import hg_furukawa_original
import torch.nn.functional as F

device = torch.device("cuda")
DATA_DIR = Path("ml/training/synth_pilot")
all_idx = sorted(int(f.name.split("_")[0]) for f in DATA_DIR.glob("*_image.png"))

raw = torch.load("ml/baseline_frozen/model_best_val_loss_var.pkl", map_location="cpu", weights_only=False)
# Handle training dict wrapper
state_dict = raw.get("model_state_dict") or raw.get("model_state") or raw
n = state_dict["conv4_.bias"].shape[0]
model = hg_furukawa_original(n_classes=n).to(device)
model.load_state_dict(state_dict, strict=True)

ds = SynthDataset(DATA_DIR, all_idx[:2], augment=False)
opt = torch.optim.AdamW(model.parameters(), lr=1e-5)

# Warmup
batch2 = ds.collate([ds[0], ds[1]])
x2 = batch2["image"].to(device)
r2 = batch2["room_seg"].to(device)
i2 = batch2["icon_seg"].to(device)
m2 = batch2["icon_mask"].to(device)
with torch.no_grad(): _ = model(x2)

# Measure 3 train steps (batch=2) and average
times_train = []
model.train()
for _ in range(3):
    opt.zero_grad()
    t0 = time.perf_counter()
    out = model(x2)
    loss, _, _ = compute_loss(out, r2, i2, m2)
    loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
    opt.step()
    times_train.append((time.perf_counter()-t0)*1000)
train_ms = sum(times_train)/len(times_train)
print(f"Train step (batch=2, avg 3 runs): {train_ms:.0f}ms")

# Measure 3 val steps (batch=1) and average
times_val = []
model.eval()
batch1 = ds.collate([ds[0]])
x1 = batch1["image"].to(device)
r1 = batch1["room_seg"].to(device)
i1 = batch1["icon_seg"].to(device)
m1 = batch1["icon_mask"].to(device)
for _ in range(3):
    t0 = time.perf_counter()
    with torch.no_grad():
        out = model(x1)
        compute_loss(out, r1, i1, m1)
    times_val.append((time.perf_counter()-t0)*1000)
val_ms = sum(times_val)/len(times_val)
print(f"Val step (batch=1, avg 3 runs): {val_ms:.0f}ms")

# Checkpoint save time
import tempfile, os
ckpt_tmp = Path("ml/training/checkpoints/_timing_test.pt")
t0 = time.perf_counter()
torch.save({"model_state_dict": model.state_dict()}, str(ckpt_tmp))
ckpt_ms = (time.perf_counter()-t0)*1000
ckpt_tmp.unlink()
print(f"Checkpoint save time: {ckpt_ms:.0f}ms")

print()
# Estimates for 500 samples
batch_size = 2
n_train = 400  # 500 * 0.8
n_val   = 100  # 500 * 0.2
steps_per_epoch = n_train // batch_size  # 200
val_steps_epoch = n_val   # batch=1 for val
print(f"--- 500-sample run estimate (80/20 split) ---")
print(f"  train steps/epoch: {steps_per_epoch}")
print(f"  val steps/epoch:   {val_steps_epoch}")
train_epoch_s  = steps_per_epoch * train_ms / 1000
val_epoch_s    = val_steps_epoch * val_ms / 1000
ckpt_epoch_s   = ckpt_ms * 2 / 1000  # save best + last each epoch
epoch_total_s  = train_epoch_s + val_epoch_s + ckpt_epoch_s
print(f"  train time/epoch:  {train_epoch_s:.1f}s")
print(f"  val time/epoch:    {val_epoch_s:.1f}s")
print(f"  checkpoint/epoch:  {ckpt_epoch_s:.1f}s")
print(f"  total/epoch:       {epoch_total_s:.1f}s  ({epoch_total_s/60:.1f}min)")
print(f"  20 epochs:         {epoch_total_s*20/60:.1f}min")
print(f"   1 epoch:          {epoch_total_s/60:.1f}min")
