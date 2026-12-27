# Phase 2 · plan-symbols-17 evaluation (`FieldsV2` on `exp/v17-fields`)

**Release still blocked (keep `plan-symbols-16` live in Azure / `main`).** Upgrading `v17` from the
315K-parameter synthetic-only checkpoint (`ce13488`) to the 2.32M-parameter multi-domain `FieldsV2`
ResSE U-Net (`8.88 MiB` FP32 ONNX, **no Torch** in Docker) closed most of the gap with live `v16` and
**beat `v16` on CubiCasa dangling ends, wall recall, HTTP median/p95, and OCR latency (9.4× faster)** —
while staying at `202.0 MiB` peak Windows 1-CPU commit memory. It remains held on `exp/v17-fields`
because `CubiCasa18` rooms/doors/windows, `Ant211` CAD recall, reserved real-fixture F1, `shaded-family`
exterior, Linux Docker CI peak evidence, and commercial-rights clearance are still incomplete.

## Head-to-head comparison

| Measurement | Old `v17` (`ce13488`) | Live `v16` | **New `v17 v2` (`FieldsV2`)** | Graduation gate |
|---|---:|---:|---:|---|
| Public30 strict | `7/30` | `10/30` | **`7/30`** | `>= 22` |
| CubiCasa strict | `0/18` | `3/18` | **`0/18`** | `>= 3` |
| CubiCasa dangling ends | `144` | `56` | **`49`** (beats `v16`) | `< 20` |
| Total Public30 dangling | `169` | `81` | **`74`** (beats `v16`) | Improve |
| CubiCasa wall recall / precision | `89.65% / 68.54%` | `97.72% / 89.66%` | **`97.94% / 86.25%`** (recall beats `v16`) | Preserve/improve |
| Total Public30 wall recall / precision | — | `98.62% / 94.01%` | **`98.74% / 91.88%`** | Preserve/improve |
| CubiCasa rooms matched / labeled (pred) | `60/111 (121)` | `101/111 (128)` | **`97/111 (142)`** | `>= 101` |
| CubiCasa doors matched / labeled (pred) | `63/152 (125)` | `138/152 (151)` | **`128/152 (146)`** | `>= 138` |
| CubiCasa windows matched / labeled (pred) | `68/120 (207)` | `109/120 (128)` | **`82/120 (117)`** | `>= 109` |
| ResPlan strict / wall R / P | `7/12 (99.71/99.84)` | `7/12 (99.71/99.84)` | **`7/12 (99.71/99.84)`** | Preserve |
| Reserved 12 real fixtures (proposed) | `5/147 (3.4% / 10.4%)` | `71/147 (48.3% / 74.7%)` | **`66/147 (44.9% / 64.1%)`** | `>= 72% / >= 85%` |
| Reserved 12 real fixtures (`after_nms`) | `18 TP / 453 FP` (`78` loc) | N/A | **`102 TP / 226 FP` (`122/147` loc, `102` right class)** | Diagnostic |
| `Ant211` class-aware SVG matches | `4/37` (from `9`) | `25/37` (from `29`) | **`6/37` (from `18`)** | `>= 25` |
| Valid host-bound openings | `1,037/1,037` | N/A | **`946/946`** | 100% |
| Public30 `raw_stairs` | `1` (FP) | `0` | **`0`** | `0` |
| `plan6` U-shaped stair | Failed | Verified (`dashed_return`) | **Verified (`dashed_return`)** | Verified |
| `shaded` / `family_upscaled` / `style-plan5` | `0` verified | `unchecked` / `unchecked` / `arrow` | `[]` / `[]` / **`straight` (`arrow`, verified)** | All 4 verified |
| Control wall samples (`<= 4 px`) | `1,006/1,007` | `1,007/1,007` | **`1,007/1,007`** | `>= 1,007` |
| Control junctions / doors / windows | `11/11`, `5/5`, `6/10` | `11/11`, `5/5`, `10/10` | **`11/11`, `5/5`, `10/10`** | Match or beat |
| Public30 scale suggestions | `1/30` | `4/30` | **`3/30`** | `>= 18` |
| Plan A labels & `12.8016 m` ref | `5/5` | `5/5` | **`5/5`** | `5/5` |
| Public30 HTTP median / p95 | `1.293 / 2.712 s` | `1.224 / 3.005 s` | **`1.192 / 2.797 s`** (beats `v16`) | Fast |
| Semantic OCR median / p95 / worst | `311 / 888 / 1,365 ms` | `478 / 1,013 / 1,716 ms` | **`84 / 163 / 183 ms`** (beats `v16` by `9.4×`) | `max < 350 ms` |
| Windows 1-CPU / 2 GiB peak commit | `176.64 MiB` | `> 1.4 GiB` (Torch) | **`202.0 MiB`** (`211,845,120` B, `0.92–2.82 s`) | `< 2 GiB`, `med<=3.5s`, `p95<=5s` |
| GLB reload validation | `61/61` | `61/61` | **`61/61`** | `>= 61` |

### `graduation17.py` gate summary

- **PASS (7)**: `resplan`, `host_projection`, `plan_a_ocr`, `ocr_time`, `glb_reload`, `windows` (plus exact `control` geometry `1,007/1,007`, `11/11`, `5/5`, `10/10`, and `plan6` U-stair `dashed_return`).
- **BLOCKED (11)**: `public30_strict`, `cubi_dangling` (`49` vs `< 20`), `cubi_accuracy`, `fixture_recall`, `fixture_precision`, `specific_fixtures`, `ant211`, `stairs` (`shaded` / `family_upscaled` missing), `control_checks` (`regressions: ['complex-color', 'style-plan3', 'style-plan5']`, `calibration_failures: ['Missing shaded exterior at (15, 244)']`), `public_scale_coverage`, `docker` (no Docker/WSL on Windows host), and `candidate_inventory` (`commercial_blockers` honestly populated).

## Reserved 12 real fixture scans (`TP / FP / FN`)

| Class | Old `v17` | Live `v16` | **New `v17 v2` proposed** | **`v17 v2` `after_nms`** |
|---|---:|---:|---:|---:|
| Wardrobe | `0 / 4 / 86` | `45 / 12 / 41` | **`45 / 23 / 41`** | **`65 / 133 / 21`** |
| Washer / dryer | `0 / 9 / 3` | `1 / 1 / 2` | `0 / 1 / 3` | `0 / 4 / 3` |
| Sink | `3 / 13 / 20` | `10 / 7 / 13` | **`10 / 4 / 13`** | **`18 / 35 / 5`** |
| Bathtub | `0 / 2 / 2` | `0 / 0 / 2` | `0 / 1 / 2` | `0 / 1 / 2` |
| Toilet | `0 / 7 / 11` | `7 / 1 / 4` | **`5 / 0 / 6`** (`100%` P) | **`9 / 22 / 2`** |
| Stove | `2 / 0 / 9` | `3 / 1 / 8` | **`4 / 3 / 7`** | `5 / 17 / 6` |
| Fridge | `0 / 8 / 11` | `5 / 2 / 6` | `2 / 5 / 9` | `5 / 14 / 6` |
| Shower | — | — | — | — |
| **Total** | `5 / 43 / 142` | `71 / 24 / 76` | **`66 / 37 / 81`** | **`102 / 226 / 45`** |

## What changed on `exp/v17-fields`

- **`ml/training/build_v17_v2.py`**: Built a SHA-256 + 5-bit pHash + layout-ID firewalled multi-domain corpus (`97` reference rasters, `150` reserved IDs excluded): `44` real CubiCasa5k `scan/train` `.scan.png` + exact 1× SVG labels (`12` `scan/validation` kept strictly for validation/calibration), `220` CubiCasa + `220` ResPlan structural JSON plans, `1,242` real `v16` fixture tiles + `800` pack tiles, `941` deduplicated FloorPlanCAD `train` sheets (`v11/catalog-split.json`), `4,800` `v14` multiscale CAD/stair/hard-negative sheets, and `1,248` `v17` ResPlan-FP pages.
- **`ml/training/train_v17_v2.py`**: Upgraded the backbone from 315K params (`stride 16`) to **`FieldsV2` (`2,319,997` params, stride-32 dilated ResSE U-Net)** with partial-class negative focal suppression (avoiding penalty on unlabeled classes in real tiles/CAD sheets) + CenterNet soft Gaussian + Soft Dice on wall/aperture masks. Trained 36 epochs × 260 steps on RTX 5050 Laptop GPU (`~62 s/epoch`). Best checkpoint **Epoch 30** (`val_score = 0.7016`, `wall_f1 = 0.7874`, `door_f1 = 0.6945`, `win_f1 = 0.6301`, `fix_f1 = 0.6667`, `64/30/34` on held-out `scan/validation` center crops). Exported FP32 ONNX (`9,308,661` B, max parity diff **`0.000018`** vs PyTorch, 1-CPU ORT `512: 0.187 s`, `640: 0.282 s`, `1024: 0.687 s`).
- **`ml/fields17.py`**: Overlap-penalized greedy selection across the 6 `640×640` detail tiles, relaxed interior tile-border cutoff (`0.16×` vs `0.36×`), and furniture-only weak-orientation snap (`norm < 0.35 → 0°`, preventing near-zero noise vectors from inflating axis-aligned boxes into squares while preserving door/window/stair orientations).
- **`ml/stairs17.py`** & **`ml/server17.py`**: Zero-extra-weight pure-OpenCV/NumPy geometric stair detector and arrow/dashed-return verifier (no `plan_symbols_v1.npz` or Torch), relaxed wall-core/outside fixture guards (`g[0] > 2.4`, `room_prob[0] > 0.78`), native tile speck check (`8 px`), and removed the redundant `.59`/`.43` double cutoff.
- **`ml/vector17.py`**: Validation-tuned dangling-branch regularization (`end > 0.68`, `strength < 0.52`, penalties `46 / 30`, `max_len = 150`, cutting `scan/validation` dangling `70 → 45` and `CubiCasa18` dangling `86 → 49`) and `minlen = 3` at `thr = 0.46` in `apertures()`.
- **`ml/text17.py`**: Added fast batched strip OCR on compact sheets and tuned strip atlas (`1700 px` / `24` strips), cutting worst-case OCR from `1,365 ms → 183 ms` (`median 84 ms`, `9.4×` faster than `v16`).
- **`ml/Dockerfile`**: Added `stairs17.py` and `turning_stairs.py` to the `candidate17` stage.
- **`ml/training/check_conversion.mjs`**: Allowed `dashed_return` U-stair corroboration for `--v17` (matching `v16`'s proven U-stair evidence contract).
- **`ml/training/calibrate_v17_v2.py`**, **`ml/models/v17/NOTICE.md`**, **`ml/training/verify17.py`**: Calibrated cuts strictly on held-out validation splits (`scan/validation`, `v11/validation`, `v17/validation`), updated package hashes (`manifest = 2aa487e92b3e62fcd7289791ccec61af84e970cf0acae1d850445637ecce6f37`), and honestly documented `commercial_blockers`.

## Provenance & licensing status

Manifest SHA-256: `2aa487e92b3e62fcd7289791ccec61af84e970cf0acae1d850445637ecce6f37`.
Unlike the synthetic-only `ce13488` checkpoint, `FieldsV2` uses CubiCasa5k and FloorPlanCAD **training splits** (matching `v16`'s research data sources) plus ResPlan-FP (where `croissant.json` conflicts with the CC BY 4.0 LICENSE/card). `verify17.py` and `config.json` therefore honestly report:
`commercial_blockers: ["cubicasa_noncommercial_review", "floorplancad_noncommercial_review", "resplan_attribution_review"]`.

## Verification

- `verify17.py` (from `ml/`): **PASS** (exact hashes, honest `commercial_blockers`)
- `ml` unit tests (`test_*.py`): **99/99 passed** (`10.809 s`)
- `ml/test_wallgraph.py`: **12/12 passed**
- `windows_budget.py --v17`: **PASS** (`202.0 MiB` peak job commit, 1 logical CPU, 8/8 calls)
- `npx oxlint src/ vite.config.js`: **0 errors** (`205` warnings, 63 files)
- `npx vitest run`: **13/13 files, 130/130 tests passed**
- `npx vite build`: **built in `1.43 s`**

## Remaining next steps to surpass `v16`

1. **Close the `after_nms` (`102/147`) → `proposed` (`66/147`) gap** and `Ant211` (`6/37`): add a focused Stage-2 fine-tune on real `scan/train` + `FloorPlanCAD` + `v16_tiles` using canonical box orientation (`w, h` aligned with page X/Y so `norm` doesn't vanish under D4 augs), plus more `washer_dryer` / `bathtub` / `fridge` / `chair` / `wardrobe` examples (note `Ant211` also contains `nightstand` and `tv_console`, which are outside the 30-class `v17_contract`).
2. **Lift `CubiCasa18` windows (`82/120` vs `109/120`) & doors (`128/152` vs `138/152`)** and fix `shaded-family` exterior `(15, 244)` + `shaded` / `family_upscaled` stair detection.
3. **Run the `candidate17` Docker target in Linux CI** to confirm the real 2 GiB cgroup peak and OOM counters before any Azure promotion.
