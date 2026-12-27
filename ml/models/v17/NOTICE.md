# Envisioner v17 model inputs

This candidate (`FieldsV2`, `fields.onnx`) was trained on a leak-free multi-domain corpus combining:

1. **CubiCasa5k** training split only (`44` high-resolution `.scan.png` + `.svg` layouts, `220` structural
   JSON plans, and `1,242` mined `v16` fixture tiles) — subject to **non-commercial research review**
   (CC BY-NC-SA 4.0). All `Public30`, `phase2_extra`, reserved 12 `scan/audit`, and `validation` layouts
   were excluded by SHA-256, 5-bit perceptual hash, and layout ID.
2. **FloorPlanCAD** training split (`941` deduplicated CAD drawings from `v11/catalog-split.json`) —
   subject to **non-commercial research review**.
3. **ResPlan-FP** by He Zhang (derived from ResPlan by Abouagour et al.): `1,248` synthetic rendered
   training layouts (`v17`) plus `220` structural JSON plans. Note the upstream attribution/metadata
   discrepancy between ResPlan's CC BY 4.0 LICENSE/card and `croissant.json` (CC BY-NC-SA); treat as
   **attribution/license review required** before commercial distribution.
4. **Generated CAD sheets (`v14/multiscale/sheets`)** and **procedural fixture packs** (original
   parametric rendering code) for stair arrow/break supervision, rare appliances, and hard negatives.

The separate clean-line model `bands.onnx` converts the ResPlan-trained `plan_bands.pt` to ONNX.
Neither ONNX file embeds raw source drawings. The English Tesseract recognition data is distributed
separately under Apache 2.0 in `ocrdata/`.
