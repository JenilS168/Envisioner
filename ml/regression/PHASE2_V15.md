# Envisioner AI Convert · plan-symbols-15

**Local review candidate.** The installed v15 service retains schema 1.1 and the 16 million pixel limit. It gains one strict Public30 pass and six correct fixture proposals across 12 real scans. It still misses 93 of 147 labelled fixtures. Keep manual review enabled. Linux container performance and commercial data rights remain release blockers.

[Launch and reproduce](../RELEASE.md) · [Local interactive comparison of 51 plans](../training/external_cache/phase2/plan-symbols-15/review.html) · [Data, attribution and rights](../training/UNIFIED_DATA.md) · [Checkpoint manifest](../models/phase2/SHA256SUMS.v15)

## What was trained

The existing v14 joint network was fine-tuned on the laptop GPU for 20 epochs after a feasibility run. The 4,800 training sheets combine 2,400 v14 procedural drawings and 2,400 new renderings with real residential layout geometry from [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp). The source card identifies CC BY 4.0. The fixture symbols, furniture placement, opening glyphs and scanner defects were generated. The added data provides real geometry with simulated scan appearance. We still need independently labelled, rights-cleared real appliance and bath symbols.

The adaptations include uneven lighting and vignette, JPEG compression, broken strokes, halftone, text and dimension interference, oblique ink marks and 1–6 pixel strokes. The new split contains 98,069 training instances, 12,116 validation instances on 300 sheets and 12,466 test instances on 300 sheets.

Validation loss on 300 sheets from each source selected epoch 20. Cutoffs used 600 original and 300 new validation sheets with at least 40 observations and a 90% lower Wilson precision bound. Separately, 15 resize treatments were compared on 12 real **validation** scans. The chosen 448 px input blends area resizing with 35% lightening by dilation when reducing images. Fixture AP50 on this validation set was 9.16% against 6.11% at 512 px with the same v15 weights. The detector runs once per semantic sheet.

The split audit checked 97 reference files, 6,120 original sheets and the source and rendered views of 3,000 new layouts. It checked drawing groups, decoded pixels and near duplicates using perceptual hashes including transformed views. The generator rejected 55 source or rendered candidates. No collisions survived the checks. The 12 real audit scans and Public30 supplied no gradients or cutoff calibration. The band training pool supplied the new layouts, so the independent layout scores below apply only to this detector. Upstream pretrained model exposure cannot be certified. Public30 and the review fixtures informed engineering decisions and are regression sets.

## 1. Held-out generated sheets

The two heads use the same offline evaluator on each split. AP50 averages supported classes at intersection over union (IoU) 0.50. mAP averages IoU 0.50 to 0.95. Precision and recall use each head's frozen thresholds. Both sets include generated symbols.

| Set | Version | Classes | AP50 | mAP | Precision | Recall |
| --- | --- | --- | --- | --- | --- | --- |
| 720 original sheets | v14 | 29 | 97.03% | 80.09% | 97.27% | 96.20% |
| 720 original sheets | v15 | 29 | 94.84% | 74.40% | 94.88% | 92.30% |
| 300 new scan renderings | v14 | 19 | 28.71% | 17.74% | 56.81% | 17.23% |
| 300 new scan renderings | v15 | 19 | 83.90% | 61.89% | 92.64% | 83.96% |

Original-sheet accuracy declined. Of matched stairs on original sheets, the correct rotation count fell from 1,628/1,636 to 1,532/1,548. The 300 new sheets contain no ground-truth staircases. They cannot establish real stair direction accuracy.

### Generated test detail for v15

P / R means precision / recall. A dash indicates no applicable denominator or no labelled examples.

| Class | Original labels | AP50 | P / R | New labels | AP50 | P / R |
| --- | --- | --- | --- | --- | --- | --- |
| bed | 391 | 97.69% | 91.65% / 98.21% | 662 | 96.19% | 92.25% / 95.32% |
| sofa | 432 | 95.00% | 90.13% / 95.14% | 291 | 96.36% | 96.07% / 92.44% |
| armchair | 410 | 92.57% | 95.44% / 91.95% | 294 | 82.09% | 93.65% / 80.27% |
| chair | 418 | 82.86% | 83.61% / 83.01% | 979 | 90.04% | 92.41% / 85.80% |
| table | 444 | 95.66% | 95.00% / 94.14% | 291 | 83.11% | 90.44% / 84.54% |
| coffee_table | 424 | 89.07% | 92.70% / 86.79% | 294 | 83.38% | 86.38% / 81.97% |
| wardrobe | 406 | 97.39% | 95.57% / 95.57% | 1968 | 89.93% | 92.12% / 88.47% |
| kitchen_counter | 403 | 96.07% | 93.73% / 96.53% | 37 | 64.59% | 65.85% / 72.97% |
| kitchen_island | 405 | 96.72% | 98.00% / 96.79% | 33 | 66.73% | 73.33% / 66.67% |
| stove | 395 | 90.10% | 89.51% / 92.91% | 344 | 91.80% | 96.92% / 91.57% |
| fridge | 387 | 88.07% | 97.07% / 77.00% | 344 | 65.89% | 82.77% / 57.27% |
| sink | 415 | 85.73% | 89.64% / 83.37% | 839 | 87.70% | 94.31% / 80.93% |
| toilet | 403 | 94.45% | 95.24% / 89.33% | 466 | 74.44% | 87.36% / 68.24% |
| bathtub | 405 | 96.97% | 98.25% / 97.28% | 108 | 82.16% | 86.14% / 80.56% |
| shower | 399 | 98.00% | 99.49% / 98.25% | 340 | 94.75% | 96.71% / 95.00% |
| desk | 401 | 96.74% | 94.20% / 97.26% | 652 | 93.76% | 97.28% / 93.25% |
| washer_dryer | 401 | 88.41% | 95.92% / 70.32% | 459 | 67.80% | 92.47% / 37.47% |
| swing | 390 | 97.65% | 84.73% / 98.21% | 2050 | 96.85% | 95.30% / 97.02% |
| double | 415 | 99.01% | 100.00% / 97.83% | — | — | — |
| sliding | 385 | 98.89% | 98.44% / 98.44% | — | — | — |
| pocket | 378 | 94.00% | 99.15% / 92.06% | — | — | — |
| passage | 371 | 95.72% | 95.68% / 89.49% | — | — | — |
| single | 398 | 94.44% | 92.19% / 91.96% | 2015 | 86.51% | 91.04% / 75.68% |
| multi_bay | 416 | 96.79% | 98.04% / 96.39% | — | — | — |
| recessed | 394 | 96.80% | 96.47% / 97.21% | — | — | — |
| straight | 409 | 98.50% | 96.77% / 88.02% | — | — | — |
| L | 410 | 99.00% | 100.00% / 95.61% | — | — | — |
| U | 450 | 98.96% | 99.53% / 94.89% | — | — | — |
| spiral | 399 | 99.00% | 99.73% / 92.48% | — | — | — |

## 2. Held-out real fixture scans

These are the same 12 reserved CubiCasa drawings used in the v14 audit. They contain 147 labelled fixed fixtures across seven supported classes. This audit excludes loose furniture because it has no corresponding labels. Their results have been inspected over multiple revisions. Treat them as a repeated holdout with limited statistical power. The earlier 512 px v15 candidate was evaluated on these scans before the validation resize sweep. A fresh external test would better estimate deployment accuracy.

The raw head uses a 0.14 proposal floor for the AP calculation. Counts use calibrated cutoffs. The full service combines model evidence, mask and mark checks, and overlap filtering. Each match requires the same class and IoU of at least 0.50, with one prediction per truth. Selected means checked by default in Review. The full service has no comparable single confidence ranking.

| Evaluation | Version | AP50 | mAP | True / false / missed | P / R |
| --- | --- | --- | --- | --- | --- |
| Joint head | v14 | 2.12% | 1.06% | 2 / 11 / 145 | 15.38% / 1.36% |
| Joint head | v15 | 6.52% | 4.15% | 16 / 76 / 131 | 17.39% / 10.88% |
| Full proposals | v14 | — | — | 48 / 16 / 99 | 75.00% / 32.65% |
| Full proposals | v15 | — | — | 54 / 19 / 93 | 73.97% / 36.73% |
| Selected | v14 | — | — | 8 / 0 / 139 | 100.00% / 5.44% |
| Selected | v15 | — | — | 9 / 0 / 138 | 100.00% / 6.12% |

| Fixture | Labels | Head AP50 v14 → v15 | Full matches v14 → v15 | v15 false | v15 full P / R | v15 selected correct |
| --- | --- | --- | --- | --- | --- | --- |
| wardrobe | 86 | 0.00% → 4.43% | 29 → 30 | 8 | 78.95% / 34.88% | 7 |
| washer_dryer | 3 | 0.00% → 0.00% | 0 → 0 | 0 | — / 0.00% | 0 |
| sink | 23 | 4.95% → 8.77% | 10 → 10 | 7 | 58.82% / 43.48% | 0 |
| bathtub | 2 | 0.00% → 0.00% | 0 → 0 | 0 | — / 0.00% | 0 |
| toilet | 11 | 0.00% → 25.50% | 7 → 7 | 1 | 87.50% / 63.64% | 2 |
| stove | 11 | 0.00% → 0.00% | 2 → 3 | 1 | 75.00% / 27.27% | 0 |
| fridge | 11 | 9.90% → 6.93% | 0 → 4 | 2 | 66.67% / 36.36% | 0 |
| shower | 0 | — | 0 → 0 | 0 | — / — | 0 |

The raw head alone produced 76 false positives at its cutoffs. Automatic selection needs corroborating evidence. The full pipeline raised recall by 4.08 percentage points while proposal precision decreased by 1.03 points. Nine correct automatic selections with zero observed errors are too few to establish 90% precision across styles. Fridge and stove proposals use room context, appliance dividers, electrical marks or burner rings and stay review-only when based on these cues. Washer and bathtub recall remain at zero.

## 3. Public30 regression results

A strict pass requires at least 95% wall precision and recall plus exact matched, reference and predicted counts for rooms, doors and windows. Dangling endpoint counts, furniture and stair direction are separate. The new full pass was `cc5k_9671`. It went from 9/11 to 11/11 rooms and from 12/13 to 13/13 doors. All previous passes were retained. One local regression remains on `cc5k_2035`, where dangling endpoints increased from three to four despite an exact room and opening score.

| Suite | Version | Strict | Wall R / P | Rooms | Doors | Windows | Dangling |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CubiCasa | v14 | 2/18 | 97.35% / 88.33% | 97 / 111 / 124 | 137 / 152 / 154 | 106 / 120 / 130 | 71 |
| CubiCasa | v15 | 3/18 | 97.55% / 88.45% | 101 / 111 / 128 | 138 / 152 / 155 | 108 / 120 / 128 | 64 |
| ResPlan | v14 | 7/12 | 99.71% / 99.84% | 65 / 68 / 65 | 89 / 92 / 94 | 82 / 83 / 82 | 25 |
| ResPlan | v15 | 7/12 | 99.71% / 99.84% | 65 / 68 / 65 | 89 / 92 / 94 | 82 / 83 / 82 | 25 |
| Public30 | v14 | 9/30 | 98.42% / 93.21% | 162 / 179 / 189 | 226 / 244 / 248 | 188 / 203 / 212 | 96 |
| Public30 | v15 | 10/30 | 98.53% / 93.28% | 166 / 179 / 193 | 227 / 244 / 249 | 190 / 203 / 210 | 89 |

Room and opening columns show **matched / reference / predicted**. CubiCasa missed doors fell from 15 to 14, missed windows from 14 to 12 and false windows from 24 to 20. False doors stayed at 17. Repaired corners require local mask support. Short bridges need continuous ink. Wider passages require opposing returns, room support and an open span. The editor and GLB export preserve the passage without a swinging door leaf. Glazing checks suppress empty slivers and require independent posts to split bays. Room containment now checks edge midpoints around recesses.

All 12 ResPlan drawings still used plan_bands with identical scores. A separate 741-layout band holdout accepted 728, with 504 strict passes among those accepted. The audit reuses cached editor exports when raw outputs agree. It matched v14. Across Public30, furniture proposals rose from 160 to 174, default selections from 11 to 13, stair proposals remained at zero and scale coverage stayed at 3/30. Counts alone do not measure furniture accuracy.

### Per-plan geometry for v15

| Drawing | Wall R / P | Rooms | Doors | Windows | Dangling v14 → v15 | Strict |
| --- | --- | --- | --- | --- | --- | --- |
| cc5k_1622.scan | 99.13% / 75.82% | 0 / 0 / 3 | 5 / 5 / 5 | 2 / 3 / 4 | 5 → 5 | no |
| cc5k_13181.scan | 98.54% / 81.50% | 1 / 1 / 3 | 2 / 4 / 4 | 0 / 0 / 0 | 2 → 2 | no |
| cc5k_1601.scan | 97.58% / 87.98% | 1 / 3 / 4 | 6 / 6 / 10 | 3 / 5 / 5 | 8 → 6 | no |
| cc5k_2035.scan | 99.39% / 99.80% | 4 / 4 / 4 | 5 / 5 / 5 | 4 / 4 / 4 | 3 → 4 | yes |
| cc5k_3868.scan | 98.82% / 96.94% | 5 / 5 / 5 | 6 / 6 / 6 | 6 / 6 / 6 | 2 → 1 | yes |
| cc5k_1767.scan | 100.00% / 68.64% | 1 / 1 / 2 | 2 / 2 / 3 | 2 / 2 / 2 | 3 → 3 | no |
| cc5k_3638.scan | 100.00% / 97.84% | 7 / 7 / 7 | 8 / 8 / 8 | 3 / 4 / 3 | 1 → 1 | no |
| cc5k_6483.scan | 97.87% / 87.28% | 5 / 5 / 7 | 6 / 6 / 6 | 3 / 3 / 5 | 5 → 5 | no |
| cc5k_3801.scan | 98.04% / 77.88% | 3 / 4 / 5 | 5 / 6 / 6 | 4 / 4 / 4 | 7 → 7 | no |
| cc5k_6259.scan | 95.70% / 74.77% | 3 / 3 / 3 | 5 / 6 / 5 | 3 / 3 / 3 | 8 → 8 | no |
| cc5k_9334.scan | 100.00% / 93.24% | 7 / 7 / 8 | 10 / 10 / 10 | 4 / 4 / 4 | 2 → 1 | no |
| cc5k_7980.scan | 93.10% / 95.54% | 5 / 7 / 7 | 7 / 10 / 9 | 3 / 3 / 6 | 2 → 0 | no |
| cc5k_7037.scan | 99.27% / 100.00% | 9 / 9 / 9 | 11 / 12 / 11 | 10 / 10 / 10 | 5 → 5 | no |
| cc5k_1319.scan | 94.77% / 67.11% | 9 / 9 / 13 | 10 / 11 / 15 | 6 / 9 / 10 | 8 → 8 | no |
| cc5k_9671.scan | 100.00% / 100.00% | 11 / 11 / 11 | 13 / 13 / 13 | 6 / 6 / 6 | 3 → 2 | yes |
| cc5k_287.scan | 97.25% / 97.44% | 11 / 13 / 14 | 15 / 18 / 16 | 20 / 23 / 20 | 0 → 0 | no |
| cc5k_5100.scan | 99.63% / 96.33% | 13 / 15 / 17 | 15 / 17 / 16 | 19 / 21 / 24 | 1 → 1 | no |
| cc5k_7606.scan | 87.46% / 94.38% | 6 / 7 / 6 | 7 / 7 / 7 | 10 / 10 / 12 | 6 → 5 | no |
| resplan_13934 | 100.00% / 99.42% | 6 / 6 / 6 | 8 / 8 / 9 | 5 / 5 / 5 | 1 → 1 | no |
| resplan_12531 | 98.96% / 99.46% | 3 / 4 / 3 | 4 / 5 / 5 | 5 / 5 / 5 | 4 → 4 | no |
| resplan_9926 | 100.00% / 100.00% | 4 / 4 / 4 | 9 / 9 / 9 | 2 / 2 / 2 | 0 → 0 | yes |
| resplan_3382 | 100.00% / 100.00% | 5 / 5 / 5 | 6 / 6 / 6 | 6 / 6 / 6 | 0 → 0 | yes |
| resplan_15971 | 99.56% / 99.51% | 6 / 6 / 6 | 7 / 7 / 7 | 8 / 8 / 8 | 0 → 0 | yes |
| resplan_14203 | 100.00% / 100.00% | 5 / 5 / 5 | 8 / 8 / 8 | 4 / 4 / 4 | 0 → 0 | yes |
| resplan_9033 | 100.00% / 100.00% | 5 / 5 / 5 | 5 / 5 / 5 | 9 / 9 / 9 | 2 → 2 | yes |
| resplan_14592 | 100.00% / 100.00% | 4 / 4 / 4 | 7 / 7 / 7 | 5 / 5 / 5 | 0 → 0 | yes |
| resplan_16737 | 100.00% / 99.67% | 10 / 10 / 10 | 12 / 12 / 13 | 14 / 15 / 14 | 4 → 4 | no |
| resplan_7660 | 99.19% / 100.00% | 6 / 7 / 6 | 8 / 9 / 9 | 10 / 10 / 10 | 5 → 5 | no |
| resplan_780 | 100.00% / 100.00% | 7 / 7 / 7 | 9 / 9 / 9 | 10 / 10 / 10 | 4 → 4 | yes |
| resplan_11914 | 98.84% / 100.00% | 4 / 5 / 4 | 6 / 7 / 7 | 4 / 4 / 4 | 5 → 5 | no |

## 4. Review and stress cases

Ant211 retained 25/37 class-matched boxes at IoU ≥ 0.50 from 27 proposals. All nine selected boxes matched again. The proposals matched one bed, two sofas and five chairs. Compact and color plans can still return no furniture. A room name by itself is insufficient evidence to place a bed or a sofa.

The shaded family example and its enlargement now have an explicit straight, nine-step flight. Both remain unchecked because neither has a legible direction marker. The shaded check suppresses repeating nosings, looks for connected arrow flanks and a tail at multiple scales, and treats a break line as evidence of a flight only. Style plan 5 verified a straight flight by its arrow and went from 12 to 11 dangling ends. Style plan 6 verified a U-shaped flight by its dashed return.

The colored control retained Bedroom, Bedroom, Hall and the vertical 42 ft (12.8016 m) reference on the original, 1500, 3500 and 4000 px inputs and the 4000 × 4000 grayscale sheet. The table shows proposed / selected counts from the HTTP response. The times come from the final Windows one-core run.

| Plan | Walls | Dangling | Furniture | Stairs | Labels | Scales | HTTP seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ant211 | 27 | 1 | 27 / 9 | 0 / 0 | 6 | 0 | 2.731 |
| color | 29 | 4 | 2 / 0 | 1 / 1 | 3 | 1 | 2.519 |
| shaded | 93 | 5 | 1 / 0 | 1 / 0 | 0 | 0 | 1.954 |
| complex-compact | 26 | 2 | 0 / 0 | 0 / 0 | 4 | 0 | 2.408 |
| complex-garage | 46 | 6 | 10 / 8 | 0 / 0 | 0 | 0 | 1.598 |
| complex-stairs | 41 | 7 | 10 / 8 | 1 / 1 | 4 | 0 | 2.075 |
| complex-color | 29 | 6 | 0 / 0 | 0 / 0 | 5 | 2 | 2.281 |
| symbol-compact | 23 | 3 | 0 / 0 | 0 / 0 | 3 | 0 | 2.030 |
| symbol-stepped | 50 | 4 | 11 / 10 | 0 / 0 | 0 | 0 | 1.726 |
| style-plan1 | 48 | 5 | 14 / 5 | 0 / 0 | 3 | 0 | 1.963 |
| style-plan2 | 24 | 2 | 0 / 0 | 0 / 0 | 4 | 1 | 2.401 |
| style-plan3 | 38 | 1 | 0 / 0 | 0 / 0 | 7 | 0 | 1.957 |
| style-plan4 | 33 | 8 | 10 / 8 | 1 / 1 | 4 | 0 | 2.046 |
| style-plan5 | 66 | 11 | 4 / 2 | 1 / 1 | 4 | 0 | 2.357 |
| style-plan6 | 43 | 8 | 8 / 3 | 1 / 1 | 0 | 0 | 2.348 |
| style-plan7 | 49 | 5 | 15 / 2 | 0 / 0 | 0 | 0 | 2.034 |
| stress1500 | 30 | 4 | 2 / 0 | 1 / 1 | 3 | 1 | 2.742 |
| stress3500 | 30 | 4 | 2 / 0 | 1 / 1 | 3 | 1 | 3.035 |
| stress4000 | 30 | 4 | 2 / 0 | 1 / 1 | 3 | 1 | 3.530 |
| family_upscaled | 93 | 7 | 2 / 0 | 1 / 0 | 0 | 0 | 3.679 |
| square16mp | 30 | 2 | 2 / 0 | 1 / 1 | 3 | 1 | 3.770 |

## 5. CPU latency and memory

**The four-second and 2 GiB Docker gates are unverified.** Docker and WSL are unavailable on this Windows host. No live Azure test or production deployment was performed. A pinned CPU core and one inference thread do not impose Linux resource quotas. Windows peak working set excludes container overhead. Treat the figures below as host diagnostics.

The paired benchmark loaded the v14 revision `0b14d1f` and the candidate on the same host in separate warmed workers with FP32 ONNX and reversed input order. Times in seconds exclude HTTP. Each row is one reading per version. The last two columns show CPU time for the v15 structural network and the joint detector. Opaque grayscale sheets stay single-channel through resizing. RGB expansion now happens at network input size. The optimized path preserved the 16 MP response after excluding timing and the random run ID.

| Plan | v14 CPU | v15 CPU | v14 elapsed | v15 elapsed | Structure ms | Joint ms |
| --- | --- | --- | --- | --- | --- | --- |
| 1500 | 2.078 | 2.250 | 2.496 | 2.348 | 984 | 31 |
| 3500 | 2.594 | 2.578 | 2.897 | 2.795 | 953 | 31 |
| 4000 | 2.781 | 2.859 | 3.200 | 3.067 | 984 | 47 |
| complex-color | 1.953 | 1.953 | 2.124 | 2.131 | 1125 | 47 |
| symbol-stepped | 1.453 | 1.406 | 1.545 | 1.563 | 578 | 16 |
| symbol-compact | 1.719 | 1.859 | 2.040 | 1.916 | 875 | 31 |
| style-plan1 | 1.844 | 1.812 | 1.959 | 1.902 | 969 | 47 |
| style-plan2 | 2.078 | 1.953 | 2.302 | 2.092 | 922 | 31 |
| 287 | 3.812 | 3.766 | 4.059 | 4.168 | 1734 | 16 |
| 6483 | 3.484 | 3.656 | 3.795 | 4.357 | 1047 | 31 |
| 7037 | 4.000 | 4.234 | 4.299 | 5.366 | 2156 | 47 |
| 7980 | 1.141 | 1.203 | 1.241 | 1.502 | 578 | 16 |
| square16mp | 3.469 | 3.391 | 3.894 | 4.332 | 1781 | 62 |

Total process CPU time changed from 32.406 to 32.920 s and elapsed time from 35.851 to 37.539 s. Under four CPU seconds, v14 scored 12/13 and v15 scored 12/13. The v15 elapsed time was below four seconds on 9/13. On cc5k_7037 the structure stage used 2,156 ms across three passes, OCR used 891 ms and the joint head used 47 ms. Structural inference and OCR remain the main speed risks.

### Repeatability

All four pinned HTTP runs agreed on all recorded non-timing comparison fields across 51 plans and all 30 per-plan geometry scores. A separate fresh-server HTTP probe used the same 11 timed inputs as the Docker check after its untimed clean drawing control. Times varied considerably on this laptop. Runs 1 and 2 preceded a bounds check on cropped edges. Run 3 has that check. Only the final replay uses the optimized grayscale path. An additional preliminary probe on the optimized path passed all 11 timing targets with 3.843 s for 16 MP. Peak MiB is the largest reported worker working set during the 51-plan replay or the HTTP probe, respectively.

| Windows | Public30 median s | Public30 p95 s | Probe <4 s | 16 MP probe s | Replay MiB | Probe MiB |
| --- | --- | --- | --- | --- | --- | --- |
| Run 1 | 4.079 | 10.445 | 1/11 | 9.866 | 1414.4 | 1197.2 |
| Run 2 | 1.774 | 4.390 | 11/11 | 3.992 | 1413.3 | 1179.6 |
| Run 3 | 1.701 | 4.317 | 10/11 | 4.040 | 1418.6 | 1178.8 |
| Final | 1.645 | 4.425 | 11/11 | 3.858 | 1434.9 | 1210.0 |

| Probe case | Run 1 s | Run 2 s | Run 3 s | Final s |
| --- | --- | --- | --- | --- |
| complex-color | 5.997 | 2.427 | 2.531 | 2.483 |
| symbol-stepped | 3.948 | 1.544 | 1.545 | 1.570 |
| symbol-compact | 4.846 | 1.947 | 1.963 | 2.083 |
| style-plan1 | 4.873 | 1.927 | 1.910 | 2.198 |
| style-plan2 | 5.367 | 2.115 | 2.165 | 2.300 |
| 424 × 512 | 6.266 | 2.440 | 2.608 | 2.853 |
| 1243 × 1500 | 5.895 | 2.321 | 2.546 | 2.573 |
| 2901 × 3500 | 7.359 | 2.917 | 2.835 | 2.909 |
| 3316 × 4000 | 7.717 | 3.055 | 3.048 | 3.073 |
| 4000 × 4000 | 9.866 | 3.992 | 4.040 | 3.858 |
| 424 × 512 | 6.197 | 2.537 | 2.554 | 2.433 |

The CI check requires a one-CPU quota, a 2 GiB memory limit, measured memory.peak below that limit, zero OOM events, one joint forward per timed semantic request and all timed requests under four seconds. It must run on a Docker host before release. See [reproduction commands](../RELEASE.md) and [the check](container_peak.py).

## 6. Verification and release status

| Check | Outcome |
| --- | --- |
| Python unittest discovery | 83/83 including the unified head, scan degradation, cropped-edge handling and stair checks |
| Standalone wall graph | 12/12 |
| GET /health and POST /convert | Passed on CPU and local CUDA smoke test, response schema 1.1 |
| Reference geometry | 1,007/1,007 wall samples within 4 px, 11/11 connected junctions, 5/5 marked doors and 10/10 windows |
| Vitest | 125/125 in 13 files |
| oxlint src/ | Zero errors, 205 warnings |
| Vite production build | Passed with a large bundle warning |
| GLB validation | 61 exports reopened and checked including 10 calibrated variants |
| Integrity and split verification | 14 model files and the OCR data verified. Parent checkpoint unchanged. |
| Docker 1 CPU / 2 GiB | Pending Linux cgroup verification. Host tests show variable latency. |
| Commercial release | Blocked. The required check exited 1 with 13 unresolved entries. |

Installed detector SHA-256 `89c25d024525a5b908b8fb59bcab1a6048a3f86808ff068543bd9ccb8b710ee4`.

The full service still uses inherited components with unresolved CubiCasa and FloorPlanCAD rights. The new layout derivatives also need attribution review. Keep this candidate in local evaluation until the rights and container checks clear. The most important missing evidence is a fresh, independently annotated real-scan corpus with enough washers, bathtubs and loose furniture to measure precision by style. Do not promote review-only guesses based on the generated scores.

### Local artifacts

The following files live in the local training cache and are excluded from the Docker image and source control.

- [Generated tests](../training/external_cache/v15/test.json) · [Resize validation](../training/external_cache/v15/resize-validation.json) · [Integrity and split audit](../training/external_cache/v15/verification.json)
- [Raw real-scan head](../training/external_cache/v15/joint-transfer.json) · [Full real-scan pipeline](../training/external_cache/v15/scan-pipeline-audit.json) · [Band results](../training/external_cache/v15/holdout.json)
- [51-plan results](../training/external_cache/phase2/plan-symbols-15/comparison.json) · [Paired CPU stages](../training/external_cache/phase2/plan-symbols-15/paired_cpu.json) · [HTTP probe](../training/external_cache/v15/host_probe.json)
- [Ant211 GLB](../training/external_cache/phase2/plan-symbols-15/extra/ant211.glb) · [GLB validation](../training/external_cache/phase2/plan-symbols-15/glb-validation.json)
