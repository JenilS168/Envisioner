---
title: Envisioner ML
emoji: 🏠
colorFrom: green
colorTo: teal
sdk: docker
app_port: 7860
pinned: false
---

# Envisioner Cloud ML Inference Service

Docker inference endpoint for Envisioner architectural floor-plan vectorization (`hg_furukawa_original`).
Endpoints:
- `GET /` and `GET /health`
- `POST /convert` (`multipart/form-data` with field `image`)
