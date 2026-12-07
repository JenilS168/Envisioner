/**
 * lineDetection.js — Hough-based line detection for floor plans (v2).
 *
 * Key fixes over v1:
 *  • extractSegmentsFromLine now samples skeleton pixels along a ±2px band
 *    rather than the exact mathematical Hough line, so 1px skeletons are hit
 *    reliably. (Fix A4)
 *  • mergeCollinearSegments carries the source Hough angle instead of
 *    recomputing it from rounded pixel endpoints. (Fix A5)
 *  • consolidateDoubleLines detects parallel pairs within wall-thickness range
 *    and replaces each pair with a single centreline segment. (Fix A6/C1)
 *  • All coordinates are image pixels; callers do world-space conversion.
 *
 * Pipeline:
 *   detectLineSegments → consolidateDoubleLines → mergeCollinearSegments
 *   → snapSegmentsToAxes
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

// ---------------------------------------------------------------------------
// 1. Hough Transform — Line Segment Detection
// ---------------------------------------------------------------------------

/**
 * Detect line segments from a binary skeleton image using a Hough transform.
 *
 * Returns segments tagged with their source Hough angle (degrees) so that
 * subsequent merging can use the true angle rather than recomputing from
 * rounded pixel endpoints.
 *
 * @param {Uint8Array} binary - binary image (1 = wall skeleton pixel)
 * @param {number} width
 * @param {number} height
 * @param {object} options
 * @param {number} [options.thetaResolution=1]      - Hough angle step, degrees
 * @param {number} [options.rhoResolution=1]        - Hough distance step, pixels
 * @param {number} [options.voteThreshold=40]       - minimum votes for a peak
 * @param {number} [options.minSegmentLength=15]    - minimum segment length, pixels
 * @param {number} [options.maxGap=8]               - max gap within a segment, pixels
 * @param {number} [options.scanBand=2]             - half-width of pixel-scan band around Hough line
 * @returns {Array<{x1,y1,x2,y2,angle,length,votes}>}
 */
export function detectLineSegments(binary, width, height, options = {}) {
  const {
    thetaResolution  = 1,
    rhoResolution    = 1,
    voteThreshold    = 40,
    minSegmentLength = 15,
    maxGap           = 8,
    scanBand         = 2,
  } = options;

  const cx = width  / 2;
  const cy = height / 2;
  const maxRho   = Math.ceil(Math.hypot(width, height) / 2);
  const numRho   = Math.ceil(2 * maxRho / rhoResolution) + 1;
  const numTheta = Math.round(180 / thetaResolution);

  // Pre-compute trig tables
  const sinTable = new Float32Array(numTheta);
  const cosTable = new Float32Array(numTheta);
  for (let t = 0; t < numTheta; t++) {
    const angle = t * thetaResolution * DEG_TO_RAD;
    sinTable[t] = Math.sin(angle);
    cosTable[t] = Math.cos(angle);
  }

  // Accumulator
  const acc = new Int32Array(numRho * numTheta);

  // Vote — only from skeleton pixels
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (binary[y * width + x] !== 1) continue;
      const dx = x - cx;
      const dy = y - cy;
      for (let t = 0; t < numTheta; t++) {
        const rho    = dx * cosTable[t] + dy * sinTable[t];
        const rhoIdx = Math.round((rho + maxRho) / rhoResolution);
        if (rhoIdx >= 0 && rhoIdx < numRho) acc[rhoIdx * numTheta + t]++;
      }
    }
  }

  // Peak detection with NMS (5×5 window for more stable peaks)
  const NMS = 2;
  const peaks = [];
  for (let r = NMS; r < numRho - NMS; r++) {
    for (let t = 0; t < numTheta; t++) {
      const v = acc[r * numTheta + t];
      if (v < voteThreshold) continue;

      let isMax = true;
      outer:
      for (let dr = -NMS; dr <= NMS; dr++) {
        for (let dt = -NMS; dt <= NMS; dt++) {
          if (dr === 0 && dt === 0) continue;
          const nr = r + dr;
          const nt = ((t + dt) % numTheta + numTheta) % numTheta;
          if (nr >= 0 && nr < numRho && acc[nr * numTheta + nt] > v) {
            isMax = false; break outer;
          }
        }
      }
      if (!isMax) continue;

      const rho   = r * rhoResolution - maxRho;
      const angle = t * thetaResolution;
      peaks.push({ rho, angle, votes: v });
    }
  }

  // Extract segments for each peak
  const segments = [];
  for (const { rho, angle, votes } of peaks) {
    const segs = _extractSegmentsFromLine(
      binary, width, height, rho, angle, cx, cy,
      minSegmentLength, maxGap, scanBand
    );
    for (const s of segs) {
      segments.push({ ...s, houghAngle: angle, votes });
    }
  }

  return segments;
}

/**
 * Walk along a Hough line and extract connected dark-pixel runs as segments.
 * Scans a band of ±scanBand pixels perpendicular to the Hough line so that
 * 1px skeletons that are slightly offset from the mathematical line are still
 * captured.
 *
 * @private
 */
function _extractSegmentsFromLine(
  binary, width, height, rho, angleDeg, cx, cy,
  minLength, maxGap, scanBand
) {
  const angle = angleDeg * DEG_TO_RAD;
  const cosA  = Math.cos(angle);
  const sinA  = Math.sin(angle);

  // Tangent direction (along the line)
  const tdx =  sinA;
  const tdy = -cosA;
  // Normal direction (perpendicular)
  const ndx = cosA;
  const ndy = sinA;

  // Foot of perpendicular from image centre
  const px = cx + rho * cosA;
  const py = cy + rho * sinA;

  const maxT    = Math.max(width, height);
  const segments = [];
  let segStart  = null;
  let lastHit   = null;
  let gap       = 0;

  for (let t = -maxT; t <= maxT; t++) {
    const bx = px + t * tdx;
    const by = py + t * tdy;

    // Sample across the band to find any skeleton pixel near the Hough line
    let hit = false;
    let hitX = 0, hitY = 0;

    for (let b = -scanBand; b <= scanBand; b++) {
      const sx = Math.round(bx + b * ndx);
      const sy = Math.round(by + b * ndy);
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      if (binary[sy * width + sx] === 1) {
        hit = true; hitX = sx; hitY = sy;
        break;
      }
    }

    if (hit) {
      if (segStart === null) segStart = { x: hitX, y: hitY };
      lastHit = { x: hitX, y: hitY };
      gap = 0;
    } else {
      if (segStart !== null) {
        gap++;
        if (gap > maxGap) {
          const len = Math.hypot(lastHit.x - segStart.x, lastHit.y - segStart.y);
          if (len >= minLength) {
            segments.push({ x1: segStart.x, y1: segStart.y, x2: lastHit.x, y2: lastHit.y, length: len });
          }
          segStart = null; lastHit = null; gap = 0;
        }
      }
    }
  }

  if (segStart && lastHit) {
    const len = Math.hypot(lastHit.x - segStart.x, lastHit.y - segStart.y);
    if (len >= minLength) {
      segments.push({ x1: segStart.x, y1: segStart.y, x2: lastHit.x, y2: lastHit.y, length: len });
    }
  }

  return segments;
}

// ---------------------------------------------------------------------------
// 2. Double-Line Consolidation — replace two parallel wall-edges with one centreline
// ---------------------------------------------------------------------------

/**
 * Detect parallel segment pairs whose perpendicular separation is within the
 * expected range of architectural wall thickness (minThicknessPx..maxThicknessPx)
 * and replace each pair with a single centreline segment.
 *
 * Segments that are NOT part of a pair are returned unchanged (they may be thin
 * interior walls drawn as a single line, or openings).
 *
 * @param {Array<{x1,y1,x2,y2,houghAngle,length,votes}>} segments
 * @param {object} options
 * @param {number} [options.minThicknessPx=6]   - minimum wall thickness in pixels
 * @param {number} [options.maxThicknessPx=35]  - maximum wall thickness in pixels
 * @param {number} [options.angleTolDeg=4]      - how close in angle two segments must be to pair
 * @param {number} [options.overlapFrac=0.4]    - minimum along-line overlap fraction to pair
 * @returns {Array} - segments with double-line pairs replaced by centrelines
 */
export function consolidateDoubleLines(segments, options = {}) {
  const {
    minThicknessPx = 6,
    maxThicknessPx = 35,
    angleTolDeg    = 4,
    overlapFrac    = 0.4,
  } = options;

  if (segments.length === 0) return [];

  const used   = new Uint8Array(segments.length);
  const result = [];

  // For each segment try to find a parallel partner
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    const a = segments[i];
    const aAngle = a.houghAngle ?? _geomAngle(a);
    const aNorm  = _normAngle(aAngle);

    // Direction of segment A (unit vector along the line)
    const ax  = a.x2 - a.x1, ay = a.y2 - a.y1;
    const aLen = Math.hypot(ax, ay);
    if (aLen < 1) { used[i] = 1; continue; }
    const aTx = ax / aLen, aTy = ay / aLen; // tangent
    const aNx = -aTy, aNy = aTx;             // normal

    // Project A endpoints onto its own tangent for overlap checking
    const aT1 = a.x1 * aTx + a.y1 * aTy;
    const aT2 = a.x2 * aTx + a.y2 * aTy;
    const aTmin = Math.min(aT1, aT2), aTmax = Math.max(aT1, aT2);

    let bestPartner = -1;
    let bestSep     = Infinity;

    for (let j = i + 1; j < segments.length; j++) {
      if (used[j]) continue;
      const b = segments[j];
      const bAngle = b.houghAngle ?? _geomAngle(b);
      const bNorm  = _normAngle(bAngle);

      // Angle check
      const angleDiff = Math.abs(aNorm - bNorm);
      if (angleDiff > angleTolDeg && angleDiff < 180 - angleTolDeg) continue;

      // Perpendicular separation (distance from B's midpoint to A's line)
      const bMx = (b.x1 + b.x2) / 2, bMy = (b.y1 + b.y2) / 2;
      const sep = Math.abs((bMx - a.x1) * aNx + (bMy - a.y1) * aNy);

      if (sep < minThicknessPx || sep > maxThicknessPx) continue;

      // Along-line overlap check
      const bT1 = b.x1 * aTx + b.y1 * aTy;
      const bT2 = b.x2 * aTx + b.y2 * aTy;
      const bTmin = Math.min(bT1, bT2), bTmax = Math.max(bT1, bT2);

      const overlapLen = Math.min(aTmax, bTmax) - Math.max(aTmin, bTmin);
      const minLen     = Math.min(aTmax - aTmin, bTmax - bTmin);
      if (overlapLen < minLen * overlapFrac) continue;

      if (sep < bestSep) { bestSep = sep; bestPartner = j; }
    }

    if (bestPartner >= 0) {
      used[i] = 1; used[bestPartner] = 1;
      const b = segments[bestPartner];

      // Centreline: average the two segments' endpoints projected to shared axis
      // Use the wider of the two along-line extents as the centreline length
      const bT1 = b.x1 * aTx + b.y1 * aTy;
      const bT2 = b.x2 * aTx + b.y2 * aTy;
      const bTmin = Math.min(bT1, bT2), bTmax = Math.max(bT1, bT2);

      const cTmin = Math.min(aTmin, bTmin);
      const cTmax = Math.max(aTmax, bTmax);

      // Midpoint normal offset = average of the two normals
      const aDist = (a.x1 * aNx + a.y1 * aNy + a.x2 * aNx + a.y2 * aNy) / 2;
      const bDist = (b.x1 * aNx + b.y1 * aNy + b.x2 * aNx + b.y2 * aNy) / 2;
      const cDist = (aDist + bDist) / 2;

      const cx1 = cTmin * aTx + cDist * aNx;
      const cy1 = cTmin * aTy + cDist * aNy;
      const cx2 = cTmax * aTx + cDist * aNx;
      const cy2 = cTmax * aTy + cDist * aNy;

      result.push({
        x1: cx1, y1: cy1, x2: cx2, y2: cy2,
        length: Math.hypot(cx2 - cx1, cy2 - cy1),
        houghAngle: aAngle,
        votes: Math.max(a.votes ?? 0, b.votes ?? 0),
        _fromPair: true,
        _thickness: bestSep,
      });
    } else {
      result.push({ ...a });
    }
  }

  // Append any unpaired segments
  for (let i = 0; i < segments.length; i++) {
    if (!used[i]) result.push({ ...segments[i] });
  }

  return result;
}

// ---------------------------------------------------------------------------
// 3. Segment Merging — use Hough angle, not recomputed endpoint angle
// ---------------------------------------------------------------------------

/**
 * Merge nearly collinear, close, or overlapping segments.
 * Uses `houghAngle` if available, otherwise computes from endpoints.
 *
 * @param {Array} segments
 * @param {object} options
 * @returns {Array} merged segments
 */
export function mergeCollinearSegments(segments, options = {}) {
  const {
    angleTolerance    = 3,
    distanceTolerance = 8,
    gapTolerance      = 14,
  } = options;

  if (segments.length === 0) return [];

  const withMeta = segments.map((s) => {
    // Prefer the Hough angle (exact) over the geometric angle (rounded pixels)
    const angle = s.houghAngle ?? _geomAngle(s);
    const normAngle = _normAngle(angle);
    return { ...s, normAngle };
  });

  withMeta.sort((a, b) => a.normAngle - b.normAngle);

  const groups = [];
  let cur = [withMeta[0]];
  for (let i = 1; i < withMeta.length; i++) {
    const diff = Math.abs(withMeta[i].normAngle - withMeta[i-1].normAngle);
    if (diff <= angleTolerance || diff >= 180 - angleTolerance) {
      cur.push(withMeta[i]);
    } else {
      groups.push(cur);
      cur = [withMeta[i]];
    }
  }
  groups.push(cur);

  const merged = [];
  for (const g of groups) merged.push(..._mergeGroup(g, distanceTolerance, gapTolerance));
  return merged;
}

function _mergeGroup(group, distanceTol, gapTol) {
  if (group.length === 0) return [];

  const avgAngle = (group.reduce((s, g) => s + g.normAngle, 0) / group.length) * DEG_TO_RAD;
  const cosA = Math.cos(avgAngle), sinA = Math.sin(avgAngle);

  const proj = group.map((s) => {
    const t1 =  s.x1*cosA + s.y1*sinA, t2 =  s.x2*cosA + s.y2*sinA;
    const d1 = -s.x1*sinA + s.y1*cosA, d2 = -s.x2*sinA + s.y2*cosA;
    return { ...s, tMin: Math.min(t1,t2), tMax: Math.max(t1,t2), d: (d1+d2)/2 };
  });

  proj.sort((a, b) => a.d - b.d);

  const subGroups = [];
  let sub = [proj[0]];
  for (let i = 1; i < proj.length; i++) {
    if (Math.abs(proj[i].d - proj[i-1].d) <= distanceTol) {
      sub.push(proj[i]);
    } else {
      subGroups.push(sub);
      sub = [proj[i]];
    }
  }
  subGroups.push(sub);

  const result = [];
  for (const sg of subGroups) {
    sg.sort((a, b) => a.tMin - b.tMin);
    const meanD  = sg.reduce((s, x) => s + x.d, 0) / sg.length;
    const maxVotes = sg.reduce((m, x) => Math.max(m, x.votes ?? 0), 0);

    let curMin = sg[0].tMin, curMax = sg[0].tMax;
    for (let i = 1; i < sg.length; i++) {
      if (sg[i].tMin <= curMax + gapTol) {
        curMax = Math.max(curMax, sg[i].tMax);
      } else {
        result.push(_toSeg(curMin, curMax, meanD, cosA, sinA, avgAngle * RAD_TO_DEG, maxVotes));
        curMin = sg[i].tMin; curMax = sg[i].tMax;
      }
    }
    result.push(_toSeg(curMin, curMax, meanD, cosA, sinA, avgAngle * RAD_TO_DEG, maxVotes));
  }
  return result;
}

function _toSeg(tMin, tMax, d, cosA, sinA, angleDeg, votes) {
  const x1 = tMin * cosA - d * sinA, y1 = tMin * sinA + d * cosA;
  const x2 = tMax * cosA - d * sinA, y2 = tMax * sinA + d * cosA;
  return { x1, y1, x2, y2, length: Math.hypot(x2-x1, y2-y1), houghAngle: angleDeg, votes };
}

// ---------------------------------------------------------------------------
// 4. Axis Snapping
// ---------------------------------------------------------------------------

/**
 * Snap segments within `angleTolerance` degrees of horizontal/vertical to
 * exact H/V axes. Diagonal segments are left unchanged.
 *
 * @param {Array} segments
 * @param {number} angleTolerance - degrees (default 8)
 */
export function snapSegmentsToAxes(segments, angleTolerance = 8) {
  return segments.map((seg) => {
    const angle = _normAngle(seg.houghAngle ?? _geomAngle(seg));
    const nearH = angle <= angleTolerance || angle >= 180 - angleTolerance;
    const nearV = Math.abs(angle - 90) <= angleTolerance;

    if (nearH) {
      const midY = (seg.y1 + seg.y2) / 2;
      const xMin = Math.min(seg.x1, seg.x2), xMax = Math.max(seg.x1, seg.x2);
      return { ...seg, x1: xMin, y1: midY, x2: xMax, y2: midY, houghAngle: 0, length: xMax - xMin };
    }
    if (nearV) {
      const midX = (seg.x1 + seg.x2) / 2;
      const yMin = Math.min(seg.y1, seg.y2), yMax = Math.max(seg.y1, seg.y2);
      return { ...seg, x1: midX, y1: yMin, x2: midX, y2: yMax, houghAngle: 90, length: yMax - yMin };
    }
    return seg;
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Normalize angle to [0, 180) */
function _normAngle(deg) { return ((deg % 180) + 180) % 180; }

/** Compute angle from segment endpoints (fallback when houghAngle missing) */
function _geomAngle(s) { return Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * RAD_TO_DEG; }
