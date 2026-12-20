# Joint detector data and rights

## Scope

The [generator](vector_pages.py) authors the training shapes procedurally. It uses numeric geometry, OpenCV drawing primitives, its built-in stroke font for short negative labels, NumPy noise and solid fills. No CAD crop, customer upload, SVG, screenshot, pretrained network output or third-party floor plan is pasted into a training image. The detector starts from random weights. The real examples used to assess conversion quality and refine post-processing are separate.

Each generated drawing is a packed collection of symbol and wall fragments. It is a useful controlled test of the glyphs and their backgrounds. It cannot substitute for independently annotated real houses, unseen architectural conventions, real shaded stair arrows or field validation of automatic imports. The six appearances share the same source of glyphs. The scan, textured and marketing styles are simulations.

## Corpus contract

The installed detector uses the second, supersampled corpus. An earlier pilot used a separate seed range and scratch path. The pilot did not initialize the final network. Training uses 4,800 drawings, validation 600 and test 720. The counts are balanced equally across six styles within each partition. All final annotations and PNGs are under [multiscale/sheets](external_cache/v14/multiscale/sheets/). The [build audit](external_cache/v14/multiscale/sheets/audit.json) records the reference set, the instance totals and each partition's SHA-256. The generator is tracked in the project. The local training and regression caches are excluded from Git and Docker.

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
| `unified_v14.pt` | Created here from original procedural drawings. No earlier detector weights or third-party plan pixels enter training. The [OpenCV license](https://github.com/opencv/opencv/blob/4.x/LICENSE) covers the drawing library. Retain applicable library notices. |
| `envisioner_review.pkl`, `structure.onnx` | The structural pathway depends on CubiCasa. The [upstream project license](https://github.com/CubiCasa/CubiCasa5k/blob/master/LICENSE) is noncommercial. Confirm the rights for the specific upstream code, data and checkpoint or replace the restricted components. Export to ONNX does not establish clearance. |
| `cad_furniture.pt`, `catalog_cad.pt`, `catalog_plus.pt`, `mixed_symbols.pt` | [FloorPlanCAD](https://floorplancad.github.io/) specifies noncommercial annotation terms and disclaims ownership of the drawings. The mixed model also used scans. These inherited files remain restricted for this release. The service no longer runs the catalog-plus forward pass. |
| `plan_bands.pt` | [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp) identifies CC BY 4.0. Retain attribution to the dataset and original authors and confirm the underlying rights before distribution. |
| Older NPZ detectors and `window_strips.pt` | A complete commercial chain of title for the source materials has not been established. |
| `ocrdata/eng.traineddata` | The project includes the [Apache 2.0 notice](../ocrdata/LICENSE). |

[Verification results](external_cache/v14/verification.json) include all weight fingerprints, unresolved entries and corpus counts. Run `verify_unified.py --require-commercial` as an explicit release check. A matching hash establishes file integrity only. The complete service is **blocked for commercial release**. The local audit cannot establish whether the upstream pretrained structural network saw any benchmark layouts.
