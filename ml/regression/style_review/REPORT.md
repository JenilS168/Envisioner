# Seven-plan local converter review

The working installation is in `D:\Envisioner`. Run `ml\start_review_model.cmd` from that folder. The local health endpoint reports `plan-symbols-3`. This release adds trained multiscale furniture filters to the existing structural checkpoint. It uses color gradients, interior marks and furniture outlines. Uncertain items appear with dashed outlines in review and require selection before import.

## Results

All seven visible source panels were replayed through inference, converted to editable projects and exported to GLB. Each export was checked for valid wall references and the expected number of furniture objects and stair flights. The default import leaves uncertain candidates unchecked. Counts below describe this default import. The loose-end counts come from the backend wall graph before the editor applies its scale tolerance.

| Plan | Previous → current furniture | Stair flights | Loose ends, previous → current | Observed outcome |
|---|---:|---:|---:|---|
| 1, textured | 0 → 6 | 0 | 12 → 10 | Three beds, two sofas and the dining table |
| 2, purple walls | 0 → 0 | 0 | 2 → 2 | No furniture added to the unfurnished drawing |
| 3, balconies | 0 → 0 | 0 | 8 → 2 | Recovered printed boundaries. Two passage doors remain misplaced |
| 4, faint symbols | 10 → 10 | 2 → 1 | 9 → 8 | Bed, two sofas, dining table and six chairs |
| 5, colored | 1 → 2 | 1 | 23 → 21 | Both printed beds imported. A spurious sofa on the stairs stayed unchecked |
| 6, narrow layout | 1 → 0 | 0 | 15 → 14 | Three beds and the turning staircase missed |
| 7, black and white | 0 → 0 | 0 | 8 → 8 | Two bed suggestions landed on beds, five other bed suggestions were incorrect |

The raw bed-center comparison counts at most one same-class prediction per marked bed. On plans 1–5, default import recovered six of six visible beds compared with one previously. Plans 1, 4 and 5 contributed furniture training crops. Plans 6 and 7 supplied no training symbols. Default import recovered zero of their six beds. The first evaluation on those two plans exposed false positives and informed subsequent filtering, so neither is a fresh blind test of the final version.

The saved projects use screenshot calibration. Where a complete dimension could not be read, project scale is approximate, especially on plan 6. The size filter for uncertain beds depends on that calibration. Center matches do not measure footprint, rotation or complete-house accuracy.

## Upload and placement checks

The app sends the original selected file to the backend. The visible crop of plan 4 produced ten furniture items and one flight through the live HTTP endpoint. Added white margins preserved ten furniture detections but lost the flight. Lower contrast reduced the previous model to three furniture items and zero stair candidates. The current pipeline found four furniture candidates plus one flight for review on that variant. Neither experiment reproduced the zero-furniture result shown in the user's upload.

In plan 3, the closest door candidates to two marked passage openings were approximately 24 and 23 crop pixels away. Their centers stayed there after wall assignment and export. Those errors already exist in the recognition output. One marked balcony window stayed within one pixel throughout the same path. On a separate partially annotated control drawing, structural coverage remained 1,007 of 1,007 marked wall samples, five of five doors and ten of ten windows. Extra detections elsewhere on that drawing are unscored.

The trained detector has 108 orientation-specific filters fit on local and synthetic symbols with background patches from development plans. The previous structural and frozen checkpoint hashes both verified. The frontend built successfully. The 58 frontend tests and nine focused Python conversion tests passed during development. The model and geometry source backup is in `D:\Envisioner-backup-recognition-20261129-110742`.

## Inputs needed next

The original image files for plans 4, 6 and 7 would allow exact upload replay and full-resolution annotation. Additional original furnished plans from several drawing sources would support separate training and blind evaluation. Screenshots of the converter have already been used in this review. No manual labeling is needed from the user to start that next pass.
