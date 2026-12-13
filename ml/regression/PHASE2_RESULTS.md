# Phase 2 conversion review

13 December 2026 · Local candidate `plan-symbols-9` · Windows CPU with two Torch and ONNX threads

**Use supervised review.** The live Vercel page responded successfully and its Azure backend still served `plan-symbols-7`. The local changes have not been deployed. The frozen model manifest and the separate Phase 2 manifest verified successfully. The structural network was not retrained.

## Geometry after editor import

This comparison uses 18 CubiCasa scans and 12 ResPlan drawings. The v7 column comes from the cached editor exports. A room match requires at least 75% polygon intersection over union. These plans informed the fixes, so an independent release test is still needed.

| Metric | Baseline v7 | Local v9 |
|---|---:|---:|
| Matched rooms out of 179 | 118 | 118 |
| Total rooms predicted | 177 | 186 |
| Matched doors out of 244 | 182 | 190 |
| Total doors predicted | 242 | 250 |
| Matched windows out of 203 | 148 | 148 |
| Total windows predicted | 247 | 242 |
| Wall length recall | 95.55% | 95.95% |
| Wall length precision | 84.66% | 84.56% |
| Dangling ends | 286 | 262 |
| Full geometry passes | 0/30 | 0/30 |

A full pass requires all rooms, doors and windows matched without extras and at least 95% wall recall and precision. The marked control matched all 1,007 sampled wall points within four pixels, all 11 junctions within five pixels, five marked doors and ten marked windows. These partial annotations cannot establish precision.

## Furniture and labels

The local screenshot comparison contains five source panels. Yellow selection outlines remain in several inputs. In the porch example the live service offered four chairs and a table. The local service offered two facing sofas and a coffee table. All three are optional. A separate example project accepts those three suggestions explicitly. On the narrow plan two false automatic chairs beside beds now require review. The duplex and garage still have incomplete walls and missing objects.

Visual inspection of the first seating rule found 23 suspect sofa candidates on the public plans, including tiles and closet grids. After checking structural and fixture masks, none of those candidates remained. All five sofa suggestions on the user's crops remained. These observations do not establish sofa recall. The stricter checks can suppress real furniture. All 30 catalog items are available for manual correction. Only tables, wardrobes and sinks passed selection for the new supplemental CAD detector. See [training and use notes](../RELEASE.md).

The public set yielded no recognized room labels and one dimension suggestion. The purple plan yielded three text locations and two named rooms in the exported project. OCR can miss tiny text and a label cannot name a room without a matching loop. Stair direction still needs confirmation.

## Runtime and checks

The final local HTTP run had a median of 1.98 seconds and a 95th percentile of 12.53 seconds. Other runs varied with host load. The five screenshot crops took 1.77 to 2.02 seconds each by server timing. The resized square control took 2.10 seconds at 512 px, 5.57 at 1500 px and 6.38 at 4000 px over HTTP. The last two used nine detail tiles. These are stress tests of one resized drawing. CPU latency still exceeds the target for large inputs.

The server process peaked at 1,406,205,952 bytes of Windows working memory. A 4001 × 4001 upload returned HTTP 400 under the configured 16-million-pixel cap. Container peak memory remains unverified. Docker was unavailable locally and the CI push was blocked by automatic approval review. The container workflow is prepared to measure cgroup peak memory under a 2 GiB limit.

The local suites passed 25 Python unit tests, 12 wall-graph checks, the HTTP smoke test, nine editor export cases and 95 Vitest tests. Oxlint and the Vite build completed with warnings. Float32 ONNX passed the two-fixture numerical checks. Quantized exports failed them and remain disabled.
