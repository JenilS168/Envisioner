# Stage-Loss Classification Report — Baseline Run

**Run ID:** baseline (derived from frozen checkpoint)
**Date:** 2026-11-11
**Checkpoint:** `ml/baseline_frozen/model_best_val_loss_var.pkl`
**SHA-256:** `DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2`

---

## Failure classification framework

| Stage | Code | Description |
|---|---|---|
| A | Recognition | Model output (heatmaps/segmentation) has gaps, noise, or missing regions |
| B | Vectorization | Hough extraction produces too many/few segments or wrong orientation |
| C | Graph | Segments don't snap/close into topological loops |
| D | Adapter | World-coordinate conversion errors (scale, offset) |
| E | Room extraction | `detectRooms` fails to find loops or classifies wrong area |
| F | Rendering | UI shows wrong geometry but the data is correct |

---

## Observed symptoms (from browser screenshots)

### Case 1 — Black/white plan (32'×41')
| Metric | Value |
|---|---|
| Raw segments | 9,917 |
| Merged/final walls | 5 |
| Rooms | 0 |
| Openings | 2 |
| Dangling endpoints | Not reported |
| Geometry | Almost entirely vertical |

**Primary failure: Stage B** — Raw segment count of 9,917 is excessive (Hough running on a noisy/preprocessed image). After merging, only 5 survive → too aggressive merging or wrong merge parameters.

### Case 2 — Coloured CAD plan (108'×78')
| Metric | Value |
|---|---|
| Raw segments | 44 |
| Merged/final walls | 16 |
| Rooms | 0 |
| Openings | 0 |
| Dangling endpoints | 32 |
| Geometry | Partly recognizable, but disconnected |

**Primary failure: Stage C** — 32 dangling endpoints on 16 walls = every wall endpoint unconnected. With 16 walls × 2 endpoints = 32 endpoints, dangling=32 means ALL endpoints are degree-1 (no vertex sharing). The topology graph has no connected corners.

**Root cause:** Wall segments that visually appear close in the detected geometry panel are not close enough in world coordinates to snap together at the `snapTol=0.15m` threshold. Likely cause:
- Coordinate transform error (proc_px → orig_px → world), OR
- Hough segments not at the actual wall pixel positions (offset by wall-class dilation), OR  
- Snap tolerance too low for the processed coordinate range

### Case 3 — Black/white plan (32'×41', improved run)
| Metric | Value |
|---|---|
| Raw segments | 89 |
| Merged/final walls | 24 |
| Rooms | 0 |
| Openings | 0 |
| Dangling endpoints | Visible in screenshot |
| Geometry | Rectangular outline visible, internal walls present |

**Primary failure: Stage C** — Geometry is recognizable but disconnected. The outer rectangle is nearly complete, with interior partitions present but not topologically connected to it.

---

## Stage-C diagnosis detail

The JS `findClosedLoops` with `snapTol=0.15m` will not close a loop when any endpoint pair is separated by more than 0.15m in world space.

**Possible causes for 0.15m tolerance being insufficient:**

1. **Scale calibration error:** If the user enters an incorrect reference length, `ppm` is wrong → world distances are wrong. Test: check DevTools console for `[mlAdapter]` diagnostic log showing X/Y range.

2. **Hough on wall exterior vs interior:** The wall-class mask in room_seg includes both sides of the wall. HoughLinesP may detect segments along the OUTER edge of a wall, shifted by ~wall_thickness_px / scale from the center. At 0.521 scale × 5px wall = ~10px → 0.19m at typical PPM. This exceeds 0.15m.

3. **Coordinate roundtrip rounding:** `orig_px = round(proc_px / scale)` introduces integer rounding. At 512px image with scale=0.521: max rounding error ≈ 0.5/0.521 ≈ 1px → negligible.

**Recommended fix:** Increase `snapTol` from 0.15m to 0.25m in `mlAdapter.js`, OR implement wall-centerline extraction (from both room_seg and direct Hough on the binary wall mask).

---

## Priority action items

1. **Increase snapTol to 0.25m** in `mlAdapter.js` → test immediately (no server restart needed)
2. **Enable DevTools console logs** (already added in previous session) → read `[mlAdapter]` output to see actual vertex degree histogram
3. **Run feasibility test** when ready for training:
   ```powershell
   D:\Envisioner\ml_env2\Scripts\python.exe ml\training\train.py --feasibility_test
   ```

---

## Files created this session

| File | Description |
|---|---|
| `ml/baseline_frozen/model_best_val_loss_var.pkl` | Frozen copy (208MB, SHA-256 verified) |
| `ml/baseline_frozen/BASELINE_MANIFEST.md` | Hash, restore procedure |
| `ml/wallgraph.py` | +`group_opening_candidates` function (IoU-based dedup, ambiguity flag) |
| `ml/test_wallgraph.py` | +2 new tests (Tests 10–11): 11/11 pass |
| `ml/server.py` | Wired `group_opening_candidates` into `/convert` handler |
| `ml/training/DATA_INVENTORY.md` | Dataset status, class mappings |
| `ml/training/TRAINING_DESIGN.md` | Hyperparameters, strategy, rollback |
| `ml/training/synth_generator.py` | Synthetic label generator |
| `ml/training/synth_pilot/` | 10 pilot samples (images + room_seg + icon_seg) |
| `ml/training/train.py` | Training scaffold (`--help` verified, feasibility test ready) |
| `ml/regression/run_baseline/stage_loss_report.md` | This file |

