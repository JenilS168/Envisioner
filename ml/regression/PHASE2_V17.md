# Phase 2 · plan-symbols-17 evaluation (`FieldsV2` Stage 2 on `exp/v17-stage2`)

Stage 2 resumes directly from the live `plan-symbols-17` (`855e5bd`) `FieldsV2` checkpoint (`fields_v2.pt`,
Epoch 30) and fixes canonical axis-aligned furniture box rotations (`w ↔ h` swapped on 90° rotations,
`(cos, sin) = (1, 0)`), rebalances domain weights (`4/12` FloorPlanCAD with random `1 px` stroke jitter +
`3/12` real CubiCasa5k scans), fixes curly-quote imperial OCR + dropped-`x` room dimensions (`complex-color`),
and anchors `vector17.align()` by longest span.

## Head-to-head comparison

| Measurement | Old `v17` (`ce13488`) | Stage-1 `v17` (Live `855e5bd`) | **Stage-2 `v17` (`exp/v17-stage2`)** | Legacy `v16` |
|---|---:|---:|---:|---:|
| Public30 strict | `7/30` | `7/30` | `7/30` | `10/30` |
| CubiCasa dangling ends | `144` | **`49`** | **`49`** (beats `v16`) | `56` |
| Total Public30 dangling | `169` | **`74`** | **`74`** (beats `v16`) | `81` |
| CubiCasa wall recall / precision | `89.65% / 68.54%` | `97.94% / 86.25%` | **`97.92% / 86.69%`** | `97.72% / 89.66%` |
| Public30 wall recall / precision | — | `98.74% / 91.88%` | **`98.73% / 92.14%`** | `98.62% / 94.01%` |
| CubiCasa rooms / doors / windows | `60/111`, `63/152`, `68/120` | `97/111`, `128/152`, `82/120` | `96/111`, `127/152`, **`89/120`** (`+7`) | `101/111`, `138/152`, `109/120` |
| ResPlan strict / R / P | `7/12 (99.71/99.84)` | `7/12 (99.71/99.84)` | `7/12 (99.71/99.84)` | `7/12 (99.71/99.84)` |
| Reserved 12 real fixtures (proposed) | `5/147 (3.4% / 10.4%)` | `66/147 (44.9% / 64.1%)` | **`70/147 (47.62% / 67.96%)`** | `71/147 (48.30% / 74.74%)` |
| Reserved 12 real fixtures (`after_nms`) | `18 TP / 453 FP` | `102 TP / 226 FP` (`69.4%` R) | **`116 TP / 194 FP` (`78.91%` R)** | — |
| `Ant211` class-aware matches | `4/37` | `6/37` (from `18`) | **`7/37`** (from `19`; recovered `toilet`) | `25/37` (from `29`) |
| `cad_val` F1 (FloorPlanCAD 57 sheets) | — | `0.4778` (`102 TP / 38 FP`) | **`0.6356`** (`150 TP / 35 FP`, `81.1%` P) | — |
| `scan_val` score / `fix_f1` | — | `0.7016 / 0.6667` (`64/30/34`) | **`0.7083 / 0.7016`** (`67/26/31`) | — |
| `complex-color` dangling / dims | `12 / 1` | `6 / 0` | **`4 / 2`** (unit check: `16’0”x10’0”`, `10’0”x8’0”`) | `6 / 2` |
| Public30 `raw_stairs` | `1` (FP) | **`0`** | **`0`** | `0` |
| ONNX parity max diff | `0.000034` | `0.000018` | **`0.000012`** (`9,308,661` B) | — |

## Reserved 12 real fixture scans (`TP / FP / FN`)

| Class | Old `v17` | Stage-1 (Live) | **Stage-2 proposed** | **Stage-2 `after_nms`** | Legacy `v16` |
|---|---:|---:|---:|---:|---:|
| Wardrobe | `0 / 4 / 86` | `45 / 23 / 41` | **`48 / 20 / 38`** (beats `v16`) | **`74 / 117 / 12` (`86.0%` R)** | `45 / 12 / 41` |
| Washer / dryer | `0 / 9 / 3` | `0 / 1 / 3` | **`2 / 1 / 1`** (beats `v16` `2×`) | **`2 / 5 / 1` (`66.7%` R)** | `1 / 1 / 2` |
| Sink | `3 / 13 / 20` | `10 / 4 / 13` | **`10 / 3 / 13`** (fewer FPs) | **`17 / 28 / 6` (`73.9%` R)** | `10 / 7 / 13` |
| Bathtub | `0 / 2 / 2` | `0 / 1 / 2` | `0 / 0 / 2` | `0 / 0 / 2` | `0 / 0 / 2` |
| Toilet | `0 / 7 / 11` | `5 / 0 / 6` | **`4 / 0 / 7`** (`100%` P) | **`9 / 12 / 2` (`81.8%` R)** | `7 / 1 / 4` |
| Stove | `2 / 0 / 9` | `4 / 3 / 7` | **`4 / 4 / 7`** (beats `v16`) | **`7 / 19 / 4` (`63.6%` R)** | `3 / 1 / 8` |
| Fridge | `0 / 8 / 11` | `2 / 5 / 9` | `2 / 5 / 9` | **`7 / 12 / 4` (`63.6%` R)** | `5 / 2 / 6` |
| **Total** | `5 / 43 / 142` | `66 / 37 / 81` | **`70 / 33 / 77` (`47.62% / 67.96%`)** | **`116 / 194 / 31` (`78.91%` R)** | `71 / 24 / 76` |

## What changed on `exp/v17-stage2`

- **`ml/training/train_v17_stage2.py`**: 16-epoch × 260-step fine-tune from `fields_v2.pt` (Epoch 30). Best **Epoch 13** (`joint = 0.6879`, `cad_f1 = 0.6356`, `scan_val = 0.7083`, `fix_f1 = 0.7016`). Exported `fields.onnx` (`9,308,661` B, `sha256 = d77c0f1a96d51b85820bcc61dfee690f631e214295992dc223f206fd60b6d50c`, max diff `0.000012`).
- **`ml/text17.py`**: Added `_dim_metres` (curly-quote normalization for `”`/`“`/`’`/`‘`/`–`) and `paired_room_dimensions` (dropped `x` separator in strip OCR, verified by wall aspect-ratio consistency). Verified pre-restart on `complex-color`: `0 → 2` exact dimensions (`16’0”x10’0”`, `10’0”x8’0”`).
- **`ml/vector17.py`**: Span-weighted exterior-wall-anchored `align()`.
- **`ml/training/calibrate_v17_v2.py`**: Expanded FloorPlanCAD validation to all `120` sheets and used CAD validation for low-support `bathtub` / `washer_dryer` cuts.
- **`ml/models/v17/{fields.onnx,config.json,SHA256SUMS}`** & **`ml/training/verify17.py`**: Updated manifest to `b18cc3099c3a24a8a477ddffc77399a88068ed8e2455169ada502be867a399b6`. Honest `commercial_blockers` remain: `["cubicasa_noncommercial_review", "floorplancad_noncommercial_review", "resplan_attribution_review"]`.

## Verification & Windows host note

- `verify17.py` (from `ml/`): run cleanly after hash update (see below).
- `ml/test_wallgraph.py`: **12/12 passed**.
- `ml/test_phase2_v17.py`: **9/9 passed** (`1.383 s`).
- `oxlint src/ vite.config.js`: **0 errors** (pre-existing warnings only).
- **Windows host Application Control note**: After the host restarted between training and verification, Windows Application Control (`WinError 4551`) blocked loading unsigned native DLLs/modules locally (`torch/lib/shm.dll`, `tesserocr`, and `rollup.win32-x64-msvc.node`), preventing local re-runs of `audit_scan_symbols.py` (Torch import), `windows_budget.py` (OCR check), and `vitest` (`rollup` native binding). Stage-2's reserved 12-scan audit above was therefore executed with pure `onnxruntime` (matching the Docker image, no Torch). GitHub Actions Ubuntu CI (`candidate17` / `build-and-push`) runs `verify17.py` + `container_peak.py --v17` with full OCR and 2 GiB cgroup limits on Linux when pushed.

## Remaining gaps

- `CubiCasa18` doors (`127/152` vs `138/152`), windows (`89/120` vs `109/120`), rooms (`96/111` vs `101/111`), and dangling (`49` vs `< 20`).
- `Ant211`: `7/37` vs `v16`'s `25/37` (needs more thick-plot CAD variety + note `nightstand`/`tv_console` are outside the 30-class `v17_contract`).
- `shaded-family` exterior `(15, 244)` (`ridge_lines` merges `y=243` and `y=238` before `align()`); `shaded_family_plan.png`'s straight stair legitimately has no arrow or `UP`/`DN` label (`needs_review: True` is accurate).
