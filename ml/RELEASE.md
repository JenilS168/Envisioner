# Envisioner local model

## Phase 2 local candidate · plan-symbols-16

Run `ml\start_review_model.cmd` in the repository root. The launcher chooses CUDA when available. Close a previous version before reusing port 7437. Check that `http://127.0.0.1:7437/health` reports `plan-symbols-16`. To use the CPU configuration in the report, run the following in CMD.

```cmd
set ENVISIONER_BACKEND=onnx
set ENVISIONER_MAX_PIXELS=16000000
set ENVISIONER_CPU_THREADS=1
set OMP_NUM_THREADS=1
set OMP_THREAD_LIMIT=1
ml_env2\Scripts\python.exe -B -X utf8 ml\server.py --device cpu --checkpoint ml\models\envisioner_review.pkl --port 7437
```

The v16 candidate loads the [adapted joint detector](models/phase2/unified_v16.pt) alongside the frozen structural and supporting models. Only use it for local evaluation. Keep review enabled for room connections, proposed scale, appliance identities and unverified stair directions. The checkpoint is one part of the service. See the [v16 report](regression/PHASE2_V16.md) and [data and rights inventory](training/UNIFIED_DATA.md).

### Reproduce the v16 checks

Use the training environment with the original review, Public30, window-study, AntPlan, v11 band cache, v15 HTTP baseline and v14 through v16 training caches. The replay starts and stops a private CPU server on a free loopback port. It needs Node, psutil and the installed project dependencies. Both symbol audits use the same 12 reserved real fixture scans. Run the strict improvement check separately after export. The commercial check stays blocked until unresolved rights are cleared.

```cmd
ml_env2\Scripts\python.exe -B ml\training\verify_unified.py --check-data
ml_env2\Scripts\python.exe -B ml\regression\replay_v16.py
ml_env2\Scripts\python.exe -B ml\regression\replay_v16.py --probe
ml_env2\Scripts\python.exe -B ml\regression\windows_budget.py
ml_env2\Scripts\python.exe -B ml\regression\audit_scan_symbols.py
ml_env2\Scripts\python.exe -B ml\regression\audit_joint_transfer.py
ml_env2\Scripts\python.exe -B ml\regression\audit_plan_bands.py
ml_env2\Scripts\python.exe -B ml\regression\paired_cpu.py --scans
ml_env2\Scripts\python.exe -B ml\regression\compare_phase2.py --require-targets
ml_env2\Scripts\python.exe -B ml\training\verify_unified.py --require-commercial
```

The host probe exercises the container HTTP requests only. On Windows, run `windows_budget.py` in a fresh process to restrict the worker to one logical CPU and a 2 GiB job commit limit. Linux cgroup accounting requires a separate run. The [CI job](../.github/workflows/build-ml-image.yml) builds the Linux image and runs the quota, memory, OOM, call-count and latency checks. A local equivalent on a Docker host is

```cmd
docker build -t envisioner-verification ./ml
docker run -d --memory=2g --memory-swap=2g --cpus=1 -e ENVISIONER_PROFILE_CPU=1 --name phase2-check -p 127.0.0.1:17860:7860 envisioner-verification
ml_env2\Scripts\python.exe ml\regression\container_peak.py http://127.0.0.1:17860 phase2-check
docker stop phase2-check
```

### Reproduce v16 training

These steps use the original v14 corpus, v15 scan renderings, the frozen v15 model and the local CubiCasa training and validation drawings. Run only with appropriate data rights. Preparation and training overwrite scratch artifacts in `ml/training/external_cache/v16`. Keep the installed models and manifests frozen. Select a checkpoint by validation before testing it. The installed model uses the second training stage.

```cmd
ml_env2\Scripts\python.exe -B ml\training\fixture_replay.py
ml_env2\Scripts\python.exe -B ml\training\train_v16.py --feasibility_test
ml_env2\Scripts\python.exe -B ml\training\train_v16.py
ml_env2\Scripts\python.exe -B ml\training\train_v16.py --polish --feasibility_test
ml_env2\Scripts\python.exe -B ml\training\train_v16.py --polish
ml_env2\Scripts\python.exe -B ml\training\evaluate_v16.py --calibrate --polish
ml_env2\Scripts\python.exe -B ml\training\evaluate_v16.py --test --polish
```

### Reproduce v15 training

These commands use the existing band train cache, the original v14 sheets and the frozen v14 checkpoint. Training and evaluation rewrite their own scratch records in `ml/training/external_cache/v15`. They leave the installed checkpoints alone. The validation sweep reads the installed candidate. Compare its digest to the newly calibrated file before using those results for another release.

```cmd
ml_env2\Scripts\python.exe -B ml\training\scan_pages.py
ml_env2\Scripts\python.exe -B ml\training\train_transfer.py --feasibility_test
ml_env2\Scripts\python.exe -B ml\training\train_transfer.py
ml_env2\Scripts\python.exe -B ml\training\evaluate_transfer.py --calibrate
ml_env2\Scripts\python.exe -B ml\training\evaluate_transfer.py --test
ml_env2\Scripts\python.exe -B ml\regression\sweep_transfer.py
```

### Reproduce the historical v12 training or audit the installed pipeline

The v12 trainer requires the v11 catalog partitions and the existing window study SVG and scan cache. Its training, validation and audit commands use the same split checks. The audit reads the selected scratch checkpoint. The second audit runs the installed pipeline on the separate fixture scans. Training replaces scratch outputs under `ml/training/external_cache/v12` only. The ResPlan audit compares with frozen v11 editor inputs and requires the v11 holdout cache.

```cmd
ml_env2\Scripts\python.exe ml\training\train_mixed.py --feasibility_test
ml_env2\Scripts\python.exe ml\training\train_mixed.py
ml_env2\Scripts\python.exe ml\training\train_mixed.py --audit
ml_env2\Scripts\python.exe ml\regression\audit_scan_symbols.py
ml_env2\Scripts\python.exe ml\regression\audit_plan_bands.py
```

### Reproduce the v11 base models

Run from the repository root with the existing CUDA environment and the prepared FloorPlanCAD annotation cache. `prepare_cad_furniture.py` can populate that cache. The training scripts write only under `training/external_cache/v11`. Repeating a run replaces those scratch results. Candidate weights must be evaluated before copying them to a new release. The structural training split comes from [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp) revision `6c1feb7592621280b68fe752e2118b2908e189c3`. Credit the dataset creators and the original ResPlan authors. The catalog uses the noncommercial data described below.

```cmd
ml_env2\Scripts\python.exe ml\training\train_plan_bands.py --prepare
ml_env2\Scripts\python.exe ml\training\train_plan_bands.py --feasibility_test
ml_env2\Scripts\python.exe ml\training\train_plan_bands.py --epochs 8
ml_env2\Scripts\python.exe ml\training\train_plan_bands.py --evaluate
ml_env2\Scripts\python.exe ml\training\refine_catalog.py --download --feasibility_test
ml_env2\Scripts\python.exe ml\training\refine_catalog.py --epochs 28
ml_env2\Scripts\python.exe ml\training\refine_catalog.py --evaluate
```

Use the matching v11 revision and its audit script to recreate the original export cache. The training evaluation commands score the unpublished cache files. The catalog scores for the combined heads exclude unrelated furniture and stair passes.

### Previous version and shared features

Version 10 keeps the v9 weights. The converter normalizes dark paper before inference, checks up to two detail regions and looks for printed wall and opening geometry on clean two-weight drawings. When wall strokes and door swings explain virtually all ink, the printed geometry path skips semantic inference. The response reports the chosen path in `input.wall_source` and `input.semantic_inference`.

The visual catalog combines lower-confidence CAD proposals with printed frames, pillows, cooking rings, appliance outlines, furniture groupings and room text. These additions require manual review. The original head's standalone results below do not measure the combined detector. Training the next catalog candidate writes to a separate output directory and requires a separately validated promotion.

The original seven checkpoints remain frozen under `models/SHA256SUMS`. The FP32 structural export and supplemental CAD detector have their own manifest in `models/phase2`. Keep both directories together. Use the existing Windows launcher below for automatic device selection. The CPU container selects ONNX for structure and PyTorch for the other detectors. The tested dynamic 8-bit exports failed numerical parity on both control fixtures.

The supplemental head trained for 65 epochs on 662 distinct CAD images, with 103 validation images. It proposes only tables, wardrobes and sinks for manual review. On the 26 test and nine audit images together it matched 12 of 42 tables, four of 23 wardrobes and six of seven sinks without extra detections in those categories. These are exploratory results for this head alone. Class selection used these results and needs an independent evaluation. The head does not cover every catalog object. Existing detectors still supply beds, chairs, sofas and other symbols. See the data and use restrictions below.

The converter checks for a shared sofa back, rejects conflicting structural and fixture regions and flags possible pillow pairs. Uncertain seats and straight staircases without verified ascent remain unchecked. Use **Show on plan** to inspect the source, choose a catalog correction or rotate the item, then check it to include it in 3D. The original drawing and measured scale determine placement. A room label needs a closed polygon and a printed scale needs a supported dimension line.

The container limits decoded images to 16 million pixels. The 15 MB file size and 8000 px edge limits still apply. CI checks cgroup memory, including a 4000 × 4000 input. A Windows process measurement cannot certify the container or Azure budget.

The individual replay commands below use the v14 service on port 7437. They require the frozen 'plan-symbols-13' replay in the local phase2 cache. Generate that reference with the v13 scripts at revision `d9ec134` if absent. Both adapters write v14 outputs under `ml/training/external_cache/phase2/plan-symbols-14`. The paired CPU benchmark uses that v13 revision and psutil. Use `--full` for all 51 inputs including 16 MP. Set `ENVISIONER_PROFILE_CPU=1` for per-stage CPU logs.

```cmd
ml_env2\Scripts\python.exe ml\regression\public30\phase2.py 7437
ml_env2\Scripts\python.exe ml\regression\phase2_extra.py 7437
ml_env2\Scripts\python.exe ml\regression\compare_phase2.py
ml_env2\Scripts\python.exe ml\regression\phase2_review.py
node ml/training/check_conversion.mjs --phase2-extra
ml_env2\Scripts\python.exe ml\training\score_geometry.py --phase2-extra
node ml/regression/validate_glbs.mjs
ml_env2\Scripts\python.exe ml\regression\paired_cpu.py --compact
```

See the [v11 benchmark report](regression/PHASE2_V11.md) for the previous measurements.

## Frozen baseline · plan-symbols-7

The `plan-symbols-7` service includes a trained window detector for drawings that show glazing as two parallel strokes. It also includes shaded-plan exterior wall recovery, the structural checkpoint, furniture recognition and stair detection. The launcher loads the weights from `ml/models` and the SHA-256 manifest identifies each file.

## Window recognition

The window classifier trained on 484 images of 440 distinct layouts. Training included the 44 original scans paired with their architectural renderings. The training and validation sets were split by layout. A separate audit used 36 images from 24 other layouts. The 30-plan benchmark was reserved for evaluation. The service tests strips along predicted walls and checks the printed rails before adding a window or correcting a door classification. Missing host walls can still prevent recovery.

On the 30-plan benchmark, the converter matched 148 of 203 reference windows, up from 107. Unmatched windows increased from 92 to 99. All 41 additional matches came from the 12 clean ResPlan drawings. On the 18 original scans both releases matched 97 of 120 windows, and the new release produced three additional unmatched windows. In the separate audit, window matches rose from 107 to 139 of 203 and door matches fell from 205 to 204 of 234. [Window evaluation report](regression/window_review/report.html)

Training uses Envisioner's partitions of [ResPlan-FP](https://huggingface.co/datasets/Tristan12138/resplan-fp), [CubiCasa skv4](https://huggingface.co/datasets/Tristan12138/cubicasa5k-skv4) and [original CubiCasa scans](https://zenodo.org/records/2613548). To reproduce the window study, run `training/prepare_window_strips.py`, then `training/train_window_strips.py` with the project's Python environment. Both scripts write to the local study cache. Run `training/evaluate_window_strips.py` with `validation`, `audit`, or `public30` to compare editor exports with the reference geometry. The public comparison uses the saved version 6 conversion responses as its baseline.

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
ml_env2\Scripts\python.exe -m unittest discover -s ml -p test_window_strips.py
ml_env2\Scripts\python.exe ml\test_wallgraph.py
node ml\training\check_conversion.mjs 7437
ml_env2\Scripts\python.exe ml\training\score_geometry.py
```

Once the three window evaluation partitions have been scored, regenerate the window report from live benchmark conversions in the project root.

```bat
node ml\regression\public30\verify_window_release.mjs 7437
ml_env2\Scripts\python.exe ml\training\report_window_strips.py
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
