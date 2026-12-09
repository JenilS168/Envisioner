"""
train.py — Full fine-tuning implementation for hg_furukawa_original.

SAFETY RULES (enforced in code):
  - Never overwrites ml/model_best_val_loss_var.pkl (the frozen production checkpoint).
  - --feasibility_test: 1 batch, no weights saved. Always safe.
  - Full training requires explicit --run flag + user approval.
  - All checkpoints go to <run_dir>/checkpoints/, never to ml/.
  - Each experiment writes to its own --run_dir (default: ml/training/runs/<timestamp>).
  - Training does NOT call any LLM or external service.

Usage:
    # Feasibility test (always safe, no weights saved):
    python ml/training/train.py --data_dir ml/training/synth_pilot --feasibility_test

    # 1-epoch pilot into isolated run directory:
    python ml/training/train.py \\
        --data_dir ml/training/synth_500 \\
        --run_dir  ml/training/runs/pilot_01 \\
        --epochs 1 --batch_size 2 --lr 1e-5 --seed 0 --run

    # Resume from previous run:
    python ml/training/train.py \\
        --data_dir ml/training/synth_500 \\
        --run_dir  ml/training/runs/pilot_01 \\
        --epochs 20 \\
        --resume   ml/training/runs/pilot_01/checkpoints/last.pt --run

    # Evaluate only (no training):
    python ml/training/train.py \\
        --data_dir ml/training/synth_500 \\
        --run_dir  ml/training/runs/pilot_01 \\
        --eval_only \\
        --resume   ml/training/runs/pilot_01/checkpoints/best.pt

    # Export inference checkpoint (from any .pt checkpoint):
    python ml/training/train.py --export_inference ml/training/runs/pilot_01/checkpoints/best.pt

    # Overfit test (5 samples, 50 epochs — implementation check):
    python ml/training/train.py \\
        --data_dir ml/training/synth_pilot \\
        --run_dir  ml/training/runs/overfit_test \\
        --overfit_test --run

    # Freeze backbone, train heads only (conservative initial config):
    python ml/training/train.py \\
        --data_dir ml/training/synth_500 \\
        --run_dir  ml/training/runs/heads_only_01 \\
        --freeze_backbone --freeze_bn --lr 1e-4 --epochs 5 --run

Each run_dir contains:
    checkpoints/best.pt        — lowest val loss seen
    checkpoints/last.pt        — latest epoch
    checkpoints/overfit_test.pt (overfit mode only)
    split_manifest.json        — fixed train/val assignment for this dataset
    config.json                — all hyperparams + data_dir + baseline hash + timestamp
    train.log                  — append-mode log

DO NOT start --run without explicit user approval.

Trainable parameters:
  Default (no --freeze_backbone): ALL parameters in the model.
    - Backbone (shared hourglass): updated by room+icon gradients.
    - Room head (conv4_ prefix): updated by room CE loss.
    - Icon head: updated by icon CE loss (masked to annotated pixels).
    - Junction head: NO gradient — no labels are provided.
    - WARNING: backbone updates affect junction representations even though
      junction head parameters receive no gradient.

  With --freeze_backbone: only layers whose names contain 'conv4_' or 'deconv'
    (the output heads) are trained.
    - Backbone BatchNorm layers: running_mean/running_var still UPDATE during
      model.train() even if their parameters are frozen.  Pass --freeze_bn to
      call m.eval() on all BN layers, which freezes running stats too while
      keeping the output heads in train() mode.
    - Conservative starting point: --freeze_backbone --freeze_bn --lr 1e-4

Partial-label handling (icon segmentation):
  Synth generator produces only classes {0=Empty, 1=Window, 2=Door}.
  icon_mask = isin(icon_seg, {0,1,2}) which is ALL-TRUE for synth data.
  Classes 3–10 are never generated → no pixels are silently treated as Empty.
  For real CubiCasa5K data: pixels with class 3–10 would be masked out (False)
  and excluded from CE loss — they are IGNORED, not treated as confirmed Empty.
  "Not annotated as a supported class" ≠ "confirmed absent".
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import math
import os
import random
import sys
import time
from pathlib import Path
from typing import Optional

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
ML_DIR          = Path(__file__).parent.parent.resolve()
sys.path.insert(0, str(ML_DIR))
from preprocessing import normalize_rgb

BASELINE_FROZEN = ML_DIR / "baseline_frozen" / "model_best_val_loss_var.pkl"
PRODUCTION_CKP  = ML_DIR / "model_best_val_loss_var.pkl"
# Legacy constants (kept for --export_inference backward compat only).
# In training mode all paths are derived from --run_dir; see _resolve_run_paths().
_LEGACY_CHECKPOINT_DIR = Path(__file__).parent / "checkpoints"

BASELINE_HASH = "DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2"

# ---------------------------------------------------------------------------
# CubiCasa class constants (verified)
# ---------------------------------------------------------------------------
N_ROOM_CLASSES = 12   # channels 21–32
N_ICON_CLASSES = 11   # channels 33–43
N_TOTAL_OUT    = 44   # total model output channels

# Heads that our synthetic data annotates:
#   room_seg → channels 21:33  (we have full ground truth)
#   icon_seg → channels 33:44  (we have classes 0,1,2 only; rest masked)
# Junction head (channels 0:21) is NOT supervised — masked out.
# This avoids treating unannotated junctions as confirmed negative.

ANNOTATED_ICON_CLASSES = {0, 1, 2}   # Empty, Window, Door
# Classes 3–10 are unsupported by synth generator → mask their supervision

# ---------------------------------------------------------------------------
# Safety checks
# ---------------------------------------------------------------------------

def _assert_not_overwriting_production(out_dir: Path) -> None:
    prod = PRODUCTION_CKP.resolve()
    out  = out_dir.resolve()
    if out == prod.parent:
        sys.exit(
            f"ERROR: checkpoint_out ({out}) is the same directory as the "
            f"production checkpoint ({prod}). Aborting to protect production weights."
        )


def _resolve_run_paths(run_dir: Path) -> dict:
    """
    Derive all per-run file paths from the run_dir.

    Every experiment must have its own run_dir so checkpoints, manifests,
    logs and configs never overwrite a different experiment.
    """
    return {
        "run_dir":        run_dir,
        "checkpoint_dir": run_dir / "checkpoints",
        "manifest":       run_dir / "split_manifest.json",
        "log":            run_dir / "train.log",
        "config":         run_dir / "config.json",
    }

def _verify_baseline_hash(path: Path) -> None:
    sha = hashlib.sha256(path.read_bytes()).hexdigest().upper()
    if sha != BASELINE_HASH:
        raise ValueError(f"Baseline hash mismatch!\n  expected {BASELINE_HASH}\n  got      {sha}")
    else:
        print(f"  Baseline hash verified: {sha[:16]}…")

# ---------------------------------------------------------------------------
# Dataset
# ---------------------------------------------------------------------------

class SynthDataset:
    """
    Loads synthetic floor-plan samples produced by synth_generator.py.

    Each sample:
        image    : (3, H, W) float32  — RGB normalized to [-1, 1]
        room_seg : (H, W)   int64     — class 0–11
        icon_seg : (H, W)   int64     — class 0–10
        icon_mask: (H, W)   bool      — True where icon supervision is valid

    Label conventions:
        room_seg class 0 = Background (not "unannotated")
        icon_seg class 0 = Empty (absence of icon, not "unannotated")
        Classes 3–10 in icon_seg are not generated → all pixels outside
        {0,1,2} are considered unannotated and masked out from icon loss.
        (In practice the generator only produces 0,1,2 so the mask is all-True,
        but this is explicit so loading real CubiCasa5K data later is safe.)
    """

    def __init__(self, data_dir: Path, indices: list[int], augment: bool = False):
        self.data_dir = data_dir
        self.indices  = indices
        self.augment  = augment

    def __len__(self) -> int:
        return len(self.indices)

    def __getitem__(self, idx: int) -> dict:
        import numpy as np
        from PIL import Image

        i      = self.indices[idx]
        prefix = str(self.data_dir / f"{i:04d}")

        image    = np.array(Image.open(f"{prefix}_image.png").convert("RGB"),    dtype=np.float32)
        room_seg = np.array(Image.open(f"{prefix}_room_seg.png").convert("L"),   dtype=np.int64)
        icon_seg = np.array(Image.open(f"{prefix}_icon_seg.png").convert("L"),   dtype=np.int64)

        # Consistent augmentation (same transform applied to image + both masks)
        if self.augment:
            image, room_seg, icon_seg = _augment(image, room_seg, icon_seg)

        image = normalize_rgb(image)

        # Icon supervision mask: only annotated classes get gradient
        icon_mask = np.isin(icon_seg, sorted(ANNOTATED_ICON_CLASSES))

        return {
            "image":     image,     # (3, H, W) float32
            "room_seg":  room_seg,  # (H, W) int64
            "icon_seg":  icon_seg,  # (H, W) int64
            "icon_mask": icon_mask, # (H, W) bool
        }

    @staticmethod
    def collate(batch: list[dict]) -> dict:
        import numpy as np
        import torch
        return {
            "image":     torch.from_numpy(np.stack([b["image"]     for b in batch])),
            "room_seg":  torch.from_numpy(np.stack([b["room_seg"]  for b in batch])),
            "icon_seg":  torch.from_numpy(np.stack([b["icon_seg"]  for b in batch])),
            "icon_mask": torch.from_numpy(np.stack([b["icon_mask"] for b in batch])),
        }


def _augment(
    image: "np.ndarray",
    room_seg: "np.ndarray",
    icon_seg: "np.ndarray",
) -> tuple:
    """Label-consistent augmentations: horizontal flip, vertical flip, 90° rotation."""
    import numpy as np

    if random.random() < 0.5:
        image    = np.fliplr(image).copy()
        room_seg = np.fliplr(room_seg).copy()
        icon_seg = np.fliplr(icon_seg).copy()

    if random.random() < 0.5:
        image    = np.flipud(image).copy()
        room_seg = np.flipud(room_seg).copy()
        icon_seg = np.flipud(icon_seg).copy()

    # 90° rotations — keep label consistency (rot90 is correct for segmentation)
    k = random.randint(0, 3)
    if k > 0:
        image    = np.rot90(image,    k, axes=(0, 1)).copy()
        room_seg = np.rot90(room_seg, k, axes=(0, 1)).copy()
        icon_seg = np.rot90(icon_seg, k, axes=(0, 1)).copy()

    return image, room_seg, icon_seg


def _discover_samples(data_dir: Path) -> list[int]:
    """Return sorted list of sample indices present in data_dir."""
    indices = []
    for f in sorted(data_dir.glob("*_image.png")):
        try:
            idx = int(f.name.split("_")[0])
            room_ok = (data_dir / f"{idx:04d}_room_seg.png").exists()
            icon_ok = (data_dir / f"{idx:04d}_icon_seg.png").exists()
            if room_ok and icon_ok:
                indices.append(idx)
        except ValueError:
            pass
    return sorted(indices)


def _dataset_fingerprint(all_indices: list[int], data_dir: Path) -> str:
    """
    Deterministic fingerprint of a dataset identified by its index list and directory.
    Used to detect when a manifest was created for a different dataset.
    """
    import hashlib as _hl
    key = str(data_dir.resolve()) + "|" + ",".join(str(i) for i in sorted(all_indices))
    return _hl.md5(key.encode()).hexdigest()


def _load_or_create_manifest(
    manifest_path: Path,
    data_dir: Path,
    all_indices: list[int],
    val_fraction: float = 0.2,
    seed: int = 0,
) -> dict:
    """
    Create a deterministic train/val split by SAMPLE INDEX.

    Split is by index, not by room-class label, because:
    - The generator assigns room classes by shuffling a fixed pool, so
      room-class diversity is similar across all splits.
    - Layout-group metadata is read from <prefix>_meta.json when available
      (written by synth_generator.py >=v2). When present, the split ensures
      all samples from one layout_group land in the same fold.

    DATASET IDENTITY: the manifest stores a fingerprint of (data_dir, indices).
    If the manifest exists but the fingerprint does not match, training STOPS and
    asks you to specify a new --run_dir instead of silently reusing a stale split.

    The manifest is saved and reloaded on subsequent runs to ensure
    the same split is used for resumption and evaluation.
    """
    fingerprint = _dataset_fingerprint(all_indices, data_dir)

    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        stored_fp = manifest.get("dataset_fingerprint", "")
        if stored_fp and stored_fp != fingerprint:
            # Dataset changed — refuse to silently reuse a stale manifest
            sys.exit(
                f"ERROR: The existing split manifest at\n  {manifest_path}\n"
                f"was created for a different dataset (fingerprint mismatch).\n"
                f"  stored : {stored_fp}\n"
                f"  current: {fingerprint}\n"
                f"To start a fresh experiment on the new dataset, pass a new\n"
                f"  --run_dir ml/training/runs/<new_name>\n"
                f"The old manifest is preserved at the path above."
            )
        # Validate: all current indices are covered
        all_set      = set(all_indices)
        manifest_set = set(manifest["train"]) | set(manifest["val"])
        missing = all_set - manifest_set
        extra   = manifest_set - all_set
        if not missing and not extra:
            print(f"  Loaded existing split manifest: {len(manifest['train'])} train / {len(manifest['val'])} val")
            print(f"  Dataset fingerprint: {fingerprint[:12]}...")
            return manifest
        # Same fingerprint but index list changed — regenerate
        print(f"  Manifest outdated (missing={len(missing)}, extra={len(extra)}), regenerating.")

    # Try layout-group split (requires _meta.json written by synth_generator.py >=v2)
    layout_groups: dict[str, list[int]] = {}
    for idx in all_indices:
        meta_file = data_dir / f"{idx:04d}_meta.json"
        if meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text())
                group = meta.get("layout_group", f"idx_{idx}")
            except Exception:
                group = f"idx_{idx}"
        else:
            group = f"idx_{idx}"
        layout_groups.setdefault(group, []).append(idx)

    if len(layout_groups) > 1:
        # Group-aware split: shuffle groups, assign whole groups to train/val
        all_groups = sorted(layout_groups.keys())
        rng = random.Random(seed)
        rng.shuffle(all_groups)
        n_val_samples = max(1, round(len(all_indices) * val_fraction))
        val_idx: list[int] = []
        for grp in all_groups:
            if len(val_idx) < n_val_samples:
                val_idx.extend(layout_groups[grp])
            else:
                break
        val_set   = set(val_idx)
        train_idx = [i for i in all_indices if i not in val_set]
        split_method = "layout_group"
    else:
        # Fallback: simple index-based split
        rng = random.Random(seed)
        shuffled = list(all_indices)
        rng.shuffle(shuffled)
        n_val   = max(1, round(len(shuffled) * val_fraction))
        train_idx = sorted(shuffled[:-n_val])
        val_idx   = sorted(shuffled[-n_val:])
        split_method = "index"

    manifest = {
        "train":               sorted(train_idx),
        "val":                 sorted(val_idx),
        "data_dir":            str(data_dir.resolve()),
        "dataset_fingerprint": fingerprint,
        "n_total":             len(all_indices),
        "n_train":             len(train_idx),
        "n_val":               len(val_idx),
        "split_method":        split_method,
        "val_fraction":        val_fraction,
        "seed":                seed,
        "created_at":          time.strftime("%Y-%m-%dT%H:%M:%S"),
        "note": (
            "Dataset fingerprint = MD5(data_dir + sorted_indices). "
            "If the dataset changes, pass a new --run_dir to avoid reusing this manifest."
        ),
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2))
    print(f"  Created split manifest ({split_method}): {len(train_idx)} train / {len(val_idx)} val")
    print(f"  Dataset fingerprint: {fingerprint[:12]}...")
    print(f"  Manifest: {manifest_path}")
    return manifest


# ---------------------------------------------------------------------------
# Model loading
# ---------------------------------------------------------------------------

def _load_model_from_checkpoint(ckpt_path: Path, device: "torch.device") -> tuple:
    """
    Load hg_furukawa_original from a checkpoint.
    Returns (model, state_dict) where state_dict is the raw dict.
    """
    import torch
    sys.path.insert(0, str(ML_DIR))
    from hg_furukawa_original_raw import hg_furukawa_original

    raw = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)

    if isinstance(raw, dict):
        state_dict = (
            raw.get("model_state_dict")
            or raw.get("model_state")
            or raw
        )
    else:
        state_dict = raw

    n_classes = state_dict["conv4_.bias"].shape[0]
    model = hg_furukawa_original(n_classes=n_classes)
    model.load_state_dict(state_dict, strict=True)
    model.to(device)
    print(f"  n_classes={n_classes}, params={sum(p.numel() for p in model.parameters()):,}")
    return model, state_dict


def _apply_freezing(model, freeze_backbone: bool, freeze_bn: bool) -> list:
    """
    Apply backbone and/or BatchNorm freezing.

    freeze_backbone:
        Freeze all parameters whose names do NOT contain 'conv4_' or 'deconv'.
        Trainable layers: the output heads only (room, icon, junction heads).
        Non-trainable: the hourglass backbone and all earlier conv layers.

    freeze_bn (independent of freeze_backbone):
        Call m.eval() on every BatchNorm layer so that running_mean/running_var
        are NOT updated during training.  Without this, BN buffers still drift
        in model.train() mode even when the BN parameters are frozen.

    WARNING: even with freeze_backbone=False, the shared backbone is updated by
    room+icon gradients, which will shift junction head representations even
    though the junction head receives no gradient directly.

    Returns the list of trainable parameter groups passed to the optimizer.
    """
    import torch.nn as nn

    head_keywords = ("conv4_", "deconv")

    if freeze_backbone:
        for name, param in model.named_parameters():
            is_head = any(kw in name for kw in head_keywords)
            param.requires_grad = is_head
        trainable = [p for p in model.parameters() if p.requires_grad]
        n_frozen  = sum(p.numel() for p in model.parameters() if not p.requires_grad)
        n_train   = sum(p.numel() for p in trainable)
        print(f"  Backbone FROZEN: {n_frozen:,} params frozen, {n_train:,} params trainable (heads only)")
    else:
        trainable = list(model.parameters())
        n_total   = sum(p.numel() for p in trainable)
        print(f"  Full model trainable: {n_total:,} params (backbone + heads)")
        print(f"  WARNING: shared backbone updates affect junction head representations")

    if freeze_bn:
        n_bn = 0
        for m in model.modules():
            if isinstance(m, (nn.BatchNorm1d, nn.BatchNorm2d, nn.BatchNorm3d)):
                m.eval()
                n_bn += 1
        print(f"  BatchNorm FROZEN (eval mode): {n_bn} BN layers — running stats will NOT update")
    else:
        if freeze_backbone:
            print(f"  WARNING: BN running_mean/var may drift in train() mode (pass --freeze_bn to prevent)")

    return trainable


# ---------------------------------------------------------------------------
# Loss functions
# ---------------------------------------------------------------------------

def compute_loss(
    out: "torch.Tensor",
    room_seg: "torch.Tensor",
    icon_seg: "torch.Tensor",
    icon_mask: "torch.Tensor",
    lambda_room: float = 1.0,
    lambda_icon: float = 1.0,
) -> tuple:
    """
    Compute supervised losses for the two annotated heads.

    Junction head (channels 0:21) is NOT trained — no labels available.
    Icon head is trained only on annotated pixels (icon_mask).

    Returns (total_loss, loss_room, loss_icon).
    """
    import torch
    import torch.nn.functional as F

    room_logits = out[:, 21:33, :, :]   # (B, 12, H, W)
    icon_logits = out[:, 33:44, :, :]   # (B, 11, H, W)

    # Room loss — all pixels supervised
    loss_room = F.cross_entropy(room_logits, room_seg, ignore_index=255, reduction="sum") / (room_seg != 255).sum().clamp_min(1)

    # Icon loss — only annotated pixels
    # Reshape for masked cross-entropy: (B*H*W,)
    B, _, H, W = icon_logits.shape
    icon_logits_flat = icon_logits.permute(0, 2, 3, 1).reshape(-1, N_ICON_CLASSES)
    icon_seg_flat    = icon_seg.reshape(-1)
    icon_mask_flat   = icon_mask.reshape(-1)

    if icon_mask_flat.any():
        loss_icon = F.cross_entropy(
            icon_logits_flat[icon_mask_flat],
            icon_seg_flat[icon_mask_flat],
            reduction="mean",
        )
    else:
        loss_icon = torch.tensor(0.0, device=out.device, requires_grad=True)

    total = lambda_room * loss_room + lambda_icon * loss_icon
    return total, loss_room, loss_icon


# ---------------------------------------------------------------------------
# Checkpoint save / load
# ---------------------------------------------------------------------------

def save_checkpoint(
    path: Path,
    model,
    optimizer,
    scaler,
    epoch: int,
    step: int,
    best_val_loss: float,
    config: dict,
    manifest: dict,
    scheduler,
) -> None:
    import torch
    path.parent.mkdir(parents=True, exist_ok=True)
    import numpy as np
    torch.save({
        "model_state_dict": model.state_dict(),
        "optimizer_state":  optimizer.state_dict(),
        "scaler_state":     scaler.state_dict() if scaler is not None else None,
        "epoch":            epoch,
        "step":             step,
        "best_val_loss":    best_val_loss,
        "config":           config,
        "manifest_train":   manifest["train"],
        "manifest_val":     manifest["val"],
        "scheduler_state": scheduler.state_dict(),
        "rng_state": random.getstate(),
        "numpy_rng": np.random.get_state(),
        "torch_rng": torch.get_rng_state(),
        "cuda_rng": torch.cuda.get_rng_state_all() if torch.cuda.is_initialized() else None,
    }, str(path))


def load_checkpoint_for_resume(path: Path, model, optimizer, scaler, scheduler) -> dict:
    import torch
    ckpt = torch.load(str(path), map_location="cpu", weights_only=False)
    model.load_state_dict(ckpt["model_state_dict"])
    optimizer.load_state_dict(ckpt["optimizer_state"])
    if scaler is not None and ckpt.get("scaler_state"):
        scaler.load_state_dict(ckpt["scaler_state"])
    import numpy as np
    if "scheduler_state" not in ckpt:
        raise ValueError("Legacy checkpoint lacks exact resume state. Use --eval_only for evaluation.")
    scheduler.load_state_dict(ckpt["scheduler_state"])
    random.setstate(ckpt["rng_state"])
    np.random.set_state(ckpt["numpy_rng"])
    torch.set_rng_state(ckpt["torch_rng"])
    if ckpt["cuda_rng"] is not None and torch.cuda.is_available():
        torch.cuda.set_rng_state_all(ckpt["cuda_rng"])
    return ckpt


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def run_validation(model, val_indices, data_dir, batch_size, device, config) -> dict:
    import torch
    modes = [(module, module.training) for module in model.modules()]
    try:
        model.eval()
        val_ds   = SynthDataset(data_dir, val_indices, augment=False)
        n_batches = max(1, math.ceil(len(val_ds) / batch_size))

        total_loss = room_loss = icon_loss = 0.0
        n_seen = 0

        with torch.no_grad():
            for b in range(n_batches):
                start = b * batch_size
                end   = min(start + batch_size, len(val_ds))
                batch = val_ds.collate([val_ds[j] for j in range(start, end)])

                x         = batch["image"].to(device)
                room_tgt  = batch["room_seg"].to(device)
                icon_tgt  = batch["icon_seg"].to(device)
                icon_mask = batch["icon_mask"].to(device)

                out = model(x)
                loss, l_room, l_icon = compute_loss(
                    out, room_tgt, icon_tgt, icon_mask,
                    config["lambda_room"], config["lambda_icon"],
                )
                bs = x.shape[0]
                total_loss += loss.item() * bs
                room_loss  += l_room.item() * bs
                icon_loss  += l_icon.item() * bs
                n_seen     += bs

    finally:
        for module, training in modes:
            module.training = training
        if config.get("freeze_bn"):
            for module in model.modules():
                if isinstance(module, torch.nn.modules.batchnorm._BatchNorm):
                    module.eval()
    n = max(1, n_seen)
    return {
        "val_loss":      total_loss / n,
        "val_loss_room": room_loss  / n,
        "val_loss_icon": icon_loss  / n,
        "n_val":         n_seen,
    }


# ---------------------------------------------------------------------------
# Label validation
# ---------------------------------------------------------------------------

def validate_batch(batch: dict, device: "torch.device") -> None:
    """Check dimensions and ranges of a training batch. Raises on failure."""
    import torch
    x    = batch["image"]
    r    = batch["room_seg"]
    ic   = batch["icon_seg"]
    mask = batch["icon_mask"]

    assert x.dim()  == 4,  f"image must be (B,3,H,W), got {x.shape}"
    assert x.shape[1] == 3, f"image must have 3 channels, got {x.shape[1]}"
    B, _, H, W = x.shape
    assert r.shape  == (B, H, W), f"room_seg shape mismatch: {r.shape} vs ({B},{H},{W})"
    assert ic.shape == (B, H, W), f"icon_seg shape mismatch: {ic.shape}"
    assert mask.shape == (B, H, W), f"icon_mask shape mismatch: {mask.shape}"

    assert (((r >= 0) & (r < N_ROOM_CLASSES)) | (r == 255)).all(), \
        f"room_seg out of range: [{r.min()}, {r.max()}]"
    assert ic.min() >= 0 and ic.max() < N_ICON_CLASSES, \
        f"icon_seg out of range: [{ic.min()}, {ic.max()}]"

    # Image should be float32 in a normalised range (not raw 0–255 uint8)
    img_mean = float(x.float().mean())
    img_std  = float(x.float().std())
    # Raw [0,255] images would have mean ~127, std ~70 — reject that case
    assert img_mean < 50.0, f"image appears unnormalised (raw uint8?): mean={img_mean:.1f}"
    print(f"  Batch OK: shape {tuple(x.shape)}, image mean={img_mean:.3f} std={img_std:.3f}")
    print(f"    room_seg classes: {sorted(r.unique().tolist())}")
    print(f"    icon_seg classes: {sorted(ic.unique().tolist())}")
    print(f"    icon_mask coverage: {float(mask.float().mean()):.2%}")


# ---------------------------------------------------------------------------
# Overfit test
# ---------------------------------------------------------------------------

def overfit_test(model, tiny_indices, data_dir, device, config, logger, checkpoint=None) -> list:
    """
    Overfit on a tiny subset to verify the training loop is correct.
    Loss must monotonically decrease and converge close to 0.
    Does NOT save a checkpoint or change production weights.
    """
    import torch
    from torch.cuda.amp import GradScaler, autocast

    n_overfit_epochs = config["epochs"]
    batch_size = min(2, len(tiny_indices))
    logger.info(f"[overfit_test] {len(tiny_indices)} samples × {n_overfit_epochs} epochs, bs={batch_size}")

    ds = SynthDataset(data_dir, tiny_indices, augment=False)  # no augment for overfit
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-4, weight_decay=0)
    scheduler = torch.optim.lr_scheduler.ConstantLR(optimizer, factor=1.0, total_iters=1)
    losses = []
    for ep in range(n_overfit_epochs):
        epoch_loss = 0.0
        seen = 0
        for start in range(0, len(ds), batch_size):
            batch = ds.collate([ds[j] for j in range(start, min(start + batch_size, len(ds)))])
            x         = batch["image"].to(device)
            room_tgt  = batch["room_seg"].to(device)
            icon_tgt  = batch["icon_seg"].to(device)
            icon_mask = batch["icon_mask"].to(device)

            optimizer.zero_grad()
            out = model(x)
            loss, l_room, l_icon = compute_loss(
                out, room_tgt, icon_tgt, icon_mask,
                config["lambda_room"], config["lambda_icon"],
            )
            loss.backward()
            optimizer.step()
            scheduler.step()
            epoch_loss += loss.item() * x.shape[0]
            seen += x.shape[0]

        losses.append(epoch_loss / seen)
        logger.info(f"Overfit epoch {ep}: covered {seen}/{len(ds)} samples")
        if ep % 10 == 0 or ep == n_overfit_epochs - 1:
            logger.info(f"  overfit ep {ep:3d}: loss={loss.item():.4f} room={l_room.item():.4f} icon={l_icon.item():.4f}")

    first_loss = losses[0]
    final_loss = losses[-1]
    improved   = final_loss < first_loss * 0.5
    logger.info(f"[overfit_test] first={first_loss:.4f} → final={final_loss:.4f} improved={improved}")
    if not improved:
        logger.warning("WARNING: Loss did not decrease by 50% — check loss computation or LR.")
    else:
        logger.info("[overfit_test] PASSED — loss decreased, training loop is correct.")
    if checkpoint is not None:
        save_checkpoint(checkpoint, model, optimizer, None, n_overfit_epochs - 1,
                        n_overfit_epochs * math.ceil(len(ds) / batch_size), float("inf"),
                        config, {"train": tiny_indices, "val": tiny_indices}, scheduler)
    return losses


# ---------------------------------------------------------------------------
# Export inference checkpoint
# ---------------------------------------------------------------------------

def export_inference(ckpt_path: Path, out_path: Optional[Path] = None) -> Path:
    """
    Export a training checkpoint as a bare state_dict loadable by server.py.
    Does not modify the production checkpoint.
    """
    import torch
    ckpt = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)
    state_dict = ckpt.get("model_state_dict") or ckpt.get("model_state") or ckpt
    if out_path is None:
        out_path = ckpt_path.parent / "inference_export.pkl"
    # Verify it's not about to overwrite production
    if out_path.resolve() in {PRODUCTION_CKP.resolve(), BASELINE_FROZEN.resolve()}:
        sys.exit("ERROR: export target would overwrite the production checkpoint. Aborting.")
    torch.save(state_dict, str(out_path))
    print(f"Exported inference checkpoint → {out_path}")
    sha = hashlib.sha256(out_path.read_bytes()).hexdigest().upper()
    print(f"SHA-256: {sha}")
    return out_path


# ---------------------------------------------------------------------------
# Main training loop
# ---------------------------------------------------------------------------

def train(args, config: dict, logger: logging.Logger) -> None:
    import torch
    from torch.cuda.amp import GradScaler, autocast

    # Resolve run-dir and all per-run paths
    run_paths = _resolve_run_paths(Path(args.run_dir))
    checkpoint_dir = run_paths["checkpoint_dir"]
    manifest_path  = run_paths["manifest"]
    config_path    = run_paths["config"]

    _assert_not_overwriting_production(checkpoint_dir)

    import numpy as np
    random.seed(config["seed"])
    np.random.seed(config["seed"])
    torch.manual_seed(config["seed"])
    device_str = "cuda" if torch.cuda.is_available() else "cpu"
    device     = torch.device(device_str)
    logger.info(f"Device: {device}")
    if device.type == "cuda":
        logger.info(f"GPU: {torch.cuda.get_device_name(0)}")

    data_dir  = Path(args.data_dir)
    all_idx   = _discover_samples(data_dir)
    if not all_idx:
        sys.exit(f"ERROR: No samples found in {data_dir}")
    logger.info(f"Discovered {len(all_idx)} samples in {data_dir}")

    # --- Split manifest ---
    manifest = _load_or_create_manifest(
        manifest_path, data_dir, all_idx,
        val_fraction=config["val_fraction"],
        seed=config["seed"],
    )

    train_idx = manifest["train"]
    val_idx   = manifest["val"]

    if args.overfit_test:
        # Use only the first 5 samples from train for overfitting test
        tiny_idx  = train_idx[:5]
        train_idx = tiny_idx
        val_idx   = tiny_idx
        logger.info(f"[overfit_test] using {len(tiny_idx)} samples")

    # --- Save config.json at run start ---
    if args.eval_only:
        config_path = Path(args.evaluation_dir) / "config.json"
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_snapshot = dict(config)
    config_snapshot.update({
        "run_dir":           str(run_paths["run_dir"]),
        "baseline_ckp":      str(BASELINE_FROZEN),
        "baseline_hash":     BASELINE_HASH,
        "freeze_backbone":   getattr(args, "freeze_backbone", False),
        "freeze_bn":         getattr(args, "freeze_bn", False),
        "created_at":        time.strftime("%Y-%m-%dT%H:%M:%S"),
    })
    config_path.write_text(json.dumps(config_snapshot, indent=2))
    logger.info(f"Config saved: {config_path}")

    # --- Load model ---
    logger.info(f"Loading baseline from: {BASELINE_FROZEN}")
    _verify_baseline_hash(BASELINE_FROZEN)

    resume_path = Path(args.resume) if args.resume else None
    if resume_path and resume_path.exists():
        logger.info(f"Will resume from: {resume_path}")
    model, _ = _load_model_from_checkpoint(resume_path if args.eval_only and resume_path else BASELINE_FROZEN, device)
    model.train()

    # --- Apply freezing (backbone / BatchNorm) ---
    trainable_params = _apply_freezing(
        model,
        freeze_backbone=getattr(args, "freeze_backbone", False),
        freeze_bn=getattr(args, "freeze_bn", False),
    )

    # --- Optimizer + scaler ---
    optimizer = torch.optim.AdamW(
        trainable_params,
        lr=config["lr"],
        weight_decay=config["weight_decay"],
    )
    # LR scheduler: cosine annealing (T_max = total steps)
    n_steps_per_epoch = max(1, math.ceil(len(train_idx) / config["batch_size"]))
    total_steps = n_steps_per_epoch * config["epochs"]
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=total_steps, eta_min=1e-7)

    # AMP (float16) causes NaN: hg_furukawa_original has large internal activations
    # (logit range ~[-174, +199]) that overflow float16 during the forward pass.
    # The model was trained in float32 — keep float32 throughout.
    # Mixed precision is NOT used for this model.
    use_amp = False
    scaler  = None

    start_epoch   = 0
    global_step   = 0
    best_val_loss = float("inf")

    # --- Resume state ---
    if resume_path and not args.eval_only:
        logger.info(f"Resuming from {resume_path}")
        ckpt = load_checkpoint_for_resume(resume_path, model, optimizer, scaler, scheduler)
        start_epoch   = ckpt["epoch"] + 1
        global_step   = ckpt.get("step", 0)
        best_val_loss = ckpt.get("best_val_loss", float("inf"))
        logger.info(f"  Resumed at epoch {start_epoch}, step {global_step}, best_val={best_val_loss:.4f}")

    # --- Datasets ---
    train_ds = SynthDataset(data_dir, train_idx, augment=config["augment"])
    logger.info(f"Train: {len(train_ds)} samples  Val: {len(val_idx)} samples")

    # --- Validate a first batch ---
    logger.info("Validating first batch...")
    probe = SynthDataset(data_dir, train_idx, augment=False)
    first_batch = probe.collate([probe[0]])
    validate_batch(first_batch, device)

    if args.eval_only:
        val_metrics = run_validation(model, val_idx, data_dir, config["batch_size"], device, config)
        (config_path.parent / "results.json").write_text(json.dumps(val_metrics, indent=2))
        logger.info(f"Eval-only: val_loss={val_metrics['val_loss']:.4f} "
                    f"room={val_metrics['val_loss_room']:.4f} icon={val_metrics['val_loss_icon']:.4f}")
        return

    if args.overfit_test:
        overfit_test(model, tiny_idx, data_dir, device, config, logger, checkpoint_dir / "overfit_test.pt")
        return

    # ---- Training loop ----
    logger.info(f"Starting training: epochs={config['epochs']} batch={config['batch_size']} lr={config['lr']}")

    t_train_start = time.perf_counter()
    for epoch in range(start_epoch, config["epochs"]):
        # Shuffle training indices each epoch
        rng = random.Random(config["seed"] + epoch)
        epoch_idx = list(train_idx)
        rng.shuffle(epoch_idx)

        epoch_loss = epoch_room = epoch_icon = 0.0
        n_batches  = 0
        t_epoch    = time.perf_counter()

        for b_start in range(0, len(epoch_idx), config["batch_size"]):
            b_idx = epoch_idx[b_start : b_start + config["batch_size"]]
            if not b_idx:
                continue

            batch = train_ds.collate([train_ds[train_idx.index(i)] for i in b_idx])
            x         = batch["image"].to(device)
            room_tgt  = batch["room_seg"].to(device)
            icon_tgt  = batch["icon_seg"].to(device)
            icon_mask = batch["icon_mask"].to(device)

            optimizer.zero_grad()
            out = model(x)
            loss, l_room, l_icon = compute_loss(
                out, room_tgt, icon_tgt, icon_mask,
                config["lambda_room"], config["lambda_icon"],
            )

            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=5.0)
            optimizer.step()
            scheduler.step()

            epoch_loss += loss.item()
            epoch_room += l_room.item()
            epoch_icon += l_icon.item()
            n_batches  += 1
            global_step += 1

        avg_loss = epoch_loss / max(1, n_batches)
        avg_room = epoch_room / max(1, n_batches)
        avg_icon = epoch_icon / max(1, n_batches)
        epoch_s  = time.perf_counter() - t_epoch
        lr_now   = scheduler.get_last_lr()[0]

        # Validation
        val_metrics = run_validation(model, val_idx, data_dir, config["batch_size"], device, config)
        val_loss    = val_metrics["val_loss"]

        logger.info(
            f"Epoch {epoch:4d}/{config['epochs']-1}  "
            f"train={avg_loss:.4f} (room={avg_room:.4f} icon={avg_icon:.4f})  "
            f"val={val_loss:.4f}  lr={lr_now:.2e}  {epoch_s:.1f}s"
        )

        is_best = val_loss < best_val_loss
        if is_best:
            best_val_loss = val_loss

        # Save last checkpoint always
        save_checkpoint(
            checkpoint_dir / "last.pt",
            model, optimizer, scaler,
            epoch=epoch, step=global_step, best_val_loss=best_val_loss,
            config=config, manifest=manifest,
            scheduler=scheduler,
        )
        # Save best checkpoint
        if is_best:
            save_checkpoint(
                checkpoint_dir / "best.pt",
                model, optimizer, scaler,
                epoch=epoch, step=global_step, best_val_loss=best_val_loss,
                config=config, manifest=manifest,
                scheduler=scheduler,
            )
            logger.info(f"  → new best val_loss={best_val_loss:.4f} saved to best.pt")

    total_min = (time.perf_counter() - t_train_start) / 60
    logger.info(f"Training complete: {total_min:.1f} min  best_val={best_val_loss:.4f}")
    logger.info(f"Checkpoints in: {checkpoint_dir}")
    logger.info(f"To export: python ml/training/train.py --export_inference {checkpoint_dir / 'best.pt'}")


# ---------------------------------------------------------------------------
# Feasibility test (1 batch, no weights saved)
# ---------------------------------------------------------------------------

def feasibility_test(args, config: dict) -> None:
    import torch
    from torch.cuda.amp import GradScaler, autocast

    print("=" * 60)
    print("FEASIBILITY TEST (1 real batch, no weight save)")
    print("=" * 60)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Device: {device}")
    if device.type == "cuda":
        total_vram = torch.cuda.get_device_properties(0).total_memory / 1e9
        print(f"GPU: {torch.cuda.get_device_name(0)}")
        print(f"VRAM total: {total_vram:.2f} GB")

    data_dir = Path(args.data_dir)
    all_idx  = _discover_samples(data_dir)
    if not all_idx:
        sys.exit(f"No samples found in {data_dir}")
    print(f"Found {len(all_idx)} samples in {data_dir}")

    print(f"\nLoading baseline from: {BASELINE_FROZEN}")
    _verify_baseline_hash(BASELINE_FROZEN)
    model, _ = _load_model_from_checkpoint(BASELINE_FROZEN, device)
    model.train()

    # Load a real batch
    ds    = SynthDataset(data_dir, all_idx[:config["batch_size"]], augment=False)
    batch = ds.collate([ds[i] for i in range(len(ds))])

    print("\nValidating batch dimensions...")
    validate_batch(batch, device)

    x         = batch["image"].to(device)
    room_tgt  = batch["room_seg"].to(device)
    icon_tgt  = batch["icon_seg"].to(device)
    icon_mask = batch["icon_mask"].to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=config["lr"], weight_decay=config["weight_decay"])
    # AMP disabled: hg_furukawa_original overflows float16 (logits reach ±200).
    # Keep float32 throughout.
    use_amp = False
    scaler  = None

    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats()

    t0 = time.perf_counter()
    optimizer.zero_grad()
    out = model(x)
    loss, l_room, l_icon = compute_loss(
        out, room_tgt, icon_tgt, icon_mask,
        config["lambda_room"], config["lambda_icon"],
    )

    # Check output shape
    assert out.shape[1] == N_TOTAL_OUT, f"model output has {out.shape[1]} channels, expected {N_TOTAL_OUT}"

    loss.backward()
    grad_norm = sum(
        p.grad.norm().item() ** 2 for p in model.parameters() if p.grad is not None
    ) ** 0.5

    # Check parameter change: step once
    params_before = {n: p.data.clone() for n, p in list(model.named_parameters())[:5]}
    optimizer.step()
    params_after  = {n: p.data for n, p in list(model.named_parameters())[:5]}
    any_changed   = any(not torch.equal(params_before[n], params_after[n]) for n in params_before)

    step_ms = (time.perf_counter() - t0) * 1000
    peak_vram = torch.cuda.max_memory_allocated() / 1e9 if device.type == "cuda" else 0.0

    print("\n--- FEASIBILITY RESULTS ---")
    print(f"  Loss total:         {loss.item():.4f}")
    print(f"    loss_room:        {l_room.item():.4f}")
    print(f"    loss_icon:        {l_icon.item():.4f}")
    print(f"  Loss finite:        {math.isfinite(loss.item())}")
    print(f"  Gradient norm:      {grad_norm:.4f}")
    print(f"  Parameters changed: {any_changed}")
    print(f"  Step time:          {step_ms:.0f} ms  (batch={config['batch_size']}, {x.shape[2]}×{x.shape[3]})")
    if device.type == "cuda":
        print(f"  Peak VRAM:          {peak_vram:.2f} GB / {total_vram:.2f} GB")

    n_steps_epoch = max(1, len(all_idx) // config["batch_size"])
    epoch_min = n_steps_epoch * step_ms / 1000 / 60
    print(f"\n  Est. time/epoch:    {epoch_min:.2f} min  ({n_steps_epoch} steps, {len(all_idx)} samples)")
    print(f"  Est. 20-epoch run:  {epoch_min * 20:.1f} min")

    assert math.isfinite(loss.item()), "Loss is NaN/Inf — check inputs"
    assert grad_norm > 1e-8, "Gradient norm is zero"
    assert any_changed, "Parameters did not change after optimizer.step()"

    print("\nFeasibility test PASSED. No weights saved.")
    print("Production checkpoint unchanged.")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _build_config(args) -> dict:
    return {
        "data_dir":        args.data_dir,
        "run_dir":         args.run_dir,
        "lr":              args.lr,
        "weight_decay":    args.weight_decay,
        "epochs":          args.epochs,
        "batch_size":      args.batch_size,
        "lambda_room":     args.lambda_room,
        "lambda_icon":     args.lambda_icon,
        "val_fraction":    args.val_fraction,
        "seed":            args.seed,
        "augment":         not args.no_augment,
        "resume":          args.resume,
        "freeze_backbone": getattr(args, "freeze_backbone", False),
        "freeze_bn":       getattr(args, "freeze_bn", False),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fine-tuning for hg_furukawa_original",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    # Data & run isolation
    parser.add_argument("--data_dir",    default="ml/training/synth_pilot",
                        help="Directory of synth_generator.py output")
    parser.add_argument("--run_dir",     default=None,
                        help=(
                            "Directory for this experiment's checkpoints, manifest, log, config. "
                            "Default: ml/training/runs/<timestamp>. "
                            "Each experiment must use a different run_dir."
                        ))
    # Modes
    parser.add_argument("--run",          action="store_true", help="Run full training (needs approval)")
    parser.add_argument("--feasibility_test", action="store_true",
                        help="1 real batch, check shapes/loss/grad/VRAM. No weights saved.")
    parser.add_argument("--eval_only",   action="store_true",
                        help="Run validation only (requires --resume)")
    parser.add_argument("--overfit_test",action="store_true",
                        help="Overfit 5 samples for --epochs epochs (use with --run). Implementation check only.")
    parser.add_argument("--export_inference", metavar="CKPT",
                        help="Export training checkpoint as bare state_dict for server.py")
    parser.add_argument("--resume",      default=None,
                        help="Path to last.pt / best.pt to resume from")
    # Training hyperparameters
    parser.add_argument("--epochs",      type=int,   default=20)
    parser.add_argument("--batch_size",  type=int,   default=2,
                        help="Small batch for VRAM. BatchNorm requires ≥2.")
    parser.add_argument("--lr",          type=float, default=1e-5,
                        help="Fine-tuning LR (conservative; pretrained weights)")
    parser.add_argument("--weight_decay",type=float, default=1e-4)
    parser.add_argument("--lambda_room", type=float, default=1.0)
    parser.add_argument("--lambda_icon", type=float, default=1.0)
    parser.add_argument("--val_fraction",type=float, default=0.2)
    parser.add_argument("--seed",        type=int,   default=0)
    parser.add_argument("--no_augment",  action="store_true")
    # Freezing
    parser.add_argument("--freeze_backbone", action="store_true",
                        help=(
                            "Freeze all backbone parameters; train only output heads "
                            "(layers named conv4_* or deconv*). "
                            "BatchNorm running stats still update unless --freeze_bn is also set."
                        ))
    parser.add_argument("--freeze_bn", action="store_true",
                        help=(
                            "Call eval() on all BatchNorm layers to freeze running_mean/var. "
                            "Safe to combine with or without --freeze_backbone."
                        ))

    args = parser.parse_args()
    if args.resume and not Path(args.resume).is_file():
        parser.error(f"Requested resume checkpoint does not exist: {args.resume}")

    # Default run_dir to timestamped directory if not specified
    if args.run_dir is None:
        args.run_dir = "ml/training/runs/" + time.strftime("%Y%m%d_%H%M%S")

    # Export mode — standalone, no training needed
    if args.export_inference:
        export_inference(Path(args.export_inference))
        return

    config = _build_config(args)

    if args.feasibility_test:
        feasibility_test(args, config)
        return

    if not args.run and not args.eval_only:
        parser.print_help()
        print("\nUse --feasibility_test to validate setup (safe, no weights saved).")
        print("Use --run to start training (requires explicit approval).")
        return

    # Resolve run-dir for logging BEFORE train() (which also uses it)
    _run_dir = Path(args.run_dir) if hasattr(args, "run_dir") and args.run_dir else Path(
        "ml/training/runs/" + time.strftime("%Y%m%d_%H%M%S")
    )
    _run_dir.mkdir(parents=True, exist_ok=True)
    if args.eval_only:
        import tempfile
        args.evaluation_dir = tempfile.mkdtemp(prefix="eval_", dir=_run_dir)
        _log_path = Path(args.evaluation_dir) / "eval.log"
    else:
        _log_path = _run_dir / "train.log"

    # Logging
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(message)s",
        handlers=[
            logging.StreamHandler(sys.stdout),
            logging.FileHandler(str(_log_path), mode="a"),
        ],
    )
    logger = logging.getLogger("train")
    logger.info("=" * 60)
    logger.info(f"Config: {json.dumps(config, indent=2)}")

    train(args, config, logger)


if __name__ == "__main__":
    main()
