# Envisioner Phase 2 · plan-symbols-11

14 December 2026 · Local Windows candidate · CPU ONNX and CUDA smoke tests

**Release decision — supervised local review.** The converter is ready to try locally. Keep human review for complex scans and furniture. The 2 GiB cgroup test and live Azure test are outstanding. The CAD data also has noncommercial restrictions. No deployment was performed.

[Compare all 49 cases](../training/external_cache/phase2/plan-symbols-11/review.html) · [Full measurements](../training/external_cache/phase2/plan-symbols-11/comparison.json) · [Example 3D model](../training/external_cache/phase2/plan-symbols-11/public30/resplan_16737.glb) · [Reproduction steps](../RELEASE.md)

## Training

Two models trained on the local RTX 5050 after successful single-batch checks. Both are additional weights. The full structural checkpoint, FP32 export and seven other baseline files still match their original manifests. The new files have a separate SHA-256 manifest.

| Component | Training | Validation | Test | Selection |
|---|---:|---:|---:|---|
| Clean line drawings | 13,405 | 742 | 741 | Epoch 7 of 8 by summed validation F1 |
| Supplemental CAD recognition | 1,083 | 120 | 128 | Epoch 16 of 28 by validated matches |

The structural model learned six directional masks for horizontal and vertical walls, doors and windows. Training used mirrored and transposed layouts with contrast and background variation. The source was He Zhang’s [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp) release under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), derived from [ResPlan by Abouagour and colleagues](https://arxiv.org/abs/2508.14006). The converter rasterized the annotations and removed identical images before splitting. Public30 identifiers were excluded. Pixel F1 on 741 unseen drawings was 93.43% for walls, 85.94% for doors and 86.44% for windows. These scores measure masks.

The second model fine-tuned the existing 13-class catalog model using the same drawing-group partitions as the original. The dataset includes 670 newly fetched images. Identical RGB images were removed. These are CAD drawings and crops, often from related sheets. The training totals count examples and can include drawings previously seen by older models. The [FloorPlanCAD authors](https://floorplancad.github.io/) describe the annotations as noncommercial. Keep those weights in local evaluation pending clearance or replacement with suitable training data.

## Independent structural check

The two specialized paths accepted 657 and 727 of 741 held-out layouts, respectively. The table compares the 649 drawings accepted by both, using the same graph builder, editor, serializer and GLB exporter. It isolates the clean drawing paths. Fourteen pages rejected by the new path would use the regular fallback and were excluded from these scores. This audit produced 1,376 verified GLBs across both paths. It did not evaluate furniture, OCR or the full HTTP service on those drawings.

| Matched metric on 649 common plans | v10 | v11 |
|---|---:|---:|
| Wall length recall | 97.65% | 99.85% |
| Wall length precision | 98.77% | 99.88% |
| Rooms | 2,576 / 3,566 | 3,446 / 3,566 |
| Doors | 3,984 / 4,563 | 4,483 / 4,563 |
| Windows | 4,301 / 4,550 | 4,516 / 4,550 |
| Complete geometry passes | 91 / 649 | 453 / 649 |

Across all 727 accepted by v11, 503 passed. A complete geometry pass requires at least 95% wall recall and precision, every reference room, door and window matched, and no extras in those three categories. A room requires polygon IoU ≥ 0.75. Openings require the correct type, centre within 20 units of a 1024-unit image and wall direction within 15°. This criterion allows some loose wall ends. [Audit totals](../training/external_cache/v11/holdout.json)

## Mixed-source regression set

The 30 labelled plans informed development. The 19 additional cases include crops and repeated resolutions. All 49 were replayed through HTTP, imported into the editor conversion code, serialized and exported to GLB. The benchmark uses a common 16 m reference on the longest side. Counts of raw proposals on unlabelled images are diagnostic.

| Public30 | v10 | v11 |
|---|---:|---:|
| Wall recall | 96.80% | 97.59% |
| Wall precision | 87.10% | 87.63% |
| Rooms matched / reference | 134 / 179 | 148 / 179 |
| Doors matched / reference | 213 / 244 | 221 / 244 |
| Windows matched / reference | 178 / 203 | 181 / 203 |
| Rooms / doors / windows produced | 193 / 242 / 266 | 202 / 246 / 262 |
| Loose ends | 128 | 119 |
| Complete passes | 3 / 30 | 6 / 30 |
| Raw furniture / imported | 83 / 3 | 83 / 3 |
| Raw stairs / imported | 12 / 0 | 12 / 0 |
| Labels / scale suggestions | 19 / 1 | 19 / 1 |

The largest gain came from clean residential drawings. Room matches rose from 50 to 64 of 68. On the complex sample resplan_16737 the converter recovered all ten rooms, up from two. It still proposed an extra door and missed one window. The loose end count increased by one on each of resplan_13934 and resplan_9033. No individual public plan lost a room, door or window match compared with v10.

On 18 scanned plans, rooms stayed at 84 of 111 and doors at 133 of 152. A check for overlapping wide windows and repeated mullions improved window matches from 97 to 99 of 120. The scan cc5k_5100 improved from 15 to 17 window matches. The scan cc5k_287 remains at 9 of 13 rooms. Scans account for 87 of the 119 remaining loose ends. Extra detections and incomplete partitions still require review.

## Furniture and stairs

On the 128 CAD test drawings, the unrestricted new catalog head returned 199 correct and 60 false detections, including 38 false chairs. Its chair and sofa outputs are disabled. It only contributes unchecked tables, wardrobes, sinks and toilets. A second check looks for the tank boundary to reject printed characters resembling fixtures.

| Supplemental catalog evaluation | v10 | v11 combined |
|---|---:|---:|
| Correct / 716 eligible objects | 80 | 100 |
| False detections | 5 | 7 |
| Precision | 94.1% | 93.5% |
| Recall | 11.2% | 14.0% |

This comparison isolates the two supplemental heads and deduplication. Other detectors were excluded. Matching requires the same class and box IoU ≥ 0.50. The class gate was tightened after inspecting errors, so the final catalog results are exploratory. [Per-class counts](../training/external_cache/v11/catalog-test.json)

On the independent dark AntPlan example, both full pipelines matched 18 of 37 objects among 22 proposals. Only one item was selected by default. None of the 12 public stair proposals had verified direction. Six additional cases including resized copies auto-imported a straight flight. The U-shaped candidate remained unchecked.

## CPU time and memory

The same-host comparison ran one warmed pass per version with reversed case order, two Torch and ONNX CPU threads, one OpenCV thread and no HTTP transport. It used v10 source from ffa1d2d. This comparison preceded the final mullion and printed-character filters. The final column uses the full current HTTP service. The earlier v10 HTTP run on a different occasion measured 4.088 s median and 10.264 s p95. The paired figures are a more useful estimate of the change.

| Workload | Paired v10 | Paired v11 | Final v11 HTTP |
|---|---:|---:|---:|
| Public30 median | 2.235 s | 1.366 s | 1.391 s |
| Public30 p95 | 6.131 s | 3.058 s | 3.023 s |
| 1500 px | 3.245 s | 2.687 s | 2.708 s |
| 3500 px | 4.814 s | 3.622 s | 3.638 s |
| 4000 px | 5.133 s | 3.923 s | 3.926 s |

All three sizes retained 13 door and 13 window proposals with three loose ends. Text recognition overlaps object detection. The gradient detector skips regions that cannot satisfy the existing shape checks. The two OCR fields report time spent performing OCR and time waiting for it, respectively. Adding total OCR time to extraction time would double count the overlap.

Peak Windows worker memory across the final replay and the 4000 × 4000 probe was 1,326,579,712 bytes (1265.12 MiB). The paired v11 run peaked at 1,300.46 MiB. Neither process measurement certifies a container. Docker and WSL are unavailable locally. CI checks cgroup peak, limit and OOM events and now includes a generated two-room fixture for the new model. A passing CI run and a staging test on Azure with the intended CPU, memory and request load are required for production approval. No new live performance claim is made.

## Verification

Both CPU ONNX and automatic CUDA startup passed health and conversion smoke tests. The calibrated tests passed on nine plans. All 1,007 wall samples, 11 junctions, 5 marked doors, 10 marked windows and 2 passage doors met their checks. The Python suite passed 43 tests, with 12 additional wall graph checks. Vitest passed all 97 tests. Oxlint completed with warnings and Vite built with a chunk size warning.

## Per-plan replay

Times are seconds from separate localhost HTTP replays. D and W count raw openings. F and S count proposed and selected items. The first value is v10 and the second is v11.

| Case | Time | Loose ends | D | W | F | S | OCR labels | Vertical dimensions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| cc5k_1622.scan | 8.408 → 2.096 | 6 → 6 | 5 → 5 | 16 → 13 | 4/0 → 4/0 | 1/0 → 1/0 | 0 → 0 | 0 → 0 |
| cc5k_13181.scan | 7.952 → 2.126 | 2 → 2 | 4 → 4 | 2 → 2 | 5/0 → 5/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_1601.scan | 3.172 → 1.085 | 9 → 9 | 13 → 13 | 11 → 11 | 3/0 → 3/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_2035.scan | 2.339 → 1.361 | 0 → 0 | 5 → 5 | 6 → 6 | 3/0 → 3/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_3868.scan | 4.255 → 2.086 | 11 → 11 | 6 → 6 | 10 → 10 | 3/0 → 3/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_1767.scan | 1.902 → 1.421 | 4 → 4 | 3 → 3 | 12 → 12 | 2/0 → 2/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_3638.scan | 1.929 → 1.67 | 1 → 1 | 8 → 8 | 4 → 4 | 5/0 → 5/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_6483.scan | 4.545 → 3.421 | 6 → 6 | 6 → 6 | 6 → 6 | 4/0 → 4/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_3801.scan | 3.306 → 1.965 | 8 → 8 | 6 → 6 | 5 → 5 | 4/0 → 4/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_6259.scan | 2.749 → 1.962 | 9 → 9 | 5 → 5 | 16 → 16 | 3/0 → 3/0 | 0/0 → 0/0 | 1 → 1 | 0 → 0 |
| cc5k_9334.scan | 5.061 → 1.965 | 2 → 2 | 10 → 10 | 4 → 4 | 4/0 → 4/0 | 1/0 → 1/0 | 2 → 2 | 0 → 0 |
| cc5k_7980.scan | 4.093 → 1.089 | 6 → 6 | 12 → 12 | 8 → 8 | 3/0 → 3/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| cc5k_7037.scan | 11.28 → 2.988 | 5 → 5 | 13 → 13 | 11 → 11 | 18/3 → 18/3 | 2/0 → 2/0 | 5 → 5 | 0 → 0 |
| cc5k_1319.scan | 10.104 → 2.698 | 8 → 8 | 17 → 17 | 16 → 16 | 5/0 → 5/0 | 1/0 → 1/0 | 3 → 3 | 0 → 0 |
| cc5k_9671.scan | 4.77 → 1.218 | 1 → 1 | 12 → 12 | 6 → 6 | 6/0 → 6/0 | 0/0 → 0/0 | 4 → 4 | 0 → 0 |
| cc5k_287.scan | 10.308 → 2.829 | 3 → 3 | 15 → 15 | 27 → 27 | 2/0 → 2/0 | 4/0 → 4/0 | 3 → 3 | 0 → 0 |
| cc5k_5100.scan | 10.21 → 2.421 | 0 → 0 | 22 → 22 | 28 → 29 | 2/0 → 2/0 | 0/0 → 0/0 | 1 → 1 | 0 → 0 |
| cc5k_7606.scan | 9.957 → 3.052 | 6 → 6 | 7 → 7 | 21 → 21 | 7/0 → 7/0 | 3/0 → 3/0 | 0 → 0 | 0 → 0 |
| resplan_13934 | 0.072 → 0.048 | 0 → 1 | 7 → 9 | 5 → 5 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_12531 | 0.071 → 0.026 | 4 → 4 | 5 → 5 | 5 → 5 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_9926 | 4.296 → 1.54 | 7 → 7 | 13 → 13 | 3 → 3 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_3382 | 0.073 → 0.025 | 0 → 0 | 6 → 6 | 6 → 6 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_15971 | 0.063 → 0.026 | 1 → 0 | 7 → 7 | 8 → 8 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_14203 | 0.058 → 0.025 | 1 → 0 | 7 → 8 | 4 → 4 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_9033 | 0.076 → 0.025 | 1 → 2 | 6 → 5 | 9 → 9 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_14592 | 0.076 → 0.026 | 0 → 0 | 7 → 7 | 5 → 5 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_16737 | 4.372 → 0.031 | 10 → 4 | 11 → 13 | 15 → 14 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_7660 | 4.371 → 0.026 | 6 → 5 | 10 → 9 | 10 → 10 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_780 | 0.068 → 0.027 | 4 → 4 | 10 → 9 | 11 → 10 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| resplan_11914 | 4.083 → 0.025 | 7 → 5 | 6 → 7 | 4 → 4 | 0/0 → 0/0 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| ant211 | 8.275 → 1.914 | 3 → 3 | 8 → 8 | 5 → 5 | 22/1 → 22/1 | 0/0 → 0/0 | 6 → 6 | 0 → 0 |
| color | 6.486 → 1.871 | 4 → 4 | 11 → 11 | 12 → 12 | 1/0 → 1/0 | 1/1 → 1/1 | 3 → 3 | 1 → 1 |
| shaded | 3.518 → 1.463 | 6 → 6 | 9 → 9 | 5 → 5 | 0/0 → 0/0 | 1/0 → 1/0 | 0 → 0 | 0 → 0 |
| complex-compact | 7.537 → 1.62 | 2 → 2 | 6 → 6 | 11 → 11 | 0/0 → 0/0 | 0/0 → 0/0 | 4 → 4 | 0 → 0 |
| complex-garage | 3.555 → 1.132 | 6 → 6 | 11 → 11 | 12 → 12 | 10/8 → 10/8 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| complex-stairs | 4.638 → 1.471 | 8 → 8 | 8 → 8 | 19 → 19 | 10/8 → 10/8 | 1/1 → 1/1 | 4 → 4 | 0 → 0 |
| complex-color | 7.342 → 1.638 | 6 → 6 | 13 → 13 | 9 → 9 | 0/0 → 0/0 | 0/0 → 0/0 | 5 → 5 | 0 → 0 |
| symbol-compact | 5.265 → 1.397 | 3 → 3 | 5 → 5 | 12 → 12 | 0/0 → 0/0 | 0/0 → 0/0 | 3 → 3 | 0 → 0 |
| symbol-stepped | 4.808 → 1.026 | 4 → 4 | 8 → 8 | 8 → 8 | 11/10 → 11/10 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| style-plan1 | 6.247 → 1.609 | 5 → 5 | 13 → 13 | 8 → 8 | 15/4 → 15/4 | 0/0 → 0/0 | 3 → 3 | 0 → 0 |
| style-plan2 | 6.864 → 1.5 | 2 → 2 | 5 → 5 | 12 → 12 | 0/0 → 0/0 | 0/0 → 0/0 | 4 → 4 | 0 → 0 |
| style-plan3 | 6.114 → 1.337 | 1 → 1 | 7 → 7 | 10 → 10 | 1/0 → 1/0 | 0/0 → 0/0 | 7 → 7 | 0 → 0 |
| style-plan4 | 6.024 → 1.966 | 8 → 8 | 12 → 12 | 20 → 20 | 10/8 → 10/8 | 1/1 → 1/1 | 4 → 4 | 0 → 0 |
| style-plan5 | 5.648 → 1.737 | 12 → 12 | 10 → 10 | 10 → 10 | 4/2 → 4/2 | 1/0 → 1/0 | 4 → 4 | 0 → 0 |
| style-plan6 | 7.379 → 1.813 | 8 → 8 | 15 → 15 | 19 → 19 | 8/3 → 8/3 | 1/0 → 1/0 | 0 → 0 | 0 → 0 |
| style-plan7 | 6.922 → 1.414 | 5 → 5 | 13 → 13 | 16 → 16 | 14/2 → 14/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 |
| stress1500 | 8.637 → 2.708 | 3 → 3 | 13 → 13 | 13 → 13 | 1/0 → 1/0 | 1/1 → 1/1 | 3 → 3 | 0 → 0 |
| stress3500 | 10.374 → 3.638 | 3 → 3 | 13 → 13 | 13 → 13 | 1/0 → 1/0 | 1/1 → 1/1 | 1 → 1 | 1 → 1 |
| stress4000 | 8.151 → 3.926 | 3 → 3 | 13 → 13 | 13 → 13 | 1/0 → 1/0 | 1/1 → 1/1 | 1 → 1 | 1 → 1 |
