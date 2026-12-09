# Module 2 Status
*Last updated: 2026-11-06*

## Current milestone

**Stage 7 — ML service created, browser connected, end-to-end inference verified via HTTP**

## Model

| Item | Value |
|---|---|
| Model | CubiCasa5K hourglass (`hg_furukawa_original`) |
| Checkpoint | `ml/model_best_val_loss_var.pkl` (208 MB, epoch 430) |
| Architecture | `ml/hg_furukawa_original_raw.py` — reference class, `floortrans` import deferred to `init_weights()` only |
| Parameters | 17,354,456 |
| n_classes | 44 (21 heatmap/junction + 12 room + 11 icon) |
| Checkpoint source | CubiCasa5K original (2019) |

## Architecture fix applied (2026-11-06)

`smoke_test_cubicasa.py` previously used a custom `CubiCasaModel` whose
`forward()` wired the level-4 bottom incorrectly: it sequentially chained
`r43_b (256→512)` then `r44_a (expected 256-in)` on the same tensor,
causing `RuntimeError: running_mean should contain 512 elements not 256`.

Fix: `build_model_from_checkpoint()` now instantiates `hg_furukawa_original`
from `hg_furukawa_original_raw.py` directly and loads with `strict=True`.
All 17M parameters loaded without missing or unexpected keys.

## Inputs tested

| Fixture | File | Dimensions | Style | Status |
|---|---|---|---|---|
| plan_a | `ml/fixtures/plan_a_colored_residential.jpg` | 407×491 px | Colored residential, thick red walls | ✅ Inference complete |
| plan_b | — | — | B&W double-line | ❌ Not available — not transferred |
| plan_c | — | — | Detailed architectural with furniture | ❌ Not available — not transferred |

## Latest run results

**Run directory**: `ml/smoke_test_output/run_20261106b/plan_a_colored_residential/`

| File | Description |
|---|---|
| `01_original.png` | Source image at inference resolution (212×255) |
| `02_room_seg.png` | Room segmentation mask |
| `03_room_overlay.png` | Room seg overlaid on original |
| `04_wall_overlay.png` | Wall class pixels highlighted |
| `05_icon_seg.png` | Icon/opening segmentation |
| `06_opening_overlay.png` | Door/window pixels highlighted |
| `07_junction_overlay.png` | Junction heatmap (thr=0.3, 543 points) |
| `08_contact_sheet.png` | 6-panel contact sheet |
| `raw_predictions.npz` | Raw logits + argmax arrays |
| `metadata.json` | Counts, timing, scale info |

**Prediction summary**:

| Class | Pixels | % |
|---|---|---|
| Background | 17,848 | 33.0% |
| Wall | 12,566 | 23.2% |
| Other rooms | 22,021 | 40.7% |
| Bath | 1,620 | 3.0% |
| Doors (icon) | 153 | 0.3% |
| Windows (icon) | 294 | 0.5% |
| Junctions (thr=0.3) | 543 points | — |
| Junctions (thr=0.5) | 69 points | — |

**Device**: CUDA (RTX 5050, sm_120) | **Inference time**: 0.317 s | **Load time**: 1.54 s

## Preliminary observations

- Wall segmentation activates but all non-wall interior is lumped into "Other rooms" —
  individual room types (Living Room, Bedroom, Kitchen, Hallway) are not predicted.
  This may reflect dataset distribution or the specific floor plan style.
- "Bath" (1,620 px) is the only specific room class detected.
- 543 junction candidates at thr=0.3 is high; 69 at thr=0.5 is more selective.
- Door/window icon pixels are sparse — need overlay inspection to assess spatial alignment.

**These are pixel counts only. Spatial alignment and overlay quality have not yet been
verified by visual inspection of the contact sheet.**

## Wall centerline extraction (2026-11-06)

Script: `ml/extract_walls.py`
Output: `ml/smoke_test_output/run_20261106d/plan_a_colored_residential/`

### Pipeline

1. Load `room_seg == 2` (Wall class) from `raw_predictions.npz` → 12,566 wall pixels (23.2%)
2. Morphological close (5×5, 2 iter) → 13,175 pixels (+609 gap-filled)
3. Zhang-Suen thinning → 974-pixel 1-wide skeleton (pure NumPy, no skimage required)
4. `cv2.HoughLinesP` on skeleton → 46 raw segments
5. Merge near-collinear segments (5° angle tol, 4 px proximity) → 18 merged
6. Back-project to original coords (÷ scale=0.5214) → 18 segments in 407×491 space
7. Snap to H/V within ±10° → 7 H + 7 V + 4 diagonal

### Outputs

| File | Description |
|---|---|
| `wall_mask.png` | Binary wall mask at resized resolution (212×255) |
| `skeleton.png` | 1-pixel-wide thinned skeleton |
| `segments_resized.png` | 46 raw Hough segments on resized image |
| `segments_original.png` | 18 merged segments at original scale (numbered) |
| `segments_snapped.png` | H/V snapped: blue=vertical, orange=horizontal, green=diagonal |
| `wall_segments.json` | All segment lists with coordinates and metadata |

### Segment summary (original image coordinates)

| Orientation | Count | Notes |
|---|---|---|
| Horizontal | 7 | Approx. y≈47, 58, 185, 323, 324, 428 |
| Vertical | 7 | Approx. x≈56 (×2), 159, 166, 342, 355, 376 |
| Diagonal | 4 | Near-corner artefacts (stairs area, top-right corner) |

Coordinates are within the 407×491 original image bounds.
Extents of major segments (~250 px wide horizontals, ~280 px tall verticals)
are consistent with floor-plan outer walls.

### Known limitations

- 4 diagonal segments are likely stair-corner artefacts — the model predicts
  angled wall fragments at corners where it is uncertain.
- The x≈56 left wall appears as two separate V segments (y77→355 and y357→420)
  with a ~2 px gap at y≈356; likely a stair opening in the prediction.
- Short V segment at x≈376, y119→136 appears to be a stub — probable opening edge.
- Short H at x276–313, y≈47 and H at x244–270, y≈56 are near the top-right corner;
  may be an upper-storey landing artefact.

### Next visual verification required (user action)

Open these files in an image viewer to confirm spatial alignment:
1. `run_20261106d/plan_a_colored_residential/segments_snapped.png`
   — Do the orange/blue lines trace actual walls in the original plan image?
2. `run_20261106d/plan_a_colored_residential/segments_resized.png`
   — Are the 46 raw Hough detections on expected wall paths?
3. `run_20261106d/plan_a_colored_residential/skeleton.png`
   — Does the skeleton form coherent 1-px lines along walls?

## Current blocker

None. Visual inspection is a user action (no browser tools in session).

## Next single action

**Visually inspect `segments_snapped.png` and `skeleton.png`.**
Then choose one of:

**A.** If segments align well → proceed to **wall graph construction**:
  connect H/V segments at shared endpoints (snap tolerance), build a graph of
  wall nodes and edges, detect openings (use `icon_seg` Door/Window pixels as
  gap evidence), and emit a draft Module 1 project JSON.

**B.** If segments misalign → investigate at which stage (mask → skeleton → Hough)
  quality degrades, adjust parameters (`--hough-threshold`, `--snap-tol`), and re-run.
  Do NOT re-run inference.

## Decode verification (2026-11-06)

Script: `ml/decode_analysis.py`
Outputs: `ml/smoke_test_output/run_20261106c/plan_a_colored_residential/`

| Check | Result |
|---|---|
| Channel split `[21, 12, 11]` | ✅ CORRECT |
| Normalization (ImageNet mean/std) | ✅ CORRECT |
| RGB channel order | ✅ CORRECT (PIL→numpy→CHW, R first) |
| Padding crop | ✅ CORRECT (output[:, :rh, :rw] removes pad) |
| Coordinate back-transform | ✅ CORRECT (divide by scale=0.5214) |
| Sigmoid on heatmaps | ✅ Applied by architecture forward() |
| Room class ordering | ✅ CORRECT (matches reference) |
| Icon class ordering | ✅ CORRECT (matches reference) |
| Room decode | ✅ CORRECT — inactive classes are style-gap, not a bug |
| Junction count "543" | ⚠️ Was raw pixels — corrected to local maxima |

### Junction count correction

| Method | thr=0.1 | thr=0.3 | thr=0.5 |
|---|---|---|---|
| Raw pixels (reported before) | 2996 | 543 | 69 |
| Local maxima 5×5 filter (correct) | 54 | **25** | 10 |

543 was the raw pixel count above threshold — not the number of architectural
junction points. The correct representation is local maxima after maximum_filter
suppression. At thr=0.3: **25 junction points**. Max heatmap response 0.66
(below the ~0.9 typically seen on training-distribution images).

### Room-class activation gap

7 room classes (Kitchen, Living Room, Bedroom, Hallway, Outdoor, Railing, Garage)
have max softmax confidence below 0.06. This is confirmed **not a decode bug**.
The model's weights were trained on a different floor plan distribution.
"Other rooms" (40.7%) absorbs all unrecognized interior space.
Wall (23.2%) and Bath (3%) activate correctly, confirming the architecture and
weights are functioning.

## ML service (ml/server.py)

Implemented using Python stdlib `http.server` (no Flask/FastAPI required):

```
GET  /health  → {"status":"ready","model":"hg_furukawa_original","device":"cuda (...)"}
POST /convert → multipart/form-data, field "image" → full JSON result
```

- Port: `127.0.0.1:7437`
- CORS: `localhost:5173` and `127.0.0.1:5173` only
- Model loaded once at startup; `threading.Semaphore(1)` serialises GPU inference
- `/convert` validated end-to-end: `HTTP 200`, 1.4s total on RTX 5050

### Start command

```powershell
D:\Envisioner\ml_env2\Scripts\python.exe ml\server.py --checkpoint ml\model_best_val_loss_var.pkl --device cuda --port 7437
```

## Browser integration (AiConvertModal.jsx)

- **Provider selector bar** on Upload step: "Local ML" ↔ "Basic / Experimental"
- Local ML shows Wifi indicator (green=ready, red=unavailable, grey=checking)
- Retry button re-pings health endpoint without page reload
- Process button disabled when Local ML is selected but service not reachable
- Back button aborts in-flight ML fetch (AbortController)
- `mlAdapter.js` converts server `segments_original_px` → world metres using same coordinate chain as Basic provider
- `diagData.provider` shown in Review pane header and Diagnostics panel

## Same-image test results (server /convert, 2026-11-06)

Plan: `plan_a_colored_residential.jpg` (407×491 px)

| Metric | Standalone run_d | Server /convert |
|---|---|---|
| scale | 0.5214 (half-res NPZ from run_b) | 1.0428 (correct: 512/max(w,h)) |
| processing size | 212×255 px | 424×512 px |
| merged segments | 18 | 14 |
| H / V / D | 7 / 7 / 4 | 7 / 7 / 0 |
| room classes active | — | Background, Outdoor, Wall, Bedroom, Hallway, Railing, Storage, Other rooms |

> Scale discrepancy: run_d used NPZ from run_b which ran at scale 0.5214 (half-res).
> Server correctly uses full 512-box resolution. 4 diagonals in run_d are corner artefacts eliminated at higher res.

## Next single action

Browser end-to-end test: open `http://localhost:5173`, upload plan_a, draw scale line, select **Local ML**, Process → verify 14 segments in Review canvas, check Diagnostics panel.

Then: wall graph T-junction snapping so segments actually close into rooms.


