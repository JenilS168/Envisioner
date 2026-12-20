# Envisioner AI Convert · plan-symbols-14

20 December 2026 · Installed local review candidate · v13 reference `d9ec134`

**Keep supervised review enabled.** The real-scan audit improved primarily through closet geometry. The joint model still transfers poorly to real scanned symbols. The complete service also has unresolved commercial data rights. Docker and Azure measurements remain outstanding.

[Visual comparison of 51 plans](../training/external_cache/phase2/plan-symbols-14/review.html) · [All predictions and scores](../training/external_cache/phase2/plan-symbols-14/comparison.json) · [Ant211 GLB](../training/external_cache/phase2/plan-symbols-14/extra/ant211.glb) · [Start and reproduce](../RELEASE.md) · [Training and rights](../training/UNIFIED_DATA.md)

## What changed

- Trained a randomly initialized, 222,966-parameter center detector for 17 furniture and fixture classes, five door or passage types, three window types and four stair types. Each semantic page gets a single joint forward pass. The new head replaces the online catalog-plus pass. The structural model, legacy CAD and mixed-symbol passes, geometry and arrow checks remain active. Bare line drawings keep their original route.
- Reconciled swing centers using projected hinges, nearby ink arcs and door leaves. Paired a jamb and a rail extension only where width, gap and alignment agree. Screened very small door responses against local ink and the plan's other openings. The existing editor still represents openings as doors or windows.
- Split wardrobe masks on printed dividers. Automatic selection requires a repeated panel span, wall backing, a clear front and an unambiguous footprint. A cabinet run can produce several objects. Check the actual panel count and facing direction before export.
- Added a rule for interrupted vertical dimensions. A three-digit label alone is insufficient. Both ticks, centered text, aligned rule strokes and at least two independent door spans must agree with the proposed unit.
- Enabled ONNX CPU allocation reuse and reused the existing grayscale input. Soft monochrome enlargements get one high-detail tile. Dense scans retain up to two. The API keeps schema 1.1, the 16,000,000-pixel input cap and the existing health and conversion routes.

## Separate held-out results

### Real fixture scans

The same 12 reserved layouts were evaluated at class-matched box IoU ≥ 0.50. Only fixed fixtures are annotated. Unlabelled loose furniture is excluded. The end-to-end detector includes inherited weights whose upstream training overlap cannot be independently eliminated. These layouts were excluded from the new training corpus. [Pipeline scores](../training/external_cache/v14/scan-pipeline-audit.json) · [Joint head alone](../training/external_cache/v14/joint-transfer.json)

| Detector | Matched / 147 | False positives | Missed | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| v13 proposals | 22 | 9 | 125 | 70.97% | 14.97% |
| v14 head alone | 2 | 11 | 145 | 15.38% | 1.36% |
| v14 combined proposals | 48 | 16 | 99 | 75.00% | 32.65% |
| v14 combined automatic selections | 8 | 0 | 139 | 100.00% | 5.44% |

Head-only real fixture AP50 was **2.12%** and mAP was **1.06%** over the seven represented classes with the online score floor of 0.14. The generated-sample metrics below overstate real-world performance. The eight automatic imports were seven wardrobes and one toilet. The sample is too small for a general 90% precision claim. The 26 additional true positives all came from wardrobes.

| Combined class | True | False | Missed | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| wardrobe | 29 | 8 | 57 | 78.38% | 33.72% |
| washer_dryer | 0 | 0 | 3 | — | 0.00% |
| sink | 10 | 7 | 13 | 58.82% | 43.48% |
| bathtub | 0 | 0 | 2 | — | 0.00% |
| toilet | 7 | 1 | 4 | 87.50% | 63.64% |
| stove | 2 | 0 | 9 | 100.00% | 18.18% |
| fridge | 0 | 0 | 11 | — | 0.00% |
| shower | 0 | 0 | 0 | — | — |

### Generated drawings

The installed second run used 4,800 training drawings, 600 validation drawings and 720 separate test drawings, balanced across six appearances. There were 77,065 positive and 31,079 negative annotations in training. The generator produced every drawing and its synchronized geometry. These are symbol sheets, with no independent real-house annotation claim. Both runs passed feasibility checks. The first pilot used a different seed range and the second was trained from scratch with supersampling, finer lines, room text and more negatives. Epoch 18 of 32 minimized validation loss.

[Validation](../training/external_cache/v14/multiscale/validation.json) · [Held-out measurements](../training/external_cache/v14/multiscale/test.json) · [Training history](../training/external_cache/v14/multiscale/history.json) · [Split and integrity audit](../training/external_cache/v14/verification.json)

AP uses descending confidence, one-to-one matches and 101 recall points. mAP averages IoU 0.50 through 0.95 in increments of 0.05. The raw test sweep starts at 0.01. Precision and recall use IoU 0.50 and frozen validation cutoffs. Stair rotation accuracy uses matched stair boxes after orientation screening. It measures the annotated quarter turn in the generated glyph, with no physical verification of ascent in an actual building.

| Task or appearance | AP50 | mAP | Precision | Recall |
|---|---:|---:|---:|---:|
| all | 97.03% | 80.09% | 97.27% | 96.20% |
| loose | 95.75% | 80.40% | 96.19% | 95.86% |
| fixed | 95.55% | 79.80% | 96.24% | 94.18% |
| doors | 99.07% | 75.24% | 98.55% | 98.35% |
| windows | 97.93% | 75.61% | 98.25% | 97.68% |
| stairs | 99.69% | 89.68% | 99.39% | 98.08% |
| cad | 98.55% | 82.02% | 98.27% | 97.34% |
| scan | 96.53% | 79.29% | 96.52% | 95.46% |
| shaded | 95.43% | 78.86% | 96.02% | 94.31% |
| color | 96.52% | 79.64% | 97.13% | 95.89% |
| inverted | 98.21% | 82.03% | 98.48% | 97.06% |
| minimal | 98.90% | 82.75% | 97.04% | 97.87% |

Stair rotation was correct on 1,628 of 1,636 matched staircases (99.51%). The test set includes 11,754 positives and 4,521 hard negatives.

| Class | Truth | Cut | AP50 | AP | Precision | Recall | Correct stair direction |
|---|---:|---:|---:|---:|---:|---:|---:|
| bed | 391 | 0.26 | 97.89% | 85.92% | 98.20% | 97.44% | — |
| sofa | 432 | 0.30 | 97.12% | 83.03% | 94.61% | 97.45% | — |
| armchair | 410 | 0.29 | 95.28% | 82.30% | 95.36% | 95.12% | — |
| chair | 418 | 0.25 | 90.01% | 68.61% | 92.57% | 92.34% | — |
| table | 444 | 0.25 | 97.93% | 80.74% | 99.77% | 97.07% | — |
| coffee_table | 424 | 0.26 | 94.16% | 76.93% | 95.49% | 94.81% | — |
| wardrobe | 406 | 0.37 | 98.91% | 84.09% | 98.76% | 97.78% | — |
| kitchen_counter | 403 | 0.27 | 98.70% | 79.79% | 95.88% | 98.26% | — |
| kitchen_island | 405 | 0.30 | 98.97% | 84.21% | 99.50% | 99.26% | — |
| stove | 395 | 0.32 | 92.67% | 77.07% | 92.33% | 94.43% | — |
| fridge | 387 | 0.26 | 93.94% | 76.47% | 94.30% | 94.06% | — |
| sink | 415 | 0.62 | 90.59% | 72.82% | 96.32% | 75.66% | — |
| toilet | 403 | 0.27 | 94.75% | 73.61% | 92.74% | 95.04% | — |
| bathtub | 405 | 0.29 | 96.86% | 85.28% | 99.24% | 96.79% | — |
| shower | 399 | 0.34 | 97.96% | 86.93% | 99.24% | 98.50% | — |
| desk | 401 | 0.34 | 97.89% | 85.25% | 97.49% | 96.76% | — |
| washer_dryer | 401 | 0.35 | 92.18% | 77.72% | 94.16% | 92.52% | — |
| swing | 390 | 0.27 | 99.97% | 83.38% | 99.23% | 98.97% | — |
| double | 415 | 0.33 | 100.00% | 82.28% | 100.00% | 98.07% | — |
| sliding | 385 | 0.29 | 98.95% | 78.22% | 99.48% | 99.74% | — |
| pocket | 378 | 0.28 | 97.86% | 64.12% | 98.39% | 97.09% | — |
| passage | 371 | 0.33 | 98.58% | 68.20% | 95.53% | 97.84% | — |
| single | 398 | 0.26 | 96.89% | 68.98% | 97.48% | 97.24% | — |
| multi_bay | 416 | 0.35 | 98.94% | 77.64% | 99.02% | 97.36% | — |
| recessed | 394 | 0.28 | 97.97% | 80.20% | 98.23% | 98.48% | — |
| straight | 409 | 0.28 | 99.88% | 89.32% | 98.53% | 98.29% | 98.76% |
| L | 410 | 0.25 | 99.99% | 89.02% | 99.76% | 99.27% | 100.00% |
| U | 450 | 0.29 | 98.90% | 90.16% | 99.32% | 97.33% | 99.54% |
| spiral | 399 | 0.25 | 100.00% | 90.20% | 100.00% | 97.49% | 99.74% |

### ResPlan band audit

[Independent band audit](../training/external_cache/v14/holdout.json) checked 741 layouts. The fast route accepted 728. The 727 inputs also accepted by the historical frozen reference were identical at the editor boundary. Of the 728, 504 passed and 3,873 of 4,022 rooms matched. The other 13 layouts require a fallback and are outside this band-only score.

## Development benchmarks

The following plans guided engineering decisions. A strict pass requires at least 95% wall precision and recall and exact matches with no extra rooms, windows or doors. Loose endpoints are reported separately.

| Metric | v13 | v14 |
|---|---:|---:|
| Public30 strict passes | 9/30 | 9/30 |
| ResPlan fast route | 12/12 | 12/12 |
| ResPlan strict passes | 7/12 | 7/12 |
| ResPlan wall recall / precision | 99.71% / 99.84% | 99.71% / 99.84% |
| CubiCasa strict passes | 2/18 | 2/18 |
| CubiCasa wall recall / precision | 97.35% / 88.33% | 97.35% / 88.33% |
| CubiCasa rooms | 97/111 | 97/111 |
| CubiCasa doors | 135/152 | 137/152 |
| CubiCasa windows | 105/120 | 106/120 |
| False CubiCasa windows | 28 | 24 |
| CubiCasa loose endpoints | 71 | 71 |
| Public30 furniture proposed / selected | 78 / 6 | 160 / 11 |
| Public30 stair proposals | 0 | 0 |
| Public30 scale candidates | 2/30 | 3/30 |
| Ant211 matched / proposed | 25 / 26 | 25 / 27 |
| Ant211 default selections matched | 9/9 | 9/9 |

Door matches increased on 1319 and 5100. Joining adjacent pane evidence recovered a window on 287. Wall errors and ambiguous symbols remain on noisy scans. The stricter full-plan pass count stayed flat. The additional Ant211 wardrobe proposal did not match an SVG label. Ant211 uses one-to-one assignment by class at IoU ≥ 0.50 with all 37 reference objects in the denominator.

The extra scale candidate on 1601 reads 360 across a 366-pixel span. A 3.60 m interpretation agrees with neighboring door widths, but no unit is printed. Confirm this suggestion before applying it. The original control, 1500, 3500 and 4000 RGB versions and the 4000-square grayscale control all retained two Bedroom labels, Hall and the vertical 42-foot reference (12.8016 m).

### All 18 CubiCasa scans

Counts are matched / reference / exported. All timings are seconds from the local one-core HTTP replay.

| Scan | Wall R | Wall P | Rooms | Doors | Windows | Loose ends | Time |
|---|---:|---:|---|---|---|---:|---:|
| 1622 | 99.13% | 75.82% | 0/0/3 | 5/5/5 | 2/3/5 | 5 | 2.787 |
| 13181 | 98.54% | 81.50% | 1/1/3 | 2/4/4 | 0/0/1 | 2 | 2.931 |
| 1601 | 97.58% | 86.08% | 1/3/4 | 6/6/10 | 3/5/5 | 8 | 1.536 |
| 2035 | 99.39% | 99.80% | 4/4/4 | 5/5/5 | 4/4/4 | 3 | 1.729 |
| 3868 | 98.82% | 96.86% | 5/5/5 | 6/6/6 | 6/6/6 | 2 | 2.029 |
| 1767 | 100.00% | 68.64% | 1/1/2 | 2/2/3 | 2/2/2 | 3 | 1.913 |
| 3638 | 100.00% | 97.84% | 7/7/7 | 8/8/8 | 3/4/3 | 1 | 2.136 |
| 6483 | 97.87% | 87.28% | 4/5/6 | 6/6/6 | 3/3/5 | 5 | 3.906 |
| 3801 | 98.04% | 77.88% | 3/4/5 | 5/6/6 | 4/4/4 | 7 | 2.927 |
| 6259 | 95.70% | 74.77% | 3/3/3 | 5/6/5 | 3/3/3 | 8 | 2.505 |
| 9334 | 100.00% | 93.23% | 7/7/8 | 10/10/10 | 4/4/4 | 2 | 3.047 |
| 7980 | 93.10% | 95.55% | 5/7/7 | 7/10/9 | 3/3/6 | 2 | 1.296 |
| 7037 | 99.27% | 100.00% | 9/9/9 | 11/12/11 | 10/10/10 | 5 | 4.375 |
| 1319 | 94.77% | 67.11% | 9/9/13 | 10/11/15 | 6/9/11 | 8 | 4.124 |
| 9671 | 97.32% | 100.00% | 9/11/9 | 12/13/12 | 6/6/6 | 3 | 1.525 |
| 287 | 97.25% | 97.44% | 11/13/14 | 15/18/16 | 20/23/20 | 0 | 4.143 |
| 5100 | 99.63% | 96.33% | 12/15/16 | 15/17/16 | 17/21/23 | 1 | 3.784 |
| 7606 | 87.46% | 94.16% | 6/7/6 | 7/7/7 | 10/10/12 | 6 | 4.411 |

### All 21 review and stress cases

Object counts are proposed / automatically selected. The repeated controls share their source image. None count as independent test drawings.

| Case | Furniture | Stairs | Labels | Scales | Tiles | HTTP s |
|---|---:|---:|---:|---:|---:|---:|
| ant211 | 27 / 9 | 0 / 0 | 6 | 0 | 0 | 2.832 |
| color | 2 / 0 | 1 / 1 | 3 | 1 | 0 | 2.609 |
| shaded | 1 / 0 | 1 / 0 | 0 | 0 | 0 | 1.899 |
| complex-compact | 0 / 0 | 0 / 0 | 4 | 0 | 0 | 2.424 |
| complex-garage | 10 / 9 | 0 / 0 | 0 | 0 | 0 | 1.798 |
| complex-stairs | 10 / 8 | 1 / 1 | 4 | 0 | 0 | 2.193 |
| complex-color | 0 / 0 | 0 / 0 | 5 | 2 | 0 | 2.269 |
| symbol-compact | 0 / 0 | 0 / 0 | 3 | 0 | 0 | 2.133 |
| symbol-stepped | 11 / 10 | 0 / 0 | 0 | 0 | 0 | 1.913 |
| style-plan1 | 14 / 5 | 0 / 0 | 3 | 0 | 0 | 2.127 |
| style-plan2 | 0 / 0 | 0 / 0 | 4 | 1 | 0 | 2.294 |
| style-plan3 | 0 / 0 | 0 / 0 | 7 | 0 | 0 | 1.906 |
| style-plan4 | 10 / 8 | 1 / 1 | 4 | 0 | 0 | 2.057 |
| style-plan5 | 4 / 2 | 1 / 1 | 4 | 0 | 0 | 2.482 |
| style-plan6 | 8 / 3 | 1 / 1 | 0 | 0 | 0 | 2.687 |
| style-plan7 | 14 / 1 | 0 / 0 | 0 | 0 | 0 | 2.283 |
| stress1500 | 2 / 0 | 1 / 1 | 3 | 1 | 0 | 2.674 |
| stress3500 | 2 / 0 | 1 / 1 | 3 | 1 | 0 | 3.081 |
| stress4000 | 2 / 0 | 1 / 1 | 3 | 1 | 0 | 3.453 |
| family_upscaled | 2 / 0 | 1 / 0 | 0 | 0 | 2 | 3.693 |
| square16mp | 2 / 0 | 1 / 1 | 3 | 1 | 1 | 4.259 |

The shaded family raster and its enlargement each retain one stair flight for review. No reliable UP cue was established. Style plans 5 and 6 kept their verified straight and U-shaped stairs. Several compact and label-only sheets still return no items. Bare ResPlan inputs contain no drawn furniture. Inferring a bed from a room name would invent its position.

## Latency, memory and validation

The Windows ONNX CPU worker ran with one logical processor, one inference thread and a 16 MP input limit. HTTP times include one local request per case, following a smoke conversion. They are a fixture distribution, not an Azure service-level estimate.

- Public30 median 1.633 s and p95 4.271 s. The five named high-resolution controls had p95 4.352 s. All eight tiled cases had p95 4.398 s. The five original compact speed controls ranged from 1.913 to 2.294 s. Style plan 6 took 2.687 s.
- Reusing ONNX CPU buffers and limiting only the soft grayscale detail path reduced public30 p95 from 4.959 s. The largest process working set increased from 1178.05 to 1427.10 MiB. Process working set cannot certify the cgroup peak. A uniform one-tile experiment lost rooms on 1319, 287 and 7606 plus openings on 5100. Dense scans retain their detail budget.

[Paired CPU measurements](../training/external_cache/phase2/plan-symbols-14/paired_cpu.json) use one warmed worker per version with identical CPU settings and opposite case order. They exclude HTTP and GLB work. Each case ran once per version.

| Case | v13 direct s | v14 direct s |
|---|---:|---:|
| 1500 | 2.685 | 2.409 |
| 3500 | 3.184 | 2.997 |
| 4000 | 3.251 | 3.082 |
| complex-color | 2.321 | 2.111 |
| symbol-stepped | 1.820 | 1.550 |
| symbol-compact | 2.190 | 2.043 |
| style-plan1 | 2.101 | 1.978 |
| style-plan2 | 2.366 | 2.139 |
| 287 | 4.735 | 4.134 |
| 6483 | 4.007 | 3.950 |
| 7037 | 4.842 | 4.350 |
| 7980 | 1.430 | 1.291 |
| square16mp | 5.561 | 3.944 |

### Checks and release status

- The Python suite passed all 74 tests. The standalone wall graph checks passed all 12 tests. The health and conversion smoke tests passed on the CPU configuration and on the default CUDA launcher configuration with the RTX 5050. Both test servers used private ports and were stopped after the checks. Vitest passed all 121 tests in 13 files. Oxlint exited successfully with 203 warnings. Vite built with a large-chunk warning.
- [GLB reload results](../training/external_cache/phase2/plan-symbols-14/glb-validation.json) cover 30 public plans, 21 extra controls, nine calibrated projects and an additional reviewed stair export. All 61 reopened with finite geometry, valid indices and bounds. A successful reload verifies the file structure. It cannot verify real construction dimensions or perfect furniture placement. Projects without a known scale use an assumed reference span.
- [Control geometry](../training/external_cache/v14/score_geometry.log) matched 1,007/1,007 wall samples, 11/11 junctions, 5/5 doors, 10/10 windows and 2/2 bedroom passage doors.
- All 13 checkpoint digests across five SHA-256 manifests and the separate OCR digest matched. The installed joint checkpoint is [unified_v14.pt](../models/phase2/unified_v14.pt). Its SHA-256 is `427e81553b783982a9e3b97c0d91c064cf73089980dc6ab1082ac5b8bb838a91`. The corpus check reread the 6,120 images and manifests and checked them against 97 reserved images. The duplicate scan found no collisions under the documented rules.
- The commercial release check returned a blocking status. The new training set is original procedural work. The overall stack still includes unverified and noncommercial dependencies. See the [rights inventory](../training/UNIFIED_DATA.md).
- The CI probe checks the version, single sheet-head call, OCR output, CPU quota, peak cgroup memory, 2 GiB limit and OOM counters. This host lacks Docker, a working WSL installation and a connected Azure or CI runner. The new Docker image, cgroup peak and Azure latency were not verified. No online deployment or remote publication took place.

### Release decision

Use v14 locally for supervised evaluation. Keep the v13 supporting models until independent, commercially authorized floor plans show that the joint network can replace them. Priority gaps are real fixtures beyond wardrobes, scan topology, missing or ambiguous opening hosts, and shaded stairs without direction evidence. A future real corpus should include per-drawing rights, repeated glyphs in different rooms, genuinely new drawing groups for final evaluation, and manual checks of placement and ascent.
