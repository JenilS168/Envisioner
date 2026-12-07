# Envisioner local model

The `plan-symbols-5` service combines the existing structural checkpoint, 152 oriented furniture filters, a trained furniture detector, and printed-line checks for openings and stair flights. All inference weights are in `ml/models`. Git includes the structural checkpoint and the SHA-256 manifest. The older dense filter bank is included for comparisons.

## Run on the existing installation

In Windows Command Prompt, from the project folder, run

```bat
ml\start_review_model.cmd
```

In another prompt, run `npm run dev` and open the local app. Select **AI Convert**, calibrate a printed dimension, and choose **Local ML**. The service listens on loopback port 7437. Its `/health` response includes the pipeline version, checkpoint and device.

## New Windows checkout

Use Python 3.11 and Node 24. From the checkout root, run

```bat
py -3.11 -m venv ml_env2
ml_env2\Scripts\python.exe -m pip install -r ml\requirements.txt
npm ci
ml\start_review_model.cmd
```

The pinned environment uses a CUDA 12.8 PyTorch wheel and selects CPU inference when CUDA is unavailable. Run `npm run dev` in a second prompt. For a matching installation, each file's `Get-FileHash -Algorithm SHA256` result should match `ml/models/SHA256SUMS`.

## Recognition evidence

The seven local source panels are development cases. Panels 1, 4, 5, 6 and 7 supplied furniture exemplars. Their results measure regressions and recovery of reported mistakes. Original full-resolution uploads can differ from these screenshots.

The furniture network trained for 65 epochs on 306 CAD drawing crops. Forty validation crops set class thresholds. Thirty-seven additional crops were used to compare candidates. They exposed false automatic table and sofa imports. A further 15 crops were reserved by drawing group for the final audit. Splitting by the first part of the drawing ID kept tiles with the same drawing prefix together. Sampling included both furniture-bearing drawings and backgrounds. The published mirror itself is drawn from the FloorPlanCAD test collection, so these numbers belong to Envisioner's split and cannot serve as an official FloorPlanCAD benchmark. An original furnished AntPlan example was reserved as a separate source. Its original raster and annotation SVG have different canvas widths. The evaluator applies the published crop offset.

Furniture evaluation compares class and placement at box IoU of at least 0.5. `training/furniture_evaluation.json` records one-to-one matches, extra predictions and misses for all suggestions and for automatic acceptance before user calibration. The new network only enables automatic table and chair imports above separately calibrated high-confidence thresholds. New network bed suggestions start unchecked. Sofa matches require corroboration for automatic import. The stair recognizer looks for repeated treads and evidence of a landing. A proposed turn is unchecked because the drawing can leave the ascent direction ambiguous.

`training/geometry_evaluation.json` scores partial source annotations. It includes center errors for openings on the expected wall direction, structural coverage, angle errors and connected junctions. Unmarked openings can be false positives. The two plan 3 passage annotations use the midpoint between the jambs on each bedroom wall.

## Release results

The final furniture audit excluded previously used drawing groups and compared decoded RGB pixels to remove exact image repeats across training, validation, development checks and the audit itself. Ten of the 15 candidate drawings remained. On these ten drawings the previous pipeline placed zero of the 43 labeled objects correctly and offered seven incorrect suggestions. The updated pipeline placed 20 correctly and offered 11 incorrect suggestions. Eleven of the correct placements qualified for automatic import. All 11 automatic placements matched a label. These figures describe the detector before the app applies the user's calibration. [Independent counts and drawing IDs](training/independent_furniture_audit.json)

| Furniture | Labeled | Correct across all suggestions | Incorrect suggestions | Missed | Correct automatic placements |
|---|---:|---:|---:|---:|---:|
| Bed | 5 | 1 | 2 | 4 | 0 |
| Sofa | 5 | 0 | 5 | 5 | 0 |
| Table | 12 | 5 | 2 | 7 | 2 |
| Chair | 21 | 14 | 2 | 7 | 9 |

The original AntPlan full-house image was a separate cross-source test. Both versions missed all ten labeled items on it. The CAD audit measures a specific drawing style. Whole-house furniture recognition still needs review, especially for beds and sofas. Five of the 40 validation images were repeats by decoded image content. On the 35 unique validation drawings, the high-confidence CAD thresholds produced 29 correct tables with zero extras and 99 correct chairs with two extras.

On the colored structural control, all 1,007 marked wall samples fell within four pixels of a detected wall. All 11 marked junctions connected within five pixels. Five marked doors and ten marked windows matched the expected wall direction. The largest center errors were 1.83 pixels for a marked door and 2.50 pixels for a marked window. The exported control included ten doors and eleven windows in total, so coverage of the marked subset cannot establish precision. On plan 3, the two bedroom passage doors landed within 0.5 and 1.0 pixels of the marked openings. [Geometry measurements](training/geometry_evaluation.json)

On the user's narrow plan 6, the converter automatically imported three beds and offered the U-shaped staircase for review. On plan 7, it offered one of three beds. Both source panels contributed development annotations. Turning stairs use geometric tread and landing evidence. Inspect the flight direction before accepting a turn.

## Repeat the checks

```bat
npm test
npm run lint
npm run build
ml_env2\Scripts\python.exe -m unittest discover -s ml -p test_review_release.py
ml_env2\Scripts\python.exe -m unittest discover -s ml -p test_complex_conversion.py
ml_env2\Scripts\python.exe -m unittest discover -s ml -p test_plan_symbols.py
ml_env2\Scripts\python.exe ml\test_wallgraph.py
node ml\training\check_conversion.mjs 7437
ml_env2\Scripts\python.exe ml\training\score_geometry.py
```

The HTTP check requires the running local service. It writes editable projects, GLB files and source-coordinate diagnostics under `ml/training/external_cache/release`. To rebuild the reviewed furniture filters, run `ml_env2\Scripts\python.exe ml\training\train_dense_symbols.py`. To repeat the public-data experiment, run

```bat
ml_env2\Scripts\python.exe ml\training\prepare_cad_furniture.py
ml_env2\Scripts\python.exe ml\training\train_cad_furniture.py
ml_env2\Scripts\python.exe ml\training\evaluate_furniture.py
```

Preparation downloads a pinned dataset revision into the ignored cache. Training writes a new set of weights. Evaluation alone uses the weights from the checkout.

## Data and use

The new furniture network uses FloorPlanCAD by Zhiwen Fan, Lingjie Zhu, Honghua Li, Xiaohao Chen, Siyu Zhu and Ping Tan, ICCV 2021. The dataset card identifies its source drawings as CC BY-NC 4.0. Treat this release as a noncommercial local evaluation build. A commercial release needs data and model rights appropriate to that use. [FloorPlanCAD](https://floorplancad.github.io/) · [Dataset card](https://huggingface.co/datasets/Voxel51/FloorPlanCAD)

The separate full-house test uses the original example and annotations from AntPlan by Fedor Rodionov, Aleksandar Cvejić, Michael Birsak, John Femiani and Peter Wonka under CC BY-NC 4.0. The released project includes the evaluation code and numerical results. [AntPlan](https://huggingface.co/datasets/OldDelorean/AntPlan)
