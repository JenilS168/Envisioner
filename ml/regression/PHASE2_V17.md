# Phase 2 · plan-symbols-17 evaluation

**Release blocked. Keep plan-symbols-16 as the default.** The new candidate passed the Windows runtime budget but recovers far fewer fixtures and rooms on real drawings. No application deployment, registry push, or change to the live model was made. The isolated candidate can be evaluated with `ml/server17.py` or the `candidate17` Docker target.

## Release decision

The comparison uses the frozen local v16 responses and a new v17 loopback HTTP replay through the editor adapter. The same 30 drawings, scoring functions, matching tolerances and strict pass definition were retained. A strict pass requires both wall scores to reach 95% and exact reference matches without extras for rooms, doors and windows.

| Measurement | v16 | v17 candidate | Requirement |
|---|---:|---:|---|
| Public30 strict | 10/30 | 7/30 | At least 22 |
| CubiCasa strict | 3/18 | 0/18 | Improve |
| CubiCasa dangling ends | 56 | 144 | Below 20 |
| CubiCasa wall recall / precision | 97.72% / 89.66% | 89.65% / 68.54% | Preserve or improve |
| CubiCasa rooms matched / labeled, predictions | 101/111, 128 | 60/111, 121 | Preserve or improve |
| CubiCasa doors matched / labeled, predictions | 138/152, 151 | 63/152, 125 | Preserve or improve |
| CubiCasa windows matched / labeled, predictions | 109/120, 128 | 68/120, 207 | Preserve or improve |
| ResPlan strict | 7/12 | 7/12 | At least 7 |
| ResPlan wall recall / precision | 99.7083% / 99.8436% | 99.7083% / 99.8436% | Both at least 99.7% |
| ResPlan rooms | 65/68 | 65/68 | Preserve |
| Reserved real fixture recall | 48.30% | 3.40% | At least 72% |
| Reserved real fixture precision | 74.74% | 10.42% | At least 85% |
| Ant211 class-aware SVG matches at IoU 0.5 | 25/37 from 29 | 4/37 from 9 | At least 25 matches |
| Public30 plans with scale proposals | 4/30 | 1/30 | At least 18 |
| Public30 raw stairs | 0 | 1 | Zero false proposals |
| Public30 raw furniture / imported | 201 / 13 | 208 / 0 | Review all v17 proposals |
| Plan A labels and vertical 42 ft reference | 5/5 | 5/5 | All five sizes |

All 12 clean ResPlan drawings used the specialized band model and retained the exact v16 score records. Across the 51 cases all 1,037 v17 openings had a valid wall index, segment coordinates, projected point and position along the wall. This checks internal consistency. The labeled match counts above measure correctness. The number of sheets with legible dimensions has no independent annotation in Public30. The scale row counts sheets with suggestions and does not establish accuracy.

## What was built

- A new 315,693-parameter multi-task convolutional encoder and decoder trained from random initialization. One ONNX graph produces wall centerlines, doubled-angle vectors, thickness, L/T/X/end heatmaps, room and exterior masks, aperture support, and oriented instances across 30 classes. Stair outputs include arrow endpoints, a down-direction probability and a break-line probability.
- A 1024-pixel overview plus up to six sequential 640-pixel native tiles selected by local detail. Tiles share a 512-pixel center with a context margin. Overlapping fields are weighted at the seams. Rotated overlap suppression merges duplicate proposals. The budget can leave parts of a large sheet with overview resolution only.
- The graph solver fits oriented ridges, scores junction pairs, aligns shared vertices, removes overlapping intervals, and prunes weak free branches. The second training run initially produced 250 CubiCasa dangling ends. Graph cleanup reduced this to 144. V17 still mistakes drafting frames and dimension lines for walls and misses real boundaries.
- The existing clean-line specialist was exported separately to ONNX. The candidate image excludes Torch, the 512-pixel hourglass, SheetNet, all legacy symbol voters and their manifests. The build checks the two ONNX files, configuration, attribution and OCR assets. The default Docker stage retains v16 and its own frozen assets.
- Shared HTTP handling preserves schema 1.1 and the 16,000,000-pixel limit. The adapter accepts optional verified host geometry and local oriented box dimensions. Old responses retain their fallback. No change to the serialized project schema was necessary.
- The OCR path batches text strips, can rectify long oblique wall regions, and checks ruled spans, module callouts and door-width consistency. A fast reader for compact or enlarged prints requires confirmed marginal ticks and at least two legible room labels. Otherwise it uses the existing label reader. The five-size control retained both Bedroom labels, Hall and a 12.8016 m vertical reference. Several high-resolution controls exceeded the OCR budget.

## Training evidence and separation

The training inputs are real residential **layout geometry** from ResPlan-FP rendered with original parametric symbols. There were 1,248 distinct training groups with 54,292 instances and a second rendering of each training group with another 53,460 instances. The 24 style combinations vary four symbol cores, three frames and two pen treatments. These are generated variants, not 24 independently sourced CAD libraries. The six rendering modes use monochrome, scanned, shaded, colored-fill luminance, inverted and hatched appearances. Model inputs are grayscale. No independently licensed collection of photographed or scanned fixture annotations was available for this run.

Existing reserved layout IDs were excluded. The audit reconstructed 97 evaluation references, checked group identity, decoded pixels, perceptual hashes within five bits, annotation hashes, split sizes and source digests. The second set uses the training groups only. No reserved scan pixels or labels were used for optimization. The generated holdout measures only the new fields head. The clean-line specialist has a separate training history. Previous evaluation results were viewed during development, so these are regression results rather than a fresh prospective study.

The initial training ran for 16 epochs. After a finite-loss dry run at all three sizes, adaptation ran for 10 epochs with clean replay. Validation loss selected epoch 9 of adaptation. Confidence cuts came from 96 separate validation groups. The 96 generated test groups contain 4,225 labeled instances. The original candidate had generated AP50 of 86.26%. The adapted candidate had validation AP50 of 82.21%, generated test AP50 of 84.11%, and generated wall-mask precision / recall of 96.54% / 96.63%. Those are oriented detections on generated pages. They do not measure real scan accuracy. Maximum absolute ONNX export differences were 0.0000344 for fields and below 0.000012 for bands.

### Reserved real scans

The existing 12-layout audit measures fixed fixtures only. Each table entry is true positives / false positives / misses. All proposed v17 furniture requires review.

| Class | v16 | v17 |
|---|---:|---:|
| Wardrobe | 45 / 12 / 41 | 0 / 4 / 86 |
| Washer / dryer | 1 / 1 / 2 | 0 / 9 / 3 |
| Sink | 10 / 7 / 13 | 3 / 13 / 20 |
| Bathtub | 0 / 0 / 2 | 0 / 2 / 2 |
| Toilet | 7 / 1 / 4 | 0 / 7 / 11 |
| Stove | 3 / 1 / 8 | 2 / 0 / 9 |
| Fridge | 5 / 2 / 6 | 0 / 8 / 11 |
| Shower | No labels | No labels |
| Total | 71 / 24 / 76 | 5 / 43 / 142 |

**Where the misses happen.** The same inference run was scored immediately after rotated duplicate suppression, before the class thresholds and room checks. At IoU 0.5, 78 of 147 labeled fixtures overlapped some decoded furniture box. Only 18 had a box of the correct class. Thus 69 lacked a usable box and another 60 had only wrong-class overlaps. This diagnostic permits reuse of a box and is an optimistic bound. Even 78 falls short of the 106 matches needed for 72% recall.

The standard one-to-one matching at that stage found 18 true positives and 453 false positives among 471 fixed-fixture candidates. The review filters removed 410 false positives and 13 true positives. Lowering the review thresholds alone cannot reach the target. Wardrobes account for 86 of the final 142 misses. The highest-value next input is a rights-cleared set of real scans with original raster images and aligned wall, opening, fixture and stair annotations, including built-in cabinetry. Keep the reserved drawings out of that training set.

## Editor and stress controls

The figures below are v16 → v17. Furniture and stairs are raw proposals. These counts have no accuracy labels except for the separate Ant211 test. Added proposals on compact drawings must be reviewed.

| Plan | Dangling ends | Furniture | Stairs | Scale suggestions |
|---|---:|---:|---:|---:|
| Ant211 | 1 → 11 | 29 → 9 | 0 → 0 | 0 → 0 |
| Plan A original | 4 → 8 | 2 → 10 | 1 → 0 | 1 → 1 |
| Shaded family | 5 → 12 | 1 → 3 | 1 → 0 | 0 → 0 |
| Complex compact | 2 → 5 | 0 → 2 | 0 → 0 | 0 → 0 |
| Complex garage | 6 → 6 | 10 → 5 | 0 → 0 | 0 → 0 |
| Complex stairs | 7 → 11 | 10 → 3 | 1 → 0 | 0 → 0 |
| Complex color | 6 → 12 | 0 → 14 | 0 → 0 | 2 → 1 |
| Symbol compact | 3 → 5 | 0 → 1 | 0 → 0 | 0 → 0 |
| Symbol stepped | 4 → 7 | 11 → 12 | 0 → 0 | 0 → 0 |
| Style 1 | 5 → 9 | 14 → 10 | 0 → 0 | 0 → 0 |
| Style 2 | 2 → 7 | 0 → 1 | 0 → 0 | 0 → 0 |
| Style 3 | 1 → 5 | 0 → 3 | 0 → 0 | 0 → 0 |
| Style 4 | 6 → 9 | 10 → 2 | 1 → 0 | 0 → 0 |
| Style 5 | 5 → 13 | 3 → 11 | 1 → 0 | 0 → 0 |
| Style 6 | 8 → 16 | 8 → 6 | 1 → 0 | 0 → 0 |
| Style 7 | 5 → 9 | 16 → 12 | 0 → 0 | 0 → 0 |
| Plan A 1500 | 4 → 9 | 2 → 21 | 1 → 0 | 1 → 1 |
| Plan A 3500 | 4 → 5 | 2 → 10 | 1 → 0 | 1 → 1 |
| Plan A 4000 | 4 → 5 | 2 → 11 | 1 → 0 | 1 → 1 |
| Family upscaled | 7 → 9 | 2 → 4 | 1 → 0 | 0 → 0 |
| Square 16 MP grayscale | 2 → 7 | 2 → 8 | 1 → 0 | 1 → 1 |

The marked control recovered 1,006/1,007 wall samples within four pixels, 11/11 junctions, 5/5 doors and 6/10 windows. V16 matched all of them. Both matched the two passage-bedroom doors. The independent calibrated checks failed for a missing verified U-shaped stair on style 6 and the shaded family exterior near pixel (15, 244). Neither shaded control nor style 5 or 6 yielded a verified flight.

All 61 GLBs reopened in Three.js with finite geometry and valid indices. The set comprises 30 public, 21 extra and 10 calibrated exports. The tenth calibrated drawing is complex-color using an approximate 320 px reference for 22 ft 6 in. The reviewed U-stair variant could not be exported because detection failed. Its missing round trip remains a release failure.

## Runtime and verification

| Test | v16 | v17 |
|---|---:|---:|
| Public30 HTTP median / p95 | 1.224 / 3.005 s | 1.293 / 2.712 s |
| All 51 HTTP median / p95 | 1.445 / 2.775 s | 1.305 / 2.875 s |
| Semantic OCR median / p95 / worst | 478 / 1,013 / 1,716 ms | 311 / 888 / 1,365 ms |
| 4000 px RGB HTTP / OCR | 2.174 s / 698 ms | 2.897 s / 475 ms |
| 16 MP grayscale HTTP / OCR | 2.725 s / 656 ms | 2.322 s / 211 ms |

V16 timings come from archived runs. CPU and machine load can differ. These local comparisons do not establish Azure performance. The separate Windows test restricted the worker to one logical CPU with a 2 GiB job commit limit. Eight calls completed, including the 16 MP case twice. Median was 2.307 s and p95 was 2.591 s. Peak committed memory was 185,225,216 bytes (176.64 MiB) and peak working set was 183,508,992 bytes. The HTTP smoke driver also completed its clean control and 11 timed cases on a local Windows server. An isolated Windows process loaded the exact local files selected by the Docker candidate stage, verified their hashes, and recognized the control labels and scale without importing Torch.

**Docker evidence is missing.** No Docker engine or installed WSL distribution was available. CI has a separate nonpublishing job for the candidate. Its cgroup limit, peak usage, OOM counters, image build and actual Linux timings remain unverified. The comparison rejects missing Docker evidence.

- 99 Python unit tests passed. All 12 standalone graph tests passed.
- Vitest passed all 128 tests in 13 files. Oxlint had 0 errors and 205 warnings. Vite built successfully with a chunk-size warning.
- HTTP smoke tests passed. Geometry scoring executed. The two calibrated failures above caused the full replay to exit nonzero. The graduation command also exits nonzero.

## Model provenance

The candidate package manifest digest is `8932deee6ba720d75c47bfd64dbf7d825097ca75c16a40d5899a64bb3a65bdb7`. The [candidate notice](../models/v17/NOTICE.md) records the data sources and transformations. The candidate-only audit reports zero unapproved files under its allowlist. It verifies both ONNX digests, the calibration configuration, original training metadata, the source of the clean specialist, attribution and OCR data. The legacy audit still blocks 14 checkpoints. No legacy weights or checksums were rewritten.

The [ResPlan-FP data card](https://huggingface.co/datasets/Tristan12138/resplan-fp) and the [ResPlan authors' data license](https://github.com/m-agour/ResPlan/blob/main/LICENSE) identify CC BY 4.0 for the derived geometry used here. [Earlier embedded dataset metadata](https://github.com/m-agour/ResPlan/blob/main/croissant.json) lists CC BY-NC-SA. The allowlist uses the explicit data grant and attribution. Resolve that discrepancy against the exact upstream revision before commercial distribution. The automated inventory does not constitute independent legal clearance.

## Reproduction

From the project root with the ML environment activated and the private regression cache populated, run the following commands individually. The replay continues through export validation even when calibrated checks fail. The comparison and HTML review can then be generated.

```powershell
python -B ml/training/verify_unified.py --release plan-symbols-17 --check-data --require-commercial
python -B -m unittest discover -s ml -p "test_*.py"
python -B ml/test_wallgraph.py
python -B ml/regression/replay_v17.py
python -B ml/regression/audit_scan_symbols.py --v17
python -B ml/regression/windows_budget.py --v17
python -B ml/regression/graduation17.py
python -B ml/regression/phase2_review.py --v17
npx vitest run
npx oxlint src/
npx vite build
```

The comparison JSON, review HTML, editor projects and GLBs live under `ml/training/external_cache/phase2/plan-symbols-17/`. Training and audit files live under `ml/training/external_cache/v17/`. Training sources are `pages17.py`, `train17.py`, `export_bands17.py` and `audit17.py`. The initial page build and training precede the second rendering and training pass with `--adapt`. The final ONNX export uses `train17.py --adapt --export`. Rebuilding and installing a new candidate requires a fresh provenance review and new measurements.

For a Linux Docker host, the candidate target is separate from the default release image.

```sh
docker build --target candidate17 -t envisioner-check-v17 ./ml
docker run -d --memory=2g --memory-swap=2g --cpus=1 -e ENVISIONER_PROFILE_CPU=1 --name check-v17 -p 127.0.0.1:17861:7860 envisioner-check-v17
python ml/regression/container_peak.py http://127.0.0.1:17861 check-v17 --v17
```
