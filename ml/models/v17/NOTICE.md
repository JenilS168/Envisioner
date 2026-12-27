# Envisioner v17 model inputs

This package uses floor plan geometry from [ResPlan-FP by He Zhang](https://huggingface.co/datasets/Tristan12138/resplan-fp)
(revision 6c1feb7592621280b68fe752e2118b2908e189c3), derived from
[ResPlan by Abouagour et al.](https://github.com/m-agour/ResPlan).
The source data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Keep this attribution and the links with redistributions. The authors have not endorsed this project.

Envisioner converted training layouts to wall fields and synthetic pages, added original
parametric symbols and appearance changes, and trained fields.onnx from random initialization.
The separate clean-line model bands.onnx converts the ResPlan-trained plan_bands.pt to ONNX.
Neither file contains the source drawings. The license above identifies the data source.

The English Tesseract recognition data is distributed separately with its Apache 2.0 license in ocrdata.
