# Envisioner AI Convert · plan-symbols-13

16 December 2026 · Windows CPU candidate · baseline d8025c7

**Ready for supervised local review. Production approval remains open.** Both versions ran with the same frozen model files. No training, model replacement or deployment took place. The API keeps schema 1.1, the 16,000,000-pixel cap and the same health endpoint. All four SHA-256 manifests verified all 12 entries.

[Open the 51-plan comparison](../training/external_cache/phase2/plan-symbols-13/review.html) · [Per-plan data](../training/external_cache/phase2/plan-symbols-13/comparison.json) · [Ant211 model](../training/external_cache/phase2/plan-symbols-13/extra/ant211.glb) · [Launch and reproduce](../RELEASE.md)

## Development benchmarks

The public30 and review examples guided engineering decisions. These numbers measure regression performance. A clean pass requires at least 95% wall precision and recall, with every reference room, door and window matched and no extra predictions. This rule does not require zero loose endpoints. Opening counts below use the exported editor geometry. A window differing in position or orientation from its annotation can count as both a miss and a false prediction.

| Metric | Frozen v12 | v13 |
|---|---:|---:|
| CubiCasa clean passes | 0/18 | 2/18 |
| Wall recall | 96.59% | 97.35% |
| Wall precision | 87.21% | 88.33% |
| Rooms matched | 97/111 | 97/111 |
| Rooms predicted | 126 | 124 |
| Doors matched | 134/152 | 135/152 |
| Door predictions | 153 | 154 |
| Windows matched | 103/120 | 105/120 |
| Window predictions | 148 | 133 |
| Unmatched window predictions | 45 | 28 |
| Window precision | 69.59% | 78.95% |
| CubiCasa loose endpoints | 70 | 71 |
| ResPlan routed to plan_bands | 12/12 | 12/12 |
| ResPlan wall recall / precision | 99.71% / 99.84% | 99.71% / 99.84% |
| ResPlan rooms matched | 65/68 | 65/68 |
| ResPlan clean passes | 7/12 | 7/12 |
| All public30 clean passes | 7/30 | 9/30 |
| Public30 furniture proposed / selected | 78 / 1 | 78 / 6 |
| Public30 stair proposals | 0 | 0 |
| Public30 pages with scale suggestions | 1/30 | 2/30 |

Every ResPlan page retained the same scored geometry. The new passes were cc5k_2035 and cc5k_3868. The converter collapses duplicate tracks inside a solid wall, checks exterior returns against printed lines and the room mask, and separates glazing bays using mullions and adjacent panes. It screens clipped windows and identifies interior sliding panels from room boundaries and printed stops. Additional balcony edges on 2035 left one more free endpoint overall. Blindly connecting their ends would close a real open edge.

| Focus case | Observed result |
|---|---|
| cc5k_2035 | Precision 92.3% → 99.8%, all five doors and four windows matched |
| cc5k_3868 | Precision 90.2% → 96.9%, one spurious room removed |
| cc5k_6483 | Recall 94.4% → 97.9% |
| cc5k_6259 | Recall 91.8% → 95.7%, precision 74.8%, one door still missing |
| cc5k_13181 | Precision 72.5% → 81.5%, doors still 2/4 |
| cc5k_1767 | Precision still 68.6%, unmatched windows 2 → 0 |
| cc5k_1319 | Precision still 67.1%, windows 6/9 and doors 9/11 |
| cc5k_9671 | Window matches 4/6 → 6/6 |
| Ant211 | Window proposals 3 → 5 after separating inverted CAD from pale scan filtering |

### Furniture and stairs

Ant211 uses one-to-one assignment of equal classes at SVG box IoU ≥ 0.50. Matches increased from 22/37 on 24 proposals to **25/37 on 26 proposals**. Both sofas and the bathtub now match. All nine default selections matched, up from one. The remaining 12 labels include pillows, curtains, cabinets, a washer, a bookcase, a rack and plumbing symbols. The SVG includes classes outside the editor catalog. One cabinet still receives a wardrobe proposal.

Sofa grouping requires adjoining sections and living-room context. A tank, bowl and bathroom mask can jointly enable a toilet. A pillow and two flanking bedside blocks support bedroom imports. A verified island takes precedence over overlapping inset appliances. Weak chair detections still require context. Counts on style plans 1, 3 and 7 stayed at 12, 0 and 14. Scan 1319 retained one proposal. Restoring the older low-score chair guesses would include a compass symbol on style plan 3. Compact, colored, purple, style plans 2 and 3, and the bare ResPlan drawings still have zero accepted proposals. Labels alone do not identify a furniture footprint.

The shaded family example and its enlargement now have an island proposal for review. The enlargement also retains an uncertain bed proposal. Both show treads without a reliable ascent cue. They stay unchecked. The enlargement comes from the same 530 × 331 raster. No independent high-resolution original was available. Style plans 5 and 6 retained verified ascent. Added checks cover low-contrast leaders and partial circular tread patterns. A curved symbol without a verified direction requires review.

### OCR and scale

The original colored control, RGB versions at 1500, 3500 and 4000 pixels, and a padded grayscale 4000 × 4000 page recovered both Bedroom labels, Hall and the vertical 42′-0″ dimension (12.8016 m). The square page also exercised the high-detail structural path. Its previous extra Kitchen label was lost after normalization. The colored and style-plan2 dimensions remained available. The rotated Balcony label was restored on style plan 3.

The added public30 candidate is a 1.4 m nominal opening on cc5k_1767. The reader requires two different callout widths on the same row, a printed M and mutually consistent pixel widths. The module convention follows [Swedoor's sizing guide](https://www.swedoor.fi/ohjeet/mitoitus/ulko-ovien-mitat). Treat this as a calibration suggestion. Independent scale ground truth was unavailable. Bare ResPlan pages contain no printed dimensions.

## Separate holdout checks

- [ResPlan audit](../training/external_cache/v13/holdout.json) checked split IDs and digests. The band path accepted 728 of 741 layouts. The 727 shared frozen v11 inputs matched exactly. Within the 728 accepted pages, 504 passed, wall recall was 99.79%, precision was 99.84% and 3,873 of 4,022 rooms matched. The 13 fallback pages are outside this band-only score.
- [Fixture audit](../training/external_cache/v13/scan-pipeline-audit.json) used the 12 reserved scan layouts. At IoU ≥ 0.50 there were 22 true matches, 9 false detections and 125 misses among 147 labelled fixed fixtures. Precision was 71.0% and recall was 15.0%. The single auto-selected fixture matched. This sample is too small to establish auto-import reliability. Loose furniture is unlabelled here.
- The audit checked the recorded train, validation and test split identifiers and hashes, including public30 exclusion from the scan study. No new training used the evaluation pages. Historical upstream pretraining overlap cannot be independently ruled out. Review crops and resized copies count as development examples only.

## One-core speed and memory

[Paired CPU timings](../training/external_cache/phase2/plan-symbols-13/paired_compact.json) use a warmed local process per version, one logical CPU and a reversed case order. Each figure is a single observation. The last column is a separate local HTTP run. The public30 and extra HTTP runs were recorded at different times. Comparing their absolute durations across sessions can be misleading.

| Case | v12 direct | v13 direct | v13 HTTP |
|---|---:|---:|---:|
| complex_color | 2.155 s | 1.636 s | 1.737 s |
| symbol_stepped | 1.413 s | 1.180 s | 1.242 s |
| symbol_compact_purple | 1.851 s | 1.492 s | 1.563 s |
| style_plan1 | 2.066 s | 1.495 s | 1.558 s |
| style_plan2 | 1.991 s | 1.646 s | 1.772 s |

The paired mean went from 1.895 s to 1.490 s, a 21.4% reduction. Mean structural model CPU time moved from 837 to 803 ms, template and dense furniture work from 356 to 206 ms, OCR from 409 to 315 ms and wall extraction from 37 to 34 ms. The mixed head averaged about 9 ms in both runs with one full-page call. Timers have coarse resolution on Windows. The earlier local v13 HTTP run took 4.41–5.91 s on these same five cases. **The Azure target remains unverified.**

The 512-pixel structural pass and detail tiles remain in place. A 384-pixel trial lost six rooms on the stepped drawing and six furniture proposals on style plan 1. The adopted changes reduce redundant template scales, avoid redundant OCR passes and decode CPU class planes without a channel transpose. The latest local HTTP replay took 2.453 s for 4000-pixel RGB and 4.099 s for the 16 MP square page.

The largest observed v13 Windows worker working set across the 51-case replay was 1,267,970,048 bytes (1,209.23 MiB). The 21-case follow-up with CPU logging peaked at 1,094,549,504 bytes. Process measurements cannot certify container memory. Docker, WSL and an authorized Azure execution environment were unavailable. CI now logs per-stage CPU usage and checks the 1-CPU quota, 2 GiB limit, peak, OOM events and grayscale dimension. No Docker or live Azure pass is claimed.

## Verification and release decision

- All 65 Python tests, 12 wall graph checks, the HTTP smoke test, 97 Vitest tests and the four model hash manifests passed. Oxlint returned 181 warnings and zero errors. Vite built with a chunk-size warning.
- All 30 public cases and 21 review and stress cases completed HTTP conversion and editor export. Nine calibrated projects and the reviewed U-stair variant also exported. [Independent GLB reload](../training/external_cache/phase2/plan-symbols-13/glb-validation.json) checked finite coordinates, bounds, triangle counts and indices on all 61 files. The default comparison uses a 16 m reference span where a real calibration is unavailable. Validate scale before using dimensions.
- The marked control passed 1,007/1,007 wall samples, 11/11 shared junctions, 5/5 doors, 10/10 windows and 2/2 passage doors.
- Keep human review enabled. The main release blockers are scan errors, missed fixtures, ambiguous stairs, production CPU and memory verification, and the existing CAD data rights restriction recorded in the [earlier release report](PHASE2_V11.md).
