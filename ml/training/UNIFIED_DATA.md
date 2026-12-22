# Joint detector data and rights

## v16 fixture adaptation

The [v16 detector](../models/phase2/unified_v16.pt) inherits v15 and adds **noncommercial CubiCasa review data**. Commercial clearance remains blocked even if the other inherited heads are replaced. No source drawings or training tiles are included in the Docker context. Keep the [manifest](../models/phase2/SHA256SUMS.v16) together with the checkpoint.

[Fixture replay](fixture_replay.py) uses the existing mixed-symbol drawing split. It takes 1,242 tiles from 44 training scans with SVG annotations plus 800 generated fixture sheets. The 12 validation scans are only for calibration and development. The separate 12 reserved audit scans have 147 annotated fixed fixtures. They provide no basis for measuring recall of beds or sofas. Public30 and the style controls are development regressions.

The source audit excludes reserved drawing IDs, matching decoded pixels and perceptual hashes within five bits. It checks the SVG digest before crop generation. [Verification](verify_unified.py) repeats source checks, reconstructs tile fingerprints, requires exclusively training groups, checks frozen thresholds and links each metric record to the installed model hash. The noncommercial gate also blocks unknown statuses. See the [v16 report](../regression/PHASE2_V16.md).

## v15 transfer corpus

[ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp) by [He Zhang](https://arxiv.org/abs/2608.25608) derives from [ResPlan by Abouagour and colleagues](https://arxiv.org/abs/2508.14006). The data card identifies [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We used revision `6c1feb7592621280b68fe752e2118b2908e189c3`. The source annotations file has SHA-256 `b80e5d364fb6c39a4f5325d1944bc4f48e13b4e84ea6b6f995aa013a17758e62`.

[scan_pages.py](scan_pages.py) renders walls and opening locations from the v11 band training pool. It adds generated, room-conditioned furniture, fixtures, doors, windows and occluding text. It simulates shadows, uneven illumination, damaged ink, halftones, compression, varied stroke widths and oblique clutter. The new object positions and glyphs are synthetic. These examples contain real house geometry but do not provide real scanned fixture labels. The 300 new held-out sheets measure transfer to new layouts inside this renderer. They are independent for this head only. Earlier band models used this pool.

The [layout manifest](external_cache/v15/layouts/audit.json) covers 2,400 training, 300 validation and 300 test drawings. The index checks each source raster and its rendered sheet against all earlier splits, all 6,120 procedural sheets, Public30, Ant211, the 12 audit scans and review controls. It excludes the band validation and holdout groups. The [verification script](verify_unified.py) recomputes the fingerprints, checks group membership, source and image identities, class counts, thresholds and checkpoint provenance. This is a bounded near-duplicate check. It cannot rule out every edited derivative.

[train_transfer.py](train_transfer.py) initializes from frozen v14 and mixes the 2,400 new training sheets with 2,400 original training sheets. Epoch selection uses 300 validation sheets per source. [evaluate_transfer.py](evaluate_transfer.py) calibrates with all 600 original and 300 new validation sheets. [sweep_transfer.py](../regression/sweep_transfer.py) compares 15 input treatments on the separate 12-scan validation partition. The new weights and cutoffs do not use audit-scan or Public30 supervision. Public30 and review fixtures informed geometry development and are regression sets. Keep their results separate from the 12 real audit scans.

## v14 parent corpus

The [generator](vector_pages.py) authors the training shapes procedurally. It uses numeric geometry, OpenCV drawing primitives, its built-in stroke font for short negative labels, NumPy noise and solid fills. No CAD crop, customer upload, SVG, screenshot, pretrained network output or third-party floor plan is pasted into a training image. The detector starts from random weights. The real examples used to assess conversion quality and refine post-processing are separate.

Each generated drawing is a packed collection of symbol and wall fragments. It is a useful controlled test of the glyphs and their backgrounds. It cannot substitute for independently annotated real houses, unseen architectural conventions, real shaded stair arrows or field validation of automatic imports. The six appearances share the same source of glyphs. The scan, textured and marketing styles are simulations.

## Corpus contract

The v14 parent uses the second, supersampled corpus. An earlier pilot used a separate seed range and scratch path. The pilot did not initialize the final network. Training uses 4,800 drawings, validation 600 and test 720. The counts are balanced equally across six styles within each partition. All final annotations and PNGs are under [multiscale/sheets](external_cache/v14/multiscale/sheets/). The [build audit](external_cache/v14/multiscale/sheets/audit.json) records the reference set, the instance totals and each partition's SHA-256. The generator is tracked in the project. The local training and regression caches are excluded from Git and Docker.

- Each JSONL record stores a stable drawing group, rendering style, decoded RGB SHA-256, perceptual hash and annotations. The image file is the group with a PNG extension.
- Symbol polygons are the four ordered footprint corners in image coordinates. The first edge establishes local +x. Positive angles advance clockwise from +x in quarter turns. Stroke antialiasing, line weight, connected wall continuations and surrounding seats may extend outside that footprint. These are design labels generated from the same primitives as the drawing. A separate geometry check validates the annotations. No human redrawing or independent real-image annotation is claimed.
- Doors and windows include jamb pairs. Swing and double doors also record the hinge, leaf tip and sampled arc for each leaf. Stairs record treads, flight regions, landings where relevant and two arrow points from tail to tip. The network predicts the enclosing extent and quarter turn. It does not regress individual arc or tread coordinates. The editor uses observed tread and arrow geometry.
- Hard negatives include hatching, decking, dimension marks, north markers, label text and cabinet ticks. Their centers do not generate class targets. Background features and adjoining marks may be unlabelled. The held-out AP calculation scores one detection per truth at each IoU threshold with class and page identity fixed.
- The builder reserves all public30 source renders and scans, Ant211, review images, derived stress variants and scan audit rasters before accepting training groups. It also deduplicates within and across generated partitions. An exact decoded RGB digest or the same group is disqualifying. A DCT fingerprint within five bits of a prior page is also disqualifying. This check includes rotations, reflections and inversion. Six disjoint hash bands give a candidate shortlist followed by exact Hamming distance. Perceptual similarity does not prove two arbitrary crops are unrelated. The primary safeguard is that generation never draws from the benchmark sources.

## Reproduction

Run from the project root with the CUDA training environment and reference caches. The builder regenerates resized controls in the local evaluation cache. These commands replace the corresponding scratch run. They do not promote a new checkpoint into the installed model directory. Repeating GPU training can give different weights. The final audit compares against the installed checkpoint, so retain the original audit and results if experimenting with a different run.

```cmd
ml_env2\Scripts\python.exe -B ml\training\build_unified.py
ml_env2\Scripts\python.exe -B ml\training\train_unified.py --feasibility_test
ml_env2\Scripts\python.exe -B ml\training\train_unified.py
ml_env2\Scripts\python.exe -B ml\training\evaluate_unified.py --calibrate
ml_env2\Scripts\python.exe -B ml\training\evaluate_unified.py --test
ml_env2\Scripts\python.exe -B ml\training\verify_unified.py --check-data
```

Only the train split supplies gradients. Validation chooses the lowest loss over 32 epochs and class cutoffs. The confidence score multiplies center probability by the predicted class probability. The cutoff search requires at least 40 detections and a 95% Wilson precision lower bound of at least 90% on generated validation samples. The stair gate also requires orientation confidence of 0.8 and treats wrong rotation as a failure. If no cutoff qualifies, a value above 1 disables the class. Thresholds are frozen before testing. The service applies additional checks for location, competing objects, semantic support and orientation. Legacy and geometry-only selections have separate evidence rules. These generated-sample cutoffs give no guarantee of 90% precision on real plans.

## Rights review

The [AntPlan data card](https://huggingface.co/datasets/OldDelorean/AntPlan) also specifies noncommercial terms. The project used the existing Ant211 reference for development evaluation only. The reference images used for comparisons and the real scan fixtures are excluded from the generated corpus and from the Docker context.

| Files | Evidence and remaining work |
|---|---|
| `unified_v15.pt` | Adapted from the frozen v14 detector using the ResPlan-FP derivatives described above. Retain attribution, modification details and license links. The rights check still requires review. |
| `unified_v14.pt` | Created here from original procedural drawings. No earlier detector weights or third-party plan pixels enter training. The [OpenCV license](https://github.com/opencv/opencv/blob/4.x/LICENSE) covers the drawing library. Retain applicable library notices. |
| `envisioner_review.pkl`, `structure.onnx` | The structural pathway depends on CubiCasa. The [upstream project license](https://github.com/CubiCasa/CubiCasa5k/blob/master/LICENSE) is noncommercial. Confirm the rights for the specific upstream code, data and checkpoint or replace the restricted components. Export to ONNX does not establish clearance. |
| `cad_furniture.pt`, `catalog_cad.pt`, `catalog_plus.pt`, `mixed_symbols.pt` | [FloorPlanCAD](https://floorplancad.github.io/) specifies noncommercial annotation terms and disclaims ownership of the drawings. The mixed model also used scans. These inherited files remain restricted for this release. The service no longer runs the catalog-plus forward pass. |
| `plan_bands.pt` | [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp) identifies CC BY 4.0. Retain attribution to the dataset and original authors and confirm the underlying rights before distribution. |
| Older NPZ detectors and `window_strips.pt` | A complete commercial chain of title for the source materials has not been established. |
| `ocrdata/eng.traineddata` | The project includes the [Apache 2.0 notice](../ocrdata/LICENSE). |

[Verification results](external_cache/v15/verification.json) include all weight fingerprints, unresolved entries and corpus counts. Run `verify_unified.py --require-commercial` as an explicit release check. A matching hash establishes file integrity only. The complete service is **blocked for commercial release**. The local audit cannot establish whether the upstream pretrained structural network saw any benchmark layouts.
