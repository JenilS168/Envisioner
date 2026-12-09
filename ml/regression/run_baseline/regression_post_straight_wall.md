# Regression Case — post-straight-wall-changes
Date: 2026-11-11
Plan: same coloured CAD plan (108' x 78' or similar)
Observed output: 64 walls, 5 rooms, 45 openings

## Screenshot observations
- Many vertices/fragments along apparently straight wall runs
- Incorrect or duplicate door/window placements
- Door/window conflicts on same wall span
- 5 rooms detected (improvement from 0), but geometry fragmented
- 45 openings is excessive (likely all from icon candidates, many duplicates)

## Status
- Backend: server.py + wallgraph.py changes deployed to code, but service restart required
- Frontend: snapTol reverted to 0.15m, _snapEndpoints replaced with UF clustering
- Ambiguous opening handling: IMPLEMENTED in _assignOpeningsToWalls (type='ambiguous')
- Opening dedup: group_opening_candidates IMPLEMENTED in wallgraph.py + server.py
- Conflict validation at host-wall level: NOT YET IMPLEMENTED
- Collinear vertex simplification (straight-run fragments): NOT YET IMPLEMENTED

## NOT YET VERIFIED ON THIS CASE
Cannot verify because:
1. ML service was not running during this test (user restarted it themselves)
2. No evidence that browser loaded latest built JS (dev server rebuild needed)
3. Collinear-segment simplification not implemented in server.py pipeline

## Required for next iteration
1. Implement collinear vertex simplification in server.py (merge co-linear graph segments)
2. Implement per-wall opening conflict validation (deduplicate openings on same wall span)
3. Confirm service restart before retesting
