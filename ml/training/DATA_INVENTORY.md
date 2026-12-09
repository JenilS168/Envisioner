# Training Data Inventory — Envisioner Module 2

Last updated: 2026-11-11

## 1. Available labelled data

| Dataset | Location | Count | Status |
|---|---|---|---|
| CubiCasa5K train split | _not downloaded_ | ~4,500 | ❌ Not approved for download |
| CubiCasa5K val split | _not downloaded_ | ~500 | ❌ Not approved for download |
| Local fixtures | `ml/fixtures/` | 1 (plan_a_colored_residential) | ✅ Available (no labels) |
| Existing smoke runs | `ml/regression/` | 3 runs (20261106b/c/d) | ✅ Available (inference outputs only) |

## 2. Synthetic data generator

File: `ml/training/synth_generator.py`

Generates labelled floor plan images with:
- Room layout as filled polygons on white background
- Walls as 3–8px thick black lines
- Door arcs as black quarter-circles
- Window notches as double-line segments
- Ground-truth segmentation masks (room classes, icon classes) in CubiCasa5K label format

**Run (pilot — 10 samples):**
```powershell
D:\Envisioner\ml_env2\Scripts\python.exe ml\training\synth_generator.py --n 10 --out D:\Envisioner\ml\training\synth_pilot --seed 42
```

**Run (larger batch — requires approval):**
```powershell
D:\Envisioner\ml_env2\Scripts\python.exe ml\training\synth_generator.py --n 500 --out D:\Envisioner\ml\training\synth_500 --seed 0
```

## 3. Annotation workflow (manual plans)

If real floor plans are available without CubiCasa5K labels:

1. Run inference: save raw outputs to `ml/regression/<run_id>/`
2. Visual review: compare overlay_graph_segs.png to source image
3. Manual correction: edit segments in JSON (endpoint snapping, missing walls)
4. Convert to training format: `synth_generator.py --from_json <corrected.json>`

## 4. Data format

Each sample requires:
- `image.png` — RGB floor plan (any size; resized to 512 longest-side at training time)
- `room_seg.png` — 8-bit single-channel, pixel values = room class index (0–11)
- `icon_seg.png` — 8-bit single-channel, pixel values = icon class index (0–10)
- `junctions.json` — list of `{x, y, type}` in image pixels

## 5. Class mappings

### Room classes (12)
| Index | Name |
|---|---|
| 0 | Background |
| 1 | Outdoor |
| 2 | Wall |
| 3 | Kitchen |
| 4 | Living Room |
| 5 | Bed Room |
| 6 | Bath |
| 7 | Entry/Corridor |
| 8 | Railing |
| 9 | Storage |
| 10 | Garage |
| 11 | Undefined |

### Icon classes (11)
| Index | Name |
|---|---|
| 0 | Empty |
| 1 | Window |
| 2 | Door |
| 3 | Closet |
| 4 | Electrical Appliance |
| 5 | Toilet |
| 6 | Sink |
| 7 | Sauna Bench |
| 8 | Fireplace |
| 9 | Bathtub |
| 10 | Chimney |

## 6. Minimum viable training set estimate

| Scenario | Samples | Expected improvement |
|---|---|---|
| Feasibility test only | 10 (synthetic) | Verify gradient flow, VRAM |
| Wall topology fine-tune | 200–500 (synthetic) | Reduce dangling endpoints |
| Opening accuracy | 500+ (real or synthetic) | Improve door/window placement |
| Room closure | 1000+ (mixed) | Improve closed-loop recovery |

> [!IMPORTANT]
> Do NOT start any training run without explicit user approval.
> Run feasibility test first to measure VRAM and step time.

