# Envisioner converter review — 28 November 2026

The local app returned HTTP 200 at http://localhost:5173. The ML service at http://127.0.0.1:7437/health reported `wall-furniture-1`, `envisioner_review.pkl`, and CUDA on the RTX 5050 Laptop GPU. All four review images went through the live multipart `/convert` endpoint. Their wall segments and furniture detections matched the saved review responses.

## Four-plan replay

Each linked file opens as an Envisioner project. The comparison uses the same frozen model weights on both sides, so it measures changes in the converter. The inputs are the visible source panels cropped from the screenshots. Counts can differ from the original uploads. The garage project uses an estimated 27 pixels per metre. Check its scale against a known dimension before using its measurements.

| Editable project | Marked wall points covered, previous → updated | Dangling wall ends, previous → updated | Imported rooms, previous → updated | Furniture imported |
|---|---:|---:|---:|---|
| [Compact](compact.envisioner.json) | 2,111 → 2,142 of 2,142 | 13 → 4 | 0 → 6 | None |
| [Staircase](stairs.envisioner.json) | 1,590 → 1,676 of 1,688 | 16 → 10 | 2 → 5 | Bed, table, two sofas |
| [Colored](color.envisioner.json) | 1,938 → 2,067 of 2,091 | 14 → 8 | 3 → 4 | None |
| [Garage](garage.envisioner.json) | 1,068 → 1,191 of 1,242 | 22 → 15 | 3 → 6 | Bed, table, sofa |

Wall coverage measures sampled points along manually marked source spans. Each hit needs a nearby segment within four crop pixels and aligned with the span. The measure does not penalize extra walls. Room counts describe the imported draft and were not scored against an independent room inventory. [Visual comparison](review.png) · [Import results](import_results.json)

## Changes

- Wall extraction uses supported opening spans and printed straight or diagonal strokes. Short repairs require aligned endpoints and visible or predicted structural evidence.
- ML room import filters enclosing loops that duplicate smaller rooms. Opening assignment constrains distance to the host and considers projected opening width.
- The furniture detector matches top-view bed, sofa, and dining-table symbols over several scales and rotations. The converter shows detections in review, allows individual exclusion, and imports accepted items as editable furniture.
- The review uses the earlier frozen-weight inference export. This round changed inference, graph reconstruction, and import code. A checkpoint by itself does not include those changes.

## Verification and remaining limits

The four focused complex-conversion tests and all 12 wall-graph tests passed. The hosted-opening regression passed and the frontend production build completed. The saved projects have valid host wall IDs for every imported opening, and their furniture counts match the live detector. Browser interaction and the final rendered 3D scene were not visually verified in this pass.

The furniture templates include examples from the two furnished screenshots. The seven placements demonstrate the implemented import path, not accuracy on unseen symbol styles. The garage plan still has missed furniture and 15 dangling wall ends. Wider release accuracy requires independent full-resolution plans with annotated geometry and furniture.

Changed source includes `ml/server.py`, `ml/structural_lines.py`, `ml/furniture_detection.py`, the crops in `ml/symbols/`, `src/utils/mlAdapter.js`, `src/utils/planToEnvisioner.js`, and the converter review modal and canvas. The pre-edit source backup is `D:\Envisioner-backup-complex-20261125-120744`.

The production and frozen checkpoints both verified as SHA-256 `DD20B4E1BF1D670F2125107B079DF06958B1CCD36E49A464AB739AEB00B8E7A2`. The review export verified as `29FD27C0AC6D789F37FC3617C73149DE371CFC6B20252F822EA8651496C48F44`.
