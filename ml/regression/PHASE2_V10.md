# Phase 2 floor plan benchmark · plan-symbols-10

14 December 2026 · Local Windows CPU · FP32 ONNX · Two inference threads

**Release decision — supervised review only.** All 49 HTTP responses went through the editor, serialization and GLB validation. The same drawings informed development, so this measures regression performance. The set includes repeated drawings, screenshot crops and three resizes of a single image. No fresh Azure measurement or production deployment was performed.

[Open the local plan comparison](../training/external_cache/phase2/plan-symbols-10/review.html) · [Full measurements](../training/external_cache/phase2/plan-symbols-10/comparison.json) · [Reproduction steps](../RELEASE.md)

## Public30 after editor import

| Measure | v9 | v10 |
|---|---:|---:|
| Wall length recall | 95.95% | 96.80% |
| Wall length precision | 84.56% | 87.10% |
| Matched rooms | 118/179 | 134/179 |
| Predicted rooms | 186 | 193 |
| Matched doors | 190/244 | 213/244 |
| Predicted doors | 250 | 242 |
| Matched windows | 148/203 | 178/203 |
| Predicted windows | 242 | 266 |
| Dangling endpoints | 262 | 128 |
| Full geometry passes out of 30 | 0 | 3 |
| Furniture proposals | 80 | 83 |
| Default furniture imports | 3 | 3 |
| Stair proposals | 12 | 12 |
| Default stair imports | 0 | 0 |
| OCR room labels | 0 | 19 |
| Scale suggestions | 1 | 1 |
| Vertical scale suggestions | 0 | 0 |
| Detail crops | 45 | 12 |
| Local HTTP median | 2.445 s | 4.088 s |
| Local HTTP p95 | 6.640 s | 10.264 s |

A pass requires every room, door and window matched without extras and at least 95% wall recall and precision. Room matches require polygon IoU of at least 0.75. Wall scores are length-weighted. Furniture, stair directions and OCR are evaluated separately.

| Source | Matched rooms | Matched doors | Matched windows | Loose ends |
|---|---:|---:|---:|---:|
| CubiCasa scans | 81/111 → 84/111 | 133/152 → 133/152 | 97/120 → 97/120 | 185 → 87 |
| ResPlan drawings | 37/68 → 50/68 | 57/92 → 80/92 | 51/83 → 81/83 | 77 → 41 |

The three complete geometry passes were `resplan_3382`, `resplan_15971` and `resplan_14592`. The first recovered all six missing doors. The nine-room scan `cc5k_7037` went from 6 to 9 matches. Two scans lost matches. Room matches on `cc5k_287` fell from 10 to 9 of 13. Window matches on `cc5k_5100` fell from 16 to 15 of 21. Additional windows still include false positives. Individual wall scores also vary by plan, as shown below.

## Cross-source blueprint and catalog

On `ant211.png`, wall segments changed from 146 to 38 and loose ends from 61 to 3. Raw door candidates rose from 0 to 8 and windows from 1 to 5. Those are unlabelled geometry counts. Six source labels were read — Living Room, Bedroom, Bath, Hallway, Dining Room and Kitchen. A printed label only reaches the editor when it falls inside a closed loop.

The v9 detector offered two sofas. Neither matched a labelled sofa. The v10 detector matched 18 of 37 annotated items (48.65% recall) from 22 proposals (81.82% precision). Four proposals missed the class or overlap requirement. Only one item was selected by default. This uses one-to-one same-class IoU ≥ 0.50 in cropped SVG coordinates. All 37 annotations count, including unsupported objects. Equivalent names such as TV stand and TV console use the mapping in `compare_phase2.py`.

Matched objects included 1 × bed, 4 × chair, 2 × nightstand, 2 × sink, 1 × stove, 2 × table, 1 × toilet, 1 × tv_console, 4 × wardrobe.

The expanded rules cover candidate desks, fridges and washers using printed text, CAD peaks and visual structure. Those three classes and spiral stairs have no confirmed true positives in this run. Turned flights and spirals remain review-only. All 12 public stair candidates remained unchecked. Their source regions include terrace decking, grids, cabinet divisions and sauna hatching. The separate arrow and UP controls verify that supported straight stairs can reach the 3D project.

## CPU and memory

The earlier live v9 figures supplied for public30 were 2.87 s median and 8.95 s p95. Local v10 missed both. Host timing varied materially between runs. The table below isolates the two revisions using the same local CPU, one warm-up each and opposite image orders, without HTTP or export. Each row is one observation per revision. The later crop-selection change left the regions for these three controls unchanged.

| Long edge | Tiles | v9 elapsed | v10 elapsed | v9 process CPU | v10 process CPU |
|---|---:|---:|---:|---:|---:|
| 1500 px | 9 → 2 | 14.838 s | 8.439 s | 27.094 s | 13.922 s |
| 3500 px | 9 → 2 | 17.008 s | 12.490 s | 30.203 s | 19.422 s |
| 4000 px | 9 → 2 | 18.471 s | 13.175 s | 30.250 s | 19.547 s |

All three controls retained 13 door and 13 window candidates with three loose ends. The 4–5 second target remains open. The deployed FP32 graph has a fixed batch of one. Inference uses sequential tiles and bounded accumulators. No checkpoint was trained or replaced.

Windows peak working set was 1,368,502,272 bytes on v9 and 1,337,344,000 bytes (1275.39 MiB) on v10. The 2 GiB container gate remains unverified. Docker and WSL are absent here. The CI check reads memory.peak, memory.max and OOM events under the 2 GiB cgroup limit and includes a 4000 × 4000 page. Run it before publishing.

## Verification

Both SHA-256 manifests passed, covering the original seven files and the two Phase 2 files. The HTTP smoke test passed. All 35 Python discovery tests, 12 standalone wall graph checks and 97 Vitest tests passed. Oxlint completed with warnings. Vite built successfully with a bundle size warning.

All 49 conversions exported valid GLBs. The comparison page passed a DOM check of 49 entries, overlay toggles, wraparound navigation and 147 local file links. All nine calibrated conversions passed. On the annotated control, all 1,007 wall samples were within 4 px, all 11 junctions connected within 5 px, and all 5 marked doors and 10 marked windows matched. Both marked passage doors on the separate example matched.

The calibrated checks caught drift at a shaded exterior corner. The alignment fix now uses the printed perimeter at that junction. Only `shaded` met the new perimeter condition in this set. Its row uses a fresh 3.518 s HTTP rerun. The Windows peak above comes from the full run before this last adjustment.

Six of the 19 additional cases auto-imported a straight flight, including three resizes of the same drawing. The U-shaped candidate on `style-plan6` stayed unchecked. The original colour plan and its 3500 px and 4000 px copies yielded the correct vertical 42′ 0″ scale suggestion. The 1500 px copy missed that dimension. Synthetic tests verified both rotated margins and projection back to the source coordinates.

The slower local HTTP times include the additional text and visual checks. The separate high-resolution CPU comparison above cannot establish Azure response times. Before any release, run the memory gate in Docker and repeat the same HTTP benchmark on a staging instance with the production CPU allocation.

## All 49 cases

Figures read v9 → v10. HTTP times include localhost transfer. D and W are raw opening counts. Labels and vertical dimensions count OCR suggestions. Furniture and stairs each show proposed/default-imported counts. Exports use a 16 m longest-side calibration to make the versions comparable.

| Plan | HTTP seconds | Tiles | Loose ends | D | W | Labels | Vertical dims | Furniture | Stairs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| cc5k_1622.scan | 2.533 → 8.408 | 0 → 0 | 13 → 6 | 5 → 5 | 16 → 16 | 0 → 0 | 0 → 0 | 4/0 → 4/0 | 1/0 → 1/0 |
| cc5k_13181.scan | 4.584 → 7.952 | 0 → 0 | 9 → 2 | 4 → 4 | 2 → 2 | 0 → 0 | 0 → 0 | 5/0 → 5/0 | 0/0 → 0/0 |
| cc5k_1601.scan | 1.871 → 3.172 | 0 → 0 | 11 → 9 | 13 → 13 | 11 → 11 | 0 → 0 | 0 → 0 | 3/0 → 3/0 | 0/0 → 0/0 |
| cc5k_2035.scan | 1.813 → 2.339 | 0 → 0 | 5 → 0 | 5 → 5 | 6 → 6 | 0 → 0 | 0 → 0 | 3/0 → 3/0 | 0/0 → 0/0 |
| cc5k_3868.scan | 3.028 → 4.255 | 0 → 0 | 29 → 11 | 6 → 6 | 10 → 10 | 0 → 0 | 0 → 0 | 3/0 → 3/0 | 0/0 → 0/0 |
| cc5k_1767.scan | 1.446 → 1.902 | 0 → 0 | 13 → 4 | 3 → 3 | 11 → 12 | 0 → 0 | 0 → 0 | 2/0 → 2/0 | 0/0 → 0/0 |
| cc5k_3638.scan | 2.357 → 1.929 | 0 → 0 | 3 → 1 | 8 → 8 | 4 → 4 | 0 → 0 | 0 → 0 | 4/0 → 5/0 | 0/0 → 0/0 |
| cc5k_6483.scan | 3.415 → 4.545 | 0 → 0 | 24 → 6 | 6 → 6 | 6 → 6 | 0 → 0 | 0 → 0 | 4/0 → 4/0 | 0/0 → 0/0 |
| cc5k_3801.scan | 2.7 → 3.306 | 0 → 0 | 14 → 8 | 6 → 6 | 5 → 5 | 0 → 0 | 0 → 0 | 3/0 → 4/0 | 0/0 → 0/0 |
| cc5k_6259.scan | 2.928 → 2.749 | 0 → 0 | 10 → 9 | 5 → 5 | 16 → 16 | 0 → 1 | 0 → 0 | 3/0 → 3/0 | 0/0 → 0/0 |
| cc5k_9334.scan | 4.323 → 5.061 | 6 → 2 | 3 → 2 | 10 → 10 | 4 → 4 | 0 → 2 | 0 → 0 | 4/0 → 4/0 | 1/0 → 1/0 |
| cc5k_7980.scan | 1.65 → 4.093 | 0 → 0 | 9 → 6 | 12 → 12 | 8 → 8 | 0 → 0 | 0 → 0 | 3/0 → 3/0 | 0/0 → 0/0 |
| cc5k_7037.scan | 7.066 → 11.28 | 9 → 2 | 9 → 5 | 13 → 13 | 11 → 11 | 0 → 5 | 0 → 0 | 18/3 → 18/3 | 2/0 → 2/0 |
| cc5k_1319.scan | 6.916 → 10.104 | 9 → 2 | 9 → 8 | 18 → 17 | 16 → 16 | 0 → 3 | 0 → 0 | 5/0 → 5/0 | 1/0 → 1/0 |
| cc5k_9671.scan | 1.772 → 4.77 | 0 → 0 | 9 → 1 | 12 → 12 | 6 → 6 | 0 → 4 | 0 → 0 | 5/0 → 6/0 | 0/0 → 0/0 |
| cc5k_287.scan | 5.323 → 10.308 | 6 → 2 | 3 → 3 | 15 → 15 | 25 → 27 | 0 → 3 | 0 → 0 | 2/0 → 2/0 | 4/0 → 4/0 |
| cc5k_5100.scan | 6.302 → 10.21 | 9 → 2 | 3 → 0 | 22 → 22 | 23 → 28 | 0 → 1 | 0 → 0 | 2/0 → 2/0 | 0/0 → 0/0 |
| cc5k_7606.scan | 5.346 → 9.957 | 6 → 2 | 9 → 6 | 7 → 7 | 19 → 21 | 0 → 0 | 0 → 0 | 7/0 → 7/0 | 3/0 → 3/0 |
| resplan_13934 | 2.203 → 0.072 | 0 → 0 | 4 → 0 | 14 → 7 | 7 → 5 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_12531 | 2.249 → 0.071 | 0 → 0 | 6 → 4 | 4 → 5 | 9 → 5 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_9926 | 2.186 → 4.296 | 0 → 0 | 8 → 7 | 13 → 13 | 3 → 3 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_3382 | 2.138 → 0.073 | 0 → 0 | 6 → 0 | 4 → 6 | 7 → 6 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_15971 | 2.299 → 0.063 | 0 → 0 | 8 → 1 | 10 → 7 | 8 → 8 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_14203 | 2.322 → 0.058 | 0 → 0 | 5 → 1 | 10 → 7 | 4 → 4 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_9033 | 2.311 → 0.076 | 0 → 0 | 6 → 1 | 14 → 6 | 16 → 9 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_14592 | 2.292 → 0.076 | 0 → 0 | 0 → 0 | 22 → 7 | 5 → 5 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_16737 | 2.216 → 4.372 | 0 → 0 | 10 → 10 | 17 → 11 | 12 → 15 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_7660 | 5.73 → 4.371 | 0 → 0 | 5 → 6 | 20 → 10 | 10 → 10 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_780 | 4.618 → 0.068 | 0 → 0 | 6 → 4 | 19 → 10 | 14 → 11 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| resplan_11914 | 4.321 → 4.083 | 0 → 0 | 13 → 7 | 24 → 6 | 6 → 4 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| ant211 | 4.259 → 8.275 | 0 → 0 | 61 → 3 | 0 → 8 | 1 → 5 | 1 → 6 | 0 → 0 | 2/0 → 22/1 | 1/0 → 0/0 |
| color | 4.666 → 6.486 | 0 → 0 | 6 → 4 | 11 → 11 | 12 → 12 | 2 → 3 | 0 → 1 | 1/0 → 1/0 | 1/0 → 1/1 |
| shaded | 4.278 → 3.518 | 0 → 0 | 13 → 6 | 9 → 9 | 5 → 5 | 0 → 0 | 0 → 0 | 0/0 → 0/0 | 1/0 → 1/0 |
| complex-compact | 4.579 → 7.537 | 0 → 0 | 2 → 2 | 6 → 6 | 11 → 11 | 4 → 4 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| complex-garage | 1.644 → 3.555 | 0 → 0 | 8 → 6 | 11 → 11 | 12 → 12 | 0 → 0 | 0 → 0 | 10/8 → 10/8 | 0/0 → 0/0 |
| complex-stairs | 2.257 → 4.638 | 0 → 0 | 9 → 8 | 8 → 8 | 19 → 19 | 4 → 4 | 0 → 0 | 10/8 → 10/8 | 1/0 → 1/1 |
| complex-color | 2.51 → 7.342 | 0 → 0 | 6 → 6 | 13 → 13 | 9 → 9 | 4 → 5 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| symbol-compact | 1.981 → 5.265 | 0 → 0 | 3 → 3 | 5 → 5 | 12 → 12 | 3 → 3 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| symbol-stepped | 1.739 → 4.808 | 0 → 0 | 6 → 4 | 8 → 8 | 8 → 8 | 0 → 0 | 0 → 0 | 11/10 → 11/10 | 0/0 → 0/0 |
| style-plan1 | 2.367 → 6.247 | 0 → 0 | 8 → 5 | 13 → 13 | 8 → 8 | 3 → 3 | 0 → 0 | 15/4 → 15/4 | 0/0 → 0/0 |
| style-plan2 | 2.146 → 6.864 | 0 → 0 | 2 → 2 | 5 → 5 | 12 → 12 | 3 → 4 | 0 → 0 | 0/0 → 0/0 | 0/0 → 0/0 |
| style-plan3 | 1.972 → 6.114 | 0 → 0 | 2 → 1 | 7 → 7 | 10 → 10 | 5 → 7 | 0 → 0 | 1/0 → 1/0 | 0/0 → 0/0 |
| style-plan4 | 2.222 → 6.024 | 0 → 0 | 11 → 8 | 12 → 12 | 20 → 20 | 4 → 4 | 0 → 0 | 10/8 → 10/8 | 1/0 → 1/1 |
| style-plan5 | 2.559 → 5.648 | 0 → 0 | 18 → 12 | 10 → 10 | 10 → 10 | 4 → 4 | 0 → 0 | 4/2 → 4/2 | 1/0 → 1/0 |
| style-plan6 | 2.299 → 7.379 | 0 → 0 | 13 → 8 | 15 → 15 | 19 → 19 | 0 → 0 | 0 → 0 | 8/3 → 8/3 | 1/0 → 1/0 |
| style-plan7 | 2.179 → 6.922 | 0 → 0 | 6 → 5 | 13 → 13 | 16 → 16 | 0 → 0 | 0 → 0 | 14/2 → 14/2 | 0/0 → 0/0 |
| stress1500 | 6.608 → 8.637 | 9 → 2 | 3 → 3 | 13 → 13 | 13 → 13 | 2 → 3 | 0 → 0 | 1/0 → 1/0 | 1/0 → 1/1 |
| stress3500 | 7.562 → 10.374 | 9 → 2 | 3 → 3 | 13 → 13 | 13 → 13 | 1 → 1 | 0 → 1 | 1/0 → 1/0 | 1/0 → 1/1 |
| stress4000 | 7.803 → 8.151 | 9 → 2 | 3 → 3 | 13 → 13 | 13 → 13 | 0 → 1 | 0 → 1 | 1/0 → 1/0 | 1/0 → 1/1 |

## Per-plan reference matches

| Plan | Rooms | Doors | Windows | Wall recall | Wall precision |
|---|---:|---:|---:|---:|---:|
| cc5k_1622.scan | 0/0 → 0/0 | 5/5 → 5/5 | 2/3 → 2/3 | 98.25% → 98.25% | 70.89% → 73.55% |
| cc5k_13181.scan | 1/1 → 1/1 | 2/4 → 2/4 | 0/0 → 0/0 | 98.54% → 98.54% | 69.54% → 72.53% |
| cc5k_1601.scan | 1/3 → 1/3 | 6/6 → 6/6 | 3/5 → 3/5 | 96.20% → 94.89% | 84.27% → 84.87% |
| cc5k_2035.scan | 4/4 → 4/4 | 4/5 → 4/5 | 3/4 → 3/4 | 92.09% → 91.31% | 93.48% → 96.73% |
| cc5k_3868.scan | 3/5 → 3/5 | 6/6 → 6/6 | 4/6 → 4/6 | 99.85% → 99.76% | 49.08% → 59.18% |
| cc5k_1767.scan | 0/1 → 0/1 | 2/2 → 2/2 | 2/2 → 2/2 | 100.00% → 100.00% | 47.00% → 50.87% |
| cc5k_3638.scan | 7/7 → 7/7 | 8/8 → 8/8 | 3/4 → 3/4 | 100.00% → 100.00% | 96.91% → 97.84% |
| cc5k_6483.scan | 0/5 → 0/5 | 6/6 → 6/6 | 3/3 → 3/3 | 97.29% → 96.50% | 55.40% → 57.28% |
| cc5k_3801.scan | 3/4 → 3/4 | 5/6 → 5/6 | 4/4 → 4/4 | 99.14% → 98.04% | 71.95% → 73.56% |
| cc5k_6259.scan | 3/3 → 3/3 | 5/6 → 5/6 | 3/3 → 3/3 | 93.33% → 93.33% | 65.09% → 65.62% |
| cc5k_9334.scan | 7/7 → 7/7 | 10/10 → 10/10 | 4/4 → 4/4 | 100.00% → 100.00% | 93.71% → 93.23% |
| cc5k_7980.scan | 3/7 → 3/7 | 7/10 → 7/10 | 2/3 → 2/3 | 92.76% → 92.16% | 82.89% → 88.25% |
| cc5k_7037.scan | 6/9 → 9/9 | 11/12 → 11/12 | 10/10 → 10/10 | 99.22% → 99.27% | 97.91% → 100.00% |
| cc5k_1319.scan | 8/9 → 9/9 | 9/11 → 9/11 | 6/9 → 6/9 | 94.14% → 94.45% | 66.30% → 66.52% |
| cc5k_9671.scan | 9/11 → 9/11 | 12/13 → 12/13 | 4/6 → 4/6 | 98.36% → 97.32% | 93.65% → 97.37% |
| cc5k_287.scan | 10/13 → 9/13 | 14/18 → 14/18 | 18/23 → 19/23 | 94.72% → 93.77% | 96.08% → 96.25% |
| cc5k_5100.scan | 11/15 → 11/15 | 14/17 → 14/17 | 16/21 → 15/21 | 99.15% → 99.63% | 94.73% → 95.65% |
| cc5k_7606.scan | 5/7 → 5/7 | 7/7 → 7/7 | 10/10 → 10/10 | 90.85% → 88.13% | 90.75% → 92.94% |
| resplan_13934 | 4/6 → 4/6 | 4/8 → 7/8 | 5/5 → 5/5 | 96.29% → 98.32% | 94.30% → 100.00% |
| resplan_12531 | 1/4 → 3/4 | 1/5 → 3/5 | 3/5 → 5/5 | 89.78% → 94.78% | 97.53% → 94.93% |
| resplan_9926 | 3/4 → 3/4 | 8/9 → 8/9 | 2/2 → 2/2 | 93.99% → 90.33% | 96.24% → 96.66% |
| resplan_3382 | 1/5 → 5/5 | 0/6 → 6/6 | 5/6 → 6/6 | 89.34% → 100.00% | 99.09% → 100.00% |
| resplan_15971 | 3/6 → 6/6 | 4/7 → 7/7 | 6/8 → 8/8 | 96.03% → 100.00% | 97.46% → 100.00% |
| resplan_14203 | 4/5 → 4/5 | 7/8 → 7/8 | 2/4 → 4/4 | 99.49% → 97.46% | 98.77% → 100.00% |
| resplan_9033 | 4/5 → 4/5 | 4/5 → 5/5 | 5/9 → 9/9 | 97.74% → 99.86% | 98.79% → 98.57% |
| resplan_14592 | 3/4 → 4/4 | 6/7 → 7/7 | 3/5 → 5/5 | 100.00% → 100.00% | 99.23% → 100.00% |
| resplan_16737 | 2/10 → 2/10 | 4/12 → 9/12 | 7/15 → 13/15 | 83.70% → 93.87% | 92.61% → 97.64% |
| resplan_7660 | 5/7 → 5/7 | 7/9 → 8/9 | 7/10 → 10/10 | 96.74% → 97.81% | 96.82% → 97.40% |
| resplan_780 | 5/7 → 7/7 | 9/9 → 9/9 | 5/10 → 10/10 | 99.72% → 99.18% | 98.87% → 97.28% |
| resplan_11914 | 2/5 → 3/5 | 3/7 → 4/7 | 1/4 → 4/4 | 90.23% → 94.19% | 92.49% → 97.97% |
