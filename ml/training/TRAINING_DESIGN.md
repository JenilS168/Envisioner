# Training Design — Envisioner Module 2 Fine-tuning

> [!IMPORTANT]
> Do NOT start any training run without explicit user approval.
> Run feasibility test (`--feasibility_test`) first to measure VRAM and step time.
> Do NOT overwrite `ml/model_best_val_loss_var.pkl` (the frozen baseline).

## 1. Goal

Fine-tune `hg_furukawa_original` to reduce wall topology errors on locally-scanned floor plans.

**Primary failure (Stage C — Graph):** Walls from ML segmentation don't form closed loops.
**Root cause hypothesis:** Wall-class segmentation has gaps at corners/junctions that prevent endpoint clustering below `snap_px` threshold.

## 2. Training strategy

### Phase 0 — Feasibility test (before anything else)

```powershell
D:\Envisioner\ml_env2\Scripts\python.exe ml\training\train.py `
    --config ml\training\train_config.json `
    --feasibility_test
```

Expected output:
- Loss value (should be finite and positive)
- Gradient norm (should be non-zero and finite)
- Peak VRAM usage
- Estimated minutes-per-epoch at given batch size

### Phase 1 — Synthetic data warmup (10–50 samples, 5 epochs)

Purpose: verify that synthetic data gradient signal flows correctly through all 44 channels.
Expected duration: 5–10 minutes on RTX 5050 Laptop GPU.
Checkpoint: `ml/training/checkpoints/synth_warmup_ep05.pkl`

### Phase 2 — Mixed data fine-tune (after acquiring real data or more synthetic)

Requires either:
a) CubiCasa5K download (needs approval, ~8GB), or
b) 500+ synthetic samples (run `synth_generator.py --n 500`), or
c) Manually annotated local plans

## 3. Loss function

The original model is trained with multi-class cross-entropy on each head:
- Junction: BCE per pixel per junction-type (21 channels)
- Room: cross-entropy (12 classes)
- Icon: cross-entropy (11 classes)

Fine-tuning loss:
```
L = λ_room * CE(room_seg) + λ_icon * CE(icon_seg) + λ_junc * BCE(junction)
```
Default: `λ_room=1.0, λ_icon=1.0, λ_junc=0.5`

## 4. Checkpoint strategy

| Checkpoint | Location | Description |
|---|---|---|
| Frozen baseline | `ml/baseline_frozen/model_best_val_loss_var.pkl` | NEVER overwrite |
| Fine-tune output | `ml/training/checkpoints/ft_ep<N>.pkl` | Each checkpoint epoch |
| Best val loss | `ml/training/checkpoints/ft_best.pkl` | Auto-saved on improvement |

## 5. Hyperparameters

| Parameter | Value | Notes |
|---|---|---|
| Optimizer | AdamW | weight_decay=1e-4 |
| LR | 1e-5 | Low LR for fine-tuning |
| Batch size | 2 | Limited by VRAM (~8GB) |
| Augmentation | flip H/V, ±10° rotation | Label-consistent |
| Input resize | 512 longest side, pad to 32× | Same as inference |
| Val split | 20% of available data | Fixed random split, seed=0 |

## 6. Rollback procedure

If fine-tuned model performs worse:
1. Stop server
2. `Copy-Item D:\Envisioner\ml\baseline_frozen\model_best_val_loss_var.pkl D:\Envisioner\ml\model_best_val_loss_var.pkl`
3. Verify SHA-256: `DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2`
4. Restart server with baseline

## 7. Evaluation metrics

Compare baseline vs fine-tuned on held-out plans:
- Dangling endpoint count (lower = better)
- Room closure rate (rooms detected / rooms visible)
- Opening precision/recall (after grouping)
- Manual correction count estimate

