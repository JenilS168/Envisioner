# Envisioner local model review

Extract **Envisioner-Local-Model.zip** and double-click **Start Envisioner.cmd**. The launcher uses the installed Python environment at `D:\Envisioner\ml_env2\Scripts\python.exe` and opens the converter at http://localhost:5173. Select **Local ML**, upload the source drawing and calibrate the scale against a printed dimension. The ZIP includes the segmentation checkpoint, trained furniture and stair classifier, inference code, built app, four editable projects and their 3D exports. On another installation, set `ENVISIONER_PYTHON` to the Python 3.11 interpreter containing the ML dependencies.

## Results on the supplied drawings

| Drawing | Walls | Doors | Windows | Enclosed rooms | Furniture | Stair flights | Loose wall ends, previous → updated |
|---|---:|---:|---:|---:|---:|---:|---:|
| Stepped, furnished | 52 | 5 | 5 | 10 | 11 | 0 | 8 → 4 |
| Compact, purple walls | 23 | 5 | 12 | 6 | 0 | 0 | 4 → 3 |
| Earlier staircase drawing | 41 | 5 | 11 | 5 | 10 | 1 | 10 → 10 |
| Earlier garage drawing | 49 | 8 | 10 | 7 | 9 | 0 | 15 → 8 |

These are counts of editable objects in the saved projects. The furnished drawing contains three detected beds, a sofa, a dining table and six individual chairs. The staircase drawing produced one straight flight with nine visible tread marks. The compact drawing gained the window directly beneath the balcony. The source panels were cropped from the supplied screenshots. Scale uses the visible dimension lines for the first three examples. The garage example uses an estimate of 27 pixels per metre.

The previous converter could produce a furnished room with no floor slab when numerous wall junctions exceeded its room-search limit. The updated converter traces each enclosed region of an imported wall graph. The furnished project has ten rooms and ten corresponding floor slabs. Its eleven furniture items all fall in detected rooms. Image-to-editor coordinates now preserve the original top and bottom of the plan. The screenshots and GLB preview are included in the package.

## Training and checks

The structural model uses the existing CubiCasa5K hourglass review weights. This release trains an additional patch classifier for beds, sofas, tables, straight stair flights and background. It learned from 1,540 augmented patches and classified 274 of 280 patches generated with a second random seed correctly. Both sets draw from the same underlying examples, including symbols from the furnished review plans. That score measures repeatability under augmentation. Performance on independently drawn furniture and stairs remains unmeasured. Individual dining chairs are recovered from printed seat outlines around a recognized table.

All four drawings went through the live local GPU endpoint. Their wall segments, opening candidates, furniture and stair predictions matched the saved responses. Each project was normalized and exported through the app's Three.js exporter. All exported door and window references resolve to walls, and each GLB contains the expected furniture and stair objects. The separately marked control drawing retained coverage of 1,007 of 1,007 sampled wall points, five of five labeled doors and ten of ten labeled windows. The control annotations cover only selected locations and do not measure false positives elsewhere.

The frontend build, 58 frontend tests, 12 wall-graph checks, nine Python conversion checks and the hosted-opening regression passed. Both protected structural checkpoints verified against SHA-256 `DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2`. Pre-edit backup on this machine is `D:\Envisioner-backup-symbols-20261128-134514`.

## Remaining differences

The furnished drawing still has missing partitions and openings. Some areas appear connected in 3D that are separated by a door in the source. Catalog furniture approximates the printed symbols, including the rectangular mesh used for the round dining table. The symbol detector covers beds, sofas, tables, dining chairs and straight stair flights. Other furnishings, curved stairs and complex landings may be missed. Wall heights, furniture finishes, stair rise direction and roof geometry use editor conventions where the drawing gives insufficient evidence.
