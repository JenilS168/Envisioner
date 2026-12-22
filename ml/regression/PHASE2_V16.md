# Envisioner AI Convert · plan-symbols-16

**Local evaluation only.** The service in this checkout loads [unified_v16.pt](../models/phase2/unified_v16.pt). It retains the v15 structure model, the 16,000,000 pixel limit and the existing health and conversion contracts, including conversion schema 1.1. No production deployment was made. Use the [launch and reproduction commands](../RELEASE.md) and the [offline comparison of 51 plans](../training/external_cache/phase2/plan-symbols-16/review.html).

## What changed

The new joint detector starts from the frozen v15 weights. Hard-negative mining found 548 distracting peaks in the training scans. The training mix used 1,242 real tiles from 44 different drawings, 800 generated packs of appliance symbols and confusing background marks, 4,800 original sheets and 2,400 scan-style layout renderings. Symbol variants include appliance fronts, electrical bolts, different burner plates, refrigerator doors, sinks, toilets and curved tub bowls with drains. The partial loss masks unlabelled object families and unverified rotations on real tiles.

Both training stages used a three-epoch linear warm-up and cosine decay after a feasibility check. The first ran 34 epochs with batches of 24 original sheets, 12 renderings, four packs and eight real tiles. The second ran 15 epochs with batches of 28, 16, two and two respectively. Validation loss selected epoch nine and then epoch one. Calibration used 600 original sheets, 300 renderings and 12 separate real validation scans. The latter scored 18.29% AP50. An exploratory blend with older weights improved clean validation at the expense of scan renderings and was discarded.

The [data audit](../training/verify_unified.py) checked 97 control references, drawing groups, SVG hashes, decoded pixels, perceptual hashes, training tiles and model checksums. No reserved audit drawing or Public30 drawing was used for training. These are reused evaluation sets. Public30 and the style examples informed engineering decisions. Both training stages were measured on generated test sheets. The figures below are regression comparisons, with no claim of blind certification. See the [data inventory](../training/UNIFIED_DATA.md) and [v16 manifest](../models/phase2/SHA256SUMS.v16).

## Generated and simulated held-out results

| Detector test | v15 AP50 | v16 AP50 | v15 AP50–95 | v16 AP50–95 | v16 precision / recall at calibrated cuts |
|---|---:|---:|---:|---:|---:|
| 720 original sheets | 94.84% | 96.28% | 74.40% | 77.72% | 96.48% / 93.98% |
| 300 scan-style renderings | 83.90% | 85.28% | 61.89% | 64.10% | 93.33% / 81.54% |

The original-sheet target of 97% remains short by 0.72 percentage points. The rendering target of 85% passed. Recall on renderings fell from 83.96% at the selected cuts. [Full generated metrics](../training/external_cache/v16/polish_test.json)

## Reserved real fixtures

These 12 CubiCasa scans contain 147 annotated fixed fixtures. The evaluation uses one-to-one class matches at box IoU ≥ 0.50. Loose furniture is outside this annotation set. The raw joint detector and the final fused proposals measure different stages.

| Stage | v15 | v16 |
|---|---:|---:|
| Raw head AP50 | 6.52% | 19.96% |
| Raw head AP50–95 | 4.15% | 12.26% |
| Raw head correct / false / missed at cuts | 16 / 76 / 131 | 15 / 29 / 132 |
| Full pipeline correct / false / missed | 54 / 19 / 93 | 71 / 24 / 76 |
| Full pipeline precision / recall | 73.97% / 36.73% | 74.74% / 48.30% |
| Preselected correct / false | 9 / 0 | 8 / 0 |

| Fixture | Labelled | v15 matches | v16 matches | v15 false | v16 false | v16 raw AP50 |
|---|---:|---:|---:|---:|---:|---:|
| Wardrobe | 86 | 30 | 45 | 8 | 12 | 27.79% |
| Washer / dryer | 3 | 0 | 1 | 0 | 1 | 1.20% |
| Sink | 23 | 10 | 10 | 7 | 7 | 23.78% |
| Bathtub | 2 | 0 | 0 | 0 | 0 | 0.00% |
| Toilet | 11 | 7 | 7 | 1 | 1 | 45.55% |
| Stove | 11 | 3 | 3 | 1 | 1 | 15.76% |
| Fridge | 11 | 4 | 5 | 2 | 2 | 25.64% |

Fifteen of the seventeen additional matches were wardrobes. Bathtub recall, sink false proposals and the number of preselected fixtures remain open issues. The eight correct defaults are a small sample. Low-confidence appliances require additional room and mask evidence and stay unchecked. [Raw head audit](../training/external_cache/v16/joint-transfer.json) · [Full pipeline audit](../training/external_cache/v16/scan-pipeline-audit.json)

## Public30 and editor regressions

Strict success requires at least 95% wall precision and recall plus exact room, door and window matches with no extra predictions. These scoring rules are unchanged. The replay checks preservation and targeted gains independently of the strict increase check. Running `compare_phase2.py --require-targets` **fails** because the pass count is flat.

| Metric | v15 | v16 |
|---|---:|---:|
| Public30 strict | 10/30 | 10/30 |
| CubiCasa strict | 3/18 | 3/18 |
| CubiCasa wall precision / recall | 88.45% / 97.55% | 89.66% / 97.72% |
| CubiCasa dangling ends | 64 | 56 |
| CubiCasa matched rooms / predicted | 101 / 128 | 101 / 128 |
| CubiCasa doors correct / false / missed | 138 / 17 / 14 | 138 / 13 / 14 |
| CubiCasa windows correct / false / missed | 108 / 20 / 12 | 109 / 19 / 11 |
| ResPlan wall recall / precision | 99.71% / 99.84% | 99.71% / 99.84% |
| ResPlan strict | 7/12 | 7/12 |
| Public30 sheets with a scale proposal | 3/30 | 4/30 |
| Public30 stair proposals | 0 | 0 |
| Ant211 matches / proposals against 37 labels | 25 / 27 | 25 / 29 |

All 12 ResPlan band outputs retained the baseline scores. The separate band holdout matched the v15 audit, accepting 728 of 741 with 504 strict passes among accepted drawings. Ant211 retained nine correct preselected objects out of nine at IoU ≥ 0.50. Two more unmatched items were proposed for review.

- Crossbars at windows, unsupported detached edges, repeated dimension ticks, and deep glazed door frames now get separate checks. Dangling ends on 2035 fell from four to three and on style-plan5 from eleven to five.
- Room counts stayed at 9/9 matched on 1319, 11/13 on 287 and 6/7 on 7606. On 5100 the system retained 15/17 doors and 19/21 windows. The 7037 diagonal doorway remains a miss. The 9334 graph preserves the visible detached storage enclosure that differs from the reference.
- Unit-aware tick checks and corroborated facade modules added a 1.4 m window reference on 6259. Suggested references need confirmation. On all five color-plan resolutions, including the grayscale 16 MP case, OCR kept both Bedroom labels, Hall and the 42 ft vertical reference.
- Stair verification retries faint, inverted and low-contrast arrows and checks UP and DN evidence for consistency. Style plans 5 and 6 verified. The nine-step straight flight in the shaded family drawing still has no reliable direction at either resolution and stays unchecked.
- The compact purple and complex color controls contain text without recognizable furniture glyphs. The editor now offers optional unchecked ideas based on readable room names and placement clearance. With the 16 m replay calibration, complex color offered a table and bed, and compact purple offered a sink. These ideas contribute zero detector matches and are excluded from default exports.

[All 30 public and 21 extra cases](../training/external_cache/phase2/plan-symbols-16/comparison.json) · [GLB validation](../training/external_cache/phase2/plan-symbols-16/glb-validation.json)

## CPU and memory

The [paired benchmark](../training/external_cache/phase2/plan-symbols-16/paired_cpu.json) ran frozen v15 revision `6750aa0` and v16 in separate warmed Windows processes pinned to one logical CPU. The workloads ran in reverse order for the second process. Per-stage CPU times are thread measurements. They exclude time waiting for concurrent work. Each entry represents one run per version.

| Input | v15 wall time | v16 wall time | Structure CPU, v15 → v16 | OCR CPU, v15 → v16 | OCR wait, v15 → v16 |
|---|---:|---:|---:|---:|---:|
| cc5k_7037 | 3.311 s | 2.226 s | 1,625 → 781 ms | 781 → 500 ms | 414 → 165 ms |
| Grayscale 4000 × 4000 | 2.784 s | 2.217 s | 1,375 → 1,109 ms | 625 → 328 ms | 492 → 110 ms |
| RGB 4000 px | 2.292 s | 2.003 s | 672 → 766 ms | 703 → 516 ms | 519 → 372 ms |

Dense, well-resolved global masks skip the two detail passes on 7037. Soft grayscale enlargements retain a single 256 px detail tile. Strong page OCR avoids redundant passes while preserving the margin reader. Faint and unresolved layouts still use detail crops.

The final one-core, plugged-in HTTP replay measured 1.224 s median and 3.005 s p95 across Public30. The 7037 request took 2.303 s and the square 16 MP request took 2.725 s. The largest worker working set was 1,430.52 MiB. A [fresh host HTTP probe](../training/external_cache/v16/host_probe.json) passed all 11 timing checks with a maximum of 2.233 s. Results depend on machine conditions. A separate [mixed-power run](../training/external_cache/v16/mixed_power_comparison.json) had a Public30 p95 of 10.32 s and an [earlier host probe](../training/external_cache/v16/earlier_probe.json) took 7.64 s on 16 MP. Sub-3.5-second latency is not guaranteed.

The [Windows job test](windows_budget.py) set one CPU affinity and a 2,147,483,648-byte commit limit before importing the models. It exercised eight conversions, including the protected controls. Peak job commitment was 1,731,887,104 bytes (1,651.66 MiB), with 1,222.29 MiB peak worker working set. The 7037 case took 2.131 s. The square 16 MP cases took 2.205 s and 2.313 s. [Job measurements](../training/external_cache/v16/windows_budget.json)

Docker was unavailable locally. The Linux image build, cgroup peak, OOM events, and Azure latency remain unverified. The [Docker check](container_peak.py) requires a one-CPU quota, a 2 GiB memory limit, zero OOM events and sub-3.5-second probe times. Windows committed memory, resident working set and Linux cgroup usage are different measurements.

## Verification and release decision

| Check | Outcome |
|---|---|
| Python discovery and standalone wall graph | 90 and 12 tests passed |
| HTTP health and conversion smoke | Passed with the private v16 worker |
| Front end | 127 Vitest tests passed, oxlint exited successfully with 205 warnings, Vite built with a chunk-size warning |
| Public30 and extra controls | 51 HTTP conversions and editor round trips completed, 61 GLBs reopened and validated including additional calibrated exports |
| Data and SHA-256 verification | Passed, including the frozen baseline manifests |
| Strict increase in full-plan passes | Failed, 10/30 overall and 3/18 CubiCasa |
| Commercial release | Blocked by 14 unresolved asset statuses, including the v16 checkpoint |

Keep this build in local review. The next data priority is independently licensed, annotated scans of tubs, laundry appliances and sinks with explicit negatives, followed by a new untouched evaluation group. Manually verify uncertain openings and staircase direction before generating a final model. The service does not learn from user uploads.
