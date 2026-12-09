"""
readiness_checks.py — Bounded readiness verification for train.py.

Runs three checks in sequence, all short (<2 min total):
  1. Resume verification: saves state, reloads, advances step, confirms
     optimizer/scheduler state restored and parameters updated.
  2. Baseline evaluation: frozen pretrained model on val split.
  3. Candidate evaluation: best.pt (or --candidate) on same val split.

Usage (from D:\\Envisioner):
    # With a run_dir that already has a split_manifest.json:
    D:\\Envisioner\\ml_env2\\Scripts\\python.exe ml\\training\\readiness_checks.py \\
        --run_dir  ml\\training\\runs\\pilot_01 \\
        --data_dir ml\\training\\synth_500

    # Fallback (uses legacy pilot manifest and synth_pilot data):
    D:\\Envisioner\\ml_env2\\Scripts\\python.exe ml\\training\\readiness_checks.py

Writes: <run_dir>/readiness_report.txt  (or ml/training/readiness_report.txt)
Does NOT modify production weights.
"""
import sys, os, json, time, math, argparse
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import torch
import torch.nn.functional as F
from pathlib import Path

ML_DIR    = Path(__file__).parent.parent.resolve()
TRAIN_DIR = Path(__file__).parent

BASELINE_CKP  = ML_DIR / "baseline_frozen" / "model_best_val_loss_var.pkl"

LAMBDA_ROOM = 1.0
LAMBDA_ICON = 1.0

# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _parse_args():
    p = argparse.ArgumentParser(description="Readiness checks for training pipeline")
    p.add_argument("--run_dir",   default=None,
                   help="Run directory containing split_manifest.json (created by train.py --run_dir). "
                        "If omitted, falls back to ml/training/split_manifest.json.")
    p.add_argument("--data_dir",  default=None,
                   help="Dataset directory (synth_pilot or synth_500). "
                        "If omitted, inferred from manifest's data_dir field, then falls back to synth_pilot.")
    p.add_argument("--candidate", default=None,
                   help="Path to candidate checkpoint (.pt). "
                        "Default: <run_dir>/checkpoints/overfit_test.pt or ml/training/checkpoints/overfit_test.pt.")
    return p.parse_args()

args = _parse_args()

# --- Resolve paths ---
if args.run_dir:
    run_dir       = Path(args.run_dir)
    manifest_path = run_dir / "split_manifest.json"
    report_path   = run_dir / "readiness_report.txt"
    if args.candidate:
        candidate_ckp = Path(args.candidate)
    else:
        candidate_ckp = run_dir / "checkpoints" / "best.pt"
else:
    run_dir       = TRAIN_DIR
    manifest_path = TRAIN_DIR / "split_manifest.json"
    report_path   = TRAIN_DIR / "readiness_report.txt"
    if args.candidate:
        candidate_ckp = Path(args.candidate)
    else:
        candidate_ckp = TRAIN_DIR / "checkpoints" / "best.pt"

# --- Resolve data_dir ---
if args.data_dir:
    data_dir = Path(args.data_dir)
elif manifest_path.exists():
    _m = json.loads(manifest_path.read_text())
    _stored = _m.get("data_dir")
    data_dir = Path(_stored) if _stored else TRAIN_DIR / "synth_pilot"
else:
    data_dir = TRAIN_DIR / "synth_pilot"

# ---------------------------------------------------------------------------
# Logging helper
# ---------------------------------------------------------------------------

lines = []
def log(s=""):
    print(s)
    lines.append(str(s))

def save_report():
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines), encoding="utf8")
    print(f"\nReport written to {report_path}")

# ── helpers ─────────────────────────────────────────────────────────────────

def load_model(ckpt_path):
    from hg_furukawa_original_raw import hg_furukawa_original
    raw = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)
    state_dict = raw.get("model_state_dict") or raw.get("model_state") or raw
    n = state_dict["conv4_.bias"].shape[0]
    m = hg_furukawa_original(n_classes=n)
    m.load_state_dict(state_dict, strict=True)
    return m

from train import run_validation


def eval_on_val(model, val_idx, device):
    batch_size = 2
    config_path = run_dir / "config.json"
    if config_path.exists():
        batch_size = json.loads(config_path.read_text()).get("batch_size", 2)
    metrics = run_validation(model, val_idx, data_dir, batch_size, device,
                             {"lambda_room": LAMBDA_ROOM, "lambda_icon": LAMBDA_ICON})
    return metrics["val_loss"], metrics["val_loss_room"], metrics["val_loss_icon"]


# ── Check 1: Resume verification ────────────────────────────────────────────

log("="*60)
log("CHECK 1 — Resume: save → reload → step → verify")
log("="*60)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
log(f"Device: {device}")
log(f"Run dir: {run_dir}")
log(f"Data dir: {data_dir}")

# Exercise the same checkpoint functions called by the actual training loop.
import subprocess
subprocess.run([sys.executable, "-B", "-X", "utf8", str(TRAIN_DIR / "test_training_setup.py"),
                "SetupTests.test_training_loop_restart"], check=True)
log("CHECK 1 PASSED ✓")

# ── Check 2 & 3: Baseline vs Candidate evaluation ───────────────────────────

log()
log("="*60)
log("CHECK 2 — Baseline (frozen pretrained) evaluation on val split")
log("="*60)

manifest = json.loads(manifest_path.read_text())
val_idx = manifest["val"]
log(f"Val split: {len(val_idx)} samples, indices={val_idx}")

# Check split isolation: val indices must not overlap train indices
if manifest_path.exists():
    manifest = json.loads(manifest_path.read_text())
    train_set = set(manifest.get("train", []))
    val_set   = set(manifest.get("val", []))
    overlap   = train_set & val_set
    log(f"Train/val overlap: {overlap} ({'NONE — OK' if not overlap else 'WARNING: OVERLAP'})")
    assert not overlap, f"Train and val sets overlap: {overlap}"
    fp = manifest.get("dataset_fingerprint", "not stored")
    log(f"Dataset fingerprint: {fp}")

# Baseline model
t0 = time.perf_counter()
model_base = load_model(BASELINE_CKP)
model_base.to(device)
bl_total, bl_room, bl_icon = eval_on_val(model_base, val_idx, device)
bl_ms = (time.perf_counter() - t0) * 1000
log(f"  Baseline  val_loss={bl_total:.4f}  room={bl_room:.4f}  icon={bl_icon:.4f}  ({bl_ms:.0f}ms)")
log(f"  (Baseline = frozen pretrained hg_furukawa_original, epoch 430, no fine-tuning)")

log()
log("="*60)
log("CHECK 3 — Candidate evaluation on same val split")
log("="*60)

if not candidate_ckp.is_file():
    raise FileNotFoundError(candidate_ckp)
else:
    log(f"  Candidate: {candidate_ckp}")
    model_cand = load_model(candidate_ckp)
    model_cand.to(device)
    cd_total, cd_room, cd_icon = eval_on_val(model_cand, val_idx, device)
    log(f"  Candidate val_loss={cd_total:.4f}  room={cd_room:.4f}  icon={cd_icon:.4f}")

    log()
    log("  Interpretation:")
    log(f"    Baseline on val:  {bl_total:.4f}")
    log(f"    Candidate on val: {cd_total:.4f}")
    diff = cd_total - bl_total
    log(f"    Delta: {diff:+.4f} ({'worse' if diff > 0 else 'better'} than baseline)")
    log(f"    Room  Δ: {cd_room - bl_room:+.4f}")
    log(f"    Icon  Δ: {cd_icon - bl_icon:+.4f}")
    log()
    log("  CAUTION: Both models are evaluated on the manifest's val split.")
    log("  Ensure the manifest belongs to this --data_dir before comparing.")

log()
log("="*60)
log("ALL READINESS CHECKS PASSED")
log("="*60)
save_report()
