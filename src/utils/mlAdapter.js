/**
 * mlAdapter.js — Adapts the local ML service response (schema ≥1.1) into the
 * Envisioner review representation (walls, rooms, openings, diagData).
 *
 * Schema 1.1 changes vs 1.0:
 *   • segments_original_px now contains the GRAPH-CORRECTED wall segments
 *     (endpoint clustering + T-junction + intersection splitting done server-side).
 *   • opening_candidates: spatial door/window candidates from icon segmentation.
 *   • counts.graph_* fields: topology diagnostics (vertices, edges, true_dangling).
 *
 * Coordinate convention:
 *   segments_original_px: endpoints in ORIGINAL image pixels.
 *   scale = processing_width / original_width
 *   proc_pixel = orig_pixel * scale
 *   world = (proc_pixel - imageCenter) / pixelsPerMeter_processing
 */

import { FURNITURE_CATALOG } from './furniture';

import { pointInPolygon } from './geometry';
import {
  makeCoordTransform,
  convertSegmentsToWorld,
  createWallsFromSegments,
  detectRooms,
  calculatePixelsPerMeter,
} from './planToEnvisioner';

// Always refit from the source box. Repeated edits must not compound scaling
// or change the user's decision to include/exclude a suggestion.
export function reviewFurnitureType(item, type, ppm) {
  const catalog = FURNITURE_CATALOG[type];
  if (!catalog || !item.sourceBox || !(ppm > 0) || !FURNITURE_CATALOG[item.type]) return item;
  const { width, height } = item.sourceBox;
  const scale = Math.sqrt(width * height / (catalog.footprintW * catalog.footprintD)) / ppm;
  return { ...item, type, color: catalog.color, scale: Math.max(.8, Math.min(1.5, scale)) };
}

/**
 * Adapt a successful ML service /convert response into review state.
 *
 * @param {object} serverResponse   — parsed JSON from /convert (schema 1.0 or 1.1)
 * @param {object} calibration      — { refLine, refLengthMeters } in original-image pixels
 * @param {string} runId            — browser-side run ID
 * @returns {{ walls, rooms, openings, diagData, xform }}
 */
export function adaptMlResponse(serverResponse, calibration, runId) {
  const r = serverResponse;
  const schemaVersion = r.schema_version ?? '1.0';

  // ---- Build coordinate transform ----
  const ppmResult = calculatePixelsPerMeter(calibration.refLine, calibration.refLengthMeters);
  if (ppmResult.error) throw new Error(`Calibration error: ${ppmResult.error}`);
  const ppmOriginal = ppmResult.pixelsPerMeter;

  const procW    = r.input.processing_width;
  const procH    = r.input.processing_height;
  const imgScale = r.input.scale;

  const xform = makeCoordTransform(ppmOriginal, procW, procH, imgScale);

  // ---- Convert server segments (original px) → processing px → world ----
  // Schema 1.1+: segments_original_px are graph-corrected (endpoint-clustered,
  //   T-junction split, intersection split). Use tight snap on client side.
  // Schema 1.0:  segments were legacy-merged only. Use wider snap.
  const rawSegList = r.segments_original_px ?? [];
  const procSegments = rawSegList.map((s) => ({
    x1: s.x1 * imgScale,
    y1: s.y1 * imgScale,
    x2: s.x2 * imgScale,
    y2: s.y2 * imgScale,
    houghAngle: s.orientation === 'H' ? 0 : s.orientation === 'V' ? 90 : null,
    length:     (s.length_px ?? 0) * imgScale,
  }));

  const worldSegs = convertSegmentsToWorld(procSegments, xform);

  // Snap tolerance: 0.15m for ML output.
  //
  // Hough operates on a 1px-wide Zhang-Suen skeleton (not mask edges), so there
  // is no wall-edge centroid offset. Endpoint imprecision comes from Hough
  // localization on the skeleton: server snap_px=10 handles drift in proc space;
  // back-projection at scale≈0.5 adds ≤1px rounding → ≤0.03m at typical PPM.
  // 0.15m matches the findClosedLoops default and is well above this.
  //
  // WARNING: _snapEndpoints uses a linear scan — snapping is order-dependent.
  //   Raising this value risks incorrectly merging endpoints of parallel adjacent
  //   walls that are closer than the tolerance (e.g., 0.2m-apart partitions).
  //   Do NOT raise above 0.15m without replacing _snapEndpoints with proper
  //   union-find clustering.
  const snapTol = 0.15;

  const walls = createWallsFromSegments(worldSegs, {
    thickness: 0.2,
    height:    2.8,
    color:     '#D9D4CB',
    material:  'plaster',
    snapTol,
    minLength: 0.2,
  }).map(wall => ({ ...wall, source: 'floor-plan-ml' }));

  // ---- Room detection ----
  const { rooms, loops } = detectRooms(walls, { minArea: 0.6, tolerance: snapTol, primitiveOnly: true });

  // --- Diagnostic: log endpoint connectivity before room detection ---
  if (import.meta.env.DEV) {
    const epMap = new Map();
    for (const w of walls) {
      for (const pt of [w.start, w.end]) {
        const k = `${pt.x},${pt.y}`;
        epMap.set(k, (epMap.get(k) || 0) + 1);
      }
    }
    const degHist = {};
    for (const v of epMap.values()) { degHist[v] = (degHist[v] || 0) + 1; }
    const dangling = [...epMap.values()].filter((v) => v === 1).length;
    const isolated = [...epMap.values()].filter((v) => v === 0).length;
    console.debug(
      `[mlAdapter] walls=${walls.length} vertices=${epMap.size} dangling=${dangling} ` +
      `isolated=${isolated} deg_hist=${JSON.stringify(degHist)} ` +
      `loops_found=${loops.length} rooms_after_filter=${rooms.length}`,
    );
    if (dangling === epMap.size * 2 / (walls.length || 1)) {
      console.warn('[mlAdapter] ALL endpoints are dangling — walls are disconnected!');
    }
    if (rooms.length === 0 && walls.length >= 3) {
      console.warn('[mlAdapter] 0 rooms detected despite ≥3 walls. ' +
        'Wall coordinate range: X=[' +
        Math.min(...walls.map((w) => Math.min(w.start.x, w.end.x))).toFixed(2) + ',' +
        Math.max(...walls.map((w) => Math.max(w.start.x, w.end.x))).toFixed(2) + '] ' +
        'Y=[' +
        Math.min(...walls.map((w) => Math.min(w.start.y, w.end.y))).toFixed(2) + ',' +
        Math.max(...walls.map((w) => Math.max(w.start.y, w.end.y))).toFixed(2) + ']m');
      console.warn('[mlAdapter] First 5 walls:', walls.slice(0, 5).map((w) =>
        `(${w.start.x},${w.start.y})→(${w.end.x},${w.end.y})`).join(' | '));
    }
  }

  const roomsWithLoops = rooms.map((room) => ({
    ...room,
    _loop: loops.find((l) => l.id === room.id),
  }));
  const roomNames = new Map();
  const unassigned = [];
  for (const label of r.room_labels ?? []) {
    if (!label.name || !Number.isFinite(label.cx) || !Number.isFinite(label.cy)) continue;
    const pt = xform.procToWorld(label.cx * imgScale, label.cy * imgScale);
    const owner = roomsWithLoops.filter(room => room._loop && pointInPolygon(pt, room._loop.points))
      .sort((a,b) => a._loop.area - b._loop.area)[0];
    if (!owner) {
      if (label.confidence >= .9) unassigned.push({pt, name:label.name});
      continue;
    }
    if (!roomNames.has(owner)) roomNames.set(owner, new Set());
    roomNames.get(owner).add(label.name);
  }
  for (const [room, names] of roomNames) room.name = [...names].join(' / ');

  // ---- Spatial opening candidates (schema 1.1+) ----
  const rawCandidates = r.opening_candidates ?? [];
  const openingCandidates = rawCandidates.map((c) => {
    // Candidates carry proc-pixel centroid/bbox; convert to world
    const centroidWorld = xform.procToWorld(c.centroid_proc_px.x, c.centroid_proc_px.y);
    // Short segments may have disappeared when the editor snapped endpoints.
    // Verify both ends rather than indexing the filtered wall array directly.
    const host = c.host;
    const segment = Number.isInteger(host?.wall_index) && r.segments_original_px?.[host.wall_index];
    let projection = null;
    if (segment && host.t > 0 && host.t < 1 && Number.isFinite(host.t)
        && Number.isFinite(host.width_orig_px) && host.width_orig_px > 0
        && ['x1','y1','x2','y2'].every((k,i) => segment[k] === host.segment_orig_px?.[i])) {
      const a = xform.procToWorld(segment.x1*imgScale,segment.y1*imgScale);
      const b = xform.procToWorld(segment.x2*imgScale,segment.y2*imgScale);
      const close = (p,q) => Math.hypot(p.x-q.x,p.y-q.y) <= snapTol;
      for (const wall of walls) {
        const forward = close(a,wall.start) && close(b,wall.end);
        if (forward || (close(b,wall.start) && close(a,wall.end))) {
          projection = {wallId:wall.id, t:forward ? host.t : 1-host.t, width:host.width_orig_px/ppmOriginal};
          break;
        }
      }
    }
    return {
      type:           c.type,
      projection,
      subtype:        c.subtype,
      centroidProc:   c.centroid_proc_px,
      centroidOrig:   c.centroid_orig_px,
      centroidWorld,
      bboxOrig:       c.bbox_orig_px,
      bboxWidthM:     c.bbox_orig_px ? (c.bbox_orig_px.x2 - c.bbox_orig_px.x1) / ppmOriginal : null,
      bboxDepthM:     c.bbox_orig_px ? (c.bbox_orig_px.y2 - c.bbox_orig_px.y1) / ppmOriginal : null,
      areaPx:         c.area_proc_px,
      evidence:       c.evidence,
      iconClass:      c.icon_class,
      // Grouping metadata (from group_opening_candidates)
      ambiguous:      c.ambiguous ?? false,
      ambiguousTypes: c.ambiguous_types ?? null,
      groupSize:      c.group_size ?? 1,
    };
  });

  // ---- Assign candidates to nearest host wall → produce openings ----
  const openings = _assignOpeningsToWalls(openingCandidates, walls);

  const furniture = (r.furniture_candidates ?? []).flatMap((item, i) => {
    const catalog = FURNITURE_CATALOG[item.type];
    if (!catalog || ![item.cx, item.cy, item.width, item.height, item.rotation].every(Number.isFinite)) return [];
    const turned = Math.round(item.rotation / 90) % 2 !== 0;
    const oriented = [item.local_width_px,item.local_depth_px].every(v => Number.isFinite(v) && v>0);
    const width = (oriented ? item.local_width_px : turned ? item.height : item.width) / ppmOriginal;
    const depth = (oriented ? item.local_depth_px : turned ? item.width : item.height) / ppmOriginal;
    // Very small marks and room-sized outlines can resemble beds in image space.
    // Use the user's calibration before offering these uncertain symbol matches.
    if (item.needs_review && item.type === 'bed') {
      const length = Math.max(width, depth);
      const breadth = Math.min(width, depth);
      if (length < 1.4 || length > 2.7 || breadth < .65 || breadth > 2.5) return [];
    }
    if (item.evidence === 'shared_sofa_back' &&
        (width < 1.2 || width > 4.2 || depth < .48 || depth > 1.6)) return [];
    return [{
      id: `furniture-ai-${i+1}`, type: item.type,
      sourceBox: { x: item.cx-item.width/2, y: item.cy-item.height/2, width: item.width, height: item.height },
      ...xform.procToWorld(item.cx * imgScale, item.cy * imgScale),
      rotation: item.rotation, color: catalog.color,
      needsReview: item.needs_review === true,
      scale: Math.max(0.8, Math.min(1.5, Math.sqrt(width * depth / (catalog.footprintW * catalog.footprintD)))),
    }];
  });

  const stairs = (r.stair_candidates ?? []).flatMap((item, i) => {
    if (![item.cx,item.cy,item.width,item.run,item.rotation,item.stepCount].every(Number.isFinite)) return [];
    const type = item.type ?? 'straight';
    if (!['straight', 'l_shape', 'u_shape', 'spiral'].includes(type)) return [];
    const [w,h] = item.rotation % 180 ? [item.run,item.width] : [item.width,item.run];
    return [{
      id: `stair-ai-${i+1}`, type, fromFloorId: 'floor-0',
      sourceBox: item.sourceBox ?? { x: item.cx-w/2, y: item.cy-h/2, width: w, height: h },
      // Parallel strokes also occur on roofs, wardrobes and hatch fills.
      // The straight-flight detector alone cannot confirm a walkable stair.
      needsReview: item.needs_review === true || (type === 'straight' && item.direction_verified !== true),
      ...xform.procToWorld(item.cx*imgScale,item.cy*imgScale),
      width: item.width/ppmOriginal, run: item.run/ppmOriginal, rotation: item.rotation,
      stepCount: item.stepCount,
      landingLength: item.landingLength > 0 ? item.landingLength/ppmOriginal : 1,
      ...(Number.isFinite(item.flightGap) ? { flightGap: item.flightGap/ppmOriginal } : {}),
      turnDirection: item.turnDirection === 'right' ? 'right' : 'left', color: '#8b6b45',
    }];
  });

  // ---- Dangling endpoint count ----
  // Prefer server graph_true_dangling (topology-aware degree-1 vertex count).
  // Fall back to raw endpoint counting from client walls.
  const serverDangling = r.counts?.graph_true_dangling ?? null;
  const epCount = new Map();
  for (const w of walls) {
    for (const pt of [w.start, w.end]) {
      const k = `${pt.x},${pt.y}`;
      epCount.set(k, (epCount.get(k) || 0) + 1);
    }
  }
  const clientDangling = [...epCount.values()].filter((v) => v === 1).length;

  // ---- Build diagData ----
  const diagData = {
    runId,
    provider:         r.provider,
    providerDetail:   `checkpoint: ${r.model_checkpoint} · schema ${schemaVersion}`,
    inputFile:        r.input.filename,
    inputDimensions:  `${r.input.original_width} × ${r.input.original_height} px`,
    processingDims:   `${procW} × ${procH} px (scale ${imgScale.toFixed(3)})`,
    calibration: {
      pixelsPerMeterOriginal: ppmOriginal.toFixed(2),
      pixelsPerMeterProc:     xform.ppm.toFixed(2),
      coordOrigin:            'image centre → world metres',
      yAxis:                  'image Y-down → editor Y-down',
    },
    timestamp: new Date().toISOString(),

    // Binary arrays not returned by server
    rawSegments:       null,
    mergedSegments:    procSegments,  // graph-corrected proc-px segments
    wallSegmentsWorld: worldSegs,
    xform,
    procWidth:  procW,
    procHeight: procH,
    wasRedPlan: false,

    counts: {
      colorMode:          'ml',
      normalizedDarkCanvas: r.input.dark_canvas_normalized === true,
      detailTiles: r.input.detail_tiles ?? 0,
      rawSegments:        r.counts.raw_hough_segments,
      rawH:               null,
      rawV:               null,
      rawD:               null,
      afterConsolidate:   null,
      mergedSegments:     r.counts.merged_segments,          // legacy merge count
      graphSegments:      r.counts.graph_segments ?? null,   // graph-corrected count
      mergedH:            r.counts.graph_h ?? r.counts.h_segments,
      mergedV:            r.counts.graph_v ?? r.counts.v_segments,
      mergedD:            r.counts.graph_d ?? r.counts.diagonal_segments,
      graphVertices:      r.counts.graph_vertices ?? null,
      graphEdges:         r.counts.graph_edges ?? null,
      walls:              walls.length,
      dangling:           serverDangling ?? clientDangling,
      rooms:              rooms.length,
      openings:           openings.length,
      furniture:          furniture.length,
      stairs:              stairs.length,
      openingCandidates:  openingCandidates.length,
      duration:           r.timings.total_ms,
      skeletonPixels:     r.counts.skeleton_pixels,
      wallPixels:         r.counts.wall_pixels,
      junctions:          r.counts.junction_local_maxima_thr03,
      roomsActive:        r.counts.room_classes_active,
    },

    serverWarnings:     r.warnings ?? [],
    serverLimitations:  r.limitations ?? [],
    openingCandidates,  // raw candidates exposed for Diagnostics panel
  };

  // Keep design ideas entirely separate from detector output and diagnostics.
  const layoutIdeas = [];
  if (!furniture.length && !stairs.length) {
    const sites = [...roomNames].map(([room,names]) => {
      const shape = room._loop.points;
      const x = shape.reduce((sum,p) => sum+p.x,0)/shape.length;
      const y = shape.reduce((sum,p) => sum+p.y,0)/shape.length;
      return {id:room.id,names,shape,x,y};
    });
    // A cropped sheet can leave a room open. Require walls on three
    // distinct sides of the printed label before suggesting a placement.
    for (const {pt:{x,y},name} of unassigned) {
      const sides = new Set();
      for (const {start:a,end:b} of walls) {
        if ((a.y-y)*(b.y-y)<=0 && Math.abs(a.x-b.x)<.2 && Math.abs(a.x-x)<6)
          sides.add(a.x<x ? 'left' : 'right');
        if ((a.x-x)*(b.x-x)<=0 && Math.abs(a.y-b.y)<.2 && Math.abs(a.y-y)<6)
          sides.add(a.y<y ? 'top' : 'bottom');
      }
      if (sides.size>=3) sites.push({id:'label-'+sites.length,names:[name],x,y});
    }
    const occupied = [];
    for (const {id,names,shape,x,y} of sites) {
      const type = [...names].map(name => ({
        Bedroom: 'bed', 'Master Bedroom': 'bed', 'Primary Bedroom': 'bed',
        'Living Room': 'sofa', 'Dining Area': 'table', 'Dining Room': 'table',
        Kitchen: 'kitchen_counter', Bathroom: 'sink', Bath: 'sink',
      })[name]).find(k => Object.hasOwn(FURNITURE_CATALOG, k));
      if (!type) continue;
      const {footprintW, footprintD, color} = FURNITURE_CATALOG[type];
      // Circumscribed circle gives a conservative clearance for either rotation.
      const radius = Math.hypot(footprintW, footprintD)/2;
      if (shape && !pointInPolygon({x,y},shape)) continue;
      if (occupied.some(p => Math.hypot(p.x-x,p.y-y)<radius+p.radius+.16)) continue;
      if (walls.some(({start:a,end:b}) => {
        const dx=b.x-a.x, dy=b.y-a.y;
        const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy || 1)));
        return Math.hypot(x-a.x-dx*t,y-a.y-dy*t)<radius+.16;
      })) continue;
      if (openingCandidates.some(({centroidWorld:p,type:k}) =>
        k==='door' && Math.hypot(p.x-x,p.y-y)<radius+.9)) continue;
      const center=xform.worldToProc(x,y);
      const width=footprintW*ppmOriginal, height=footprintD*ppmOriginal;
      if (center.x<radius*xform.ppm || center.y<radius*xform.ppm ||
          center.x+radius*xform.ppm>procW || center.y+radius*xform.ppm>procH) continue;
      occupied.push({x,y,radius});
      layoutIdeas.push({id: 'idea-'+id,type,x,y,rotation:0,scale:1,color,
        sourceBox:{x:center.x/imgScale-width/2,y:center.y/imgScale-height/2,width,height},
        needsReview:true,excluded:true,layoutIdea:true});
    }
  }
  return {
    walls,
    layoutIdeas,
    furniture,
    stairs,
    rooms: roomsWithLoops,
    openings,
    diagData,
    xform,
  };
}

// ---------------------------------------------------------------------------
// Opening assignment: map spatial candidates to nearest host wall
// ---------------------------------------------------------------------------

/**
 * Assign each opening candidate to its nearest host wall.
 * Only assigns if the candidate centroid projects within the wall's extent
 * and is within a reasonable perpendicular distance (1× wall thickness).
 *
 * Ambiguous candidates (door/window conflict from group_opening_candidates)
 * are preserved with type='ambiguous' so the reviewer can decide.
 * They are NOT auto-instantiated as either type.
 *
 * @param {Array} candidates — from adaptMlResponse
 * @param {Array} walls
 * @returns {Array} Envisioner opening objects with wallId, position, width, etc.
 */
export function _assignOpeningsToWalls(candidates, walls) {
  const openings = [];
  let doorCount = 0;
  let winCount  = 0;
  let ambigCount = 0;

  for (const cand of candidates) {
    const { cx, cy } = { cx: cand.centroidWorld.x, cy: cand.centroidWorld.y };

    let bestWall = null;
    let bestT    = -1;
    let bestDist = Infinity;

    for (const wall of walls) {
      if (cand.projection) {
        if (wall.id !== cand.projection.wallId) continue;
        bestWall = wall;
        bestT = cand.projection.t;
        break;
      }
      const ax = wall.start.x, ay = wall.start.y;
      const bx = wall.end.x,   by = wall.end.y;
      const dx = bx - ax, dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-8) continue;
      const alongX = Math.abs(dx) / Math.sqrt(lenSq);
      const alongY = Math.abs(dy) / Math.sqrt(lenSq);
      if (cand.bboxWidthM > 2.5*cand.bboxDepthM && alongX < 0.65) continue;
      if (cand.bboxDepthM > 2.5*cand.bboxWidthM && alongY < 0.65) continue;

      // Project centroid onto wall
      const t = ((cx - ax) * dx + (cy - ay) * dy) / lenSq;
      if (t < 0.02 || t > 0.98) continue;  // not within wall extent

      const projX = ax + t * dx;
      const projY = ay + t * dy;
      const dist  = Math.hypot(cx - projX, cy - projY);

      // Door swing masks may extend farther from the host than window masks.
      if (dist < (cand.type === 'window' ? 0.4 : 0.65) && dist < bestDist) {
        bestDist = dist;
        bestWall = wall;
        bestT    = t;
      }
    }

    if (!bestWall) continue;

    // Estimate width from bounding box in world space (rough; user can correct)
    // Use a sensible default based on type if bbox is degenerate
    const wallLen = Math.hypot(
      bestWall.end.x - bestWall.start.x,
      bestWall.end.y - bestWall.start.y,
    );
    const ux = Math.abs(bestWall.end.x - bestWall.start.x) / wallLen;
    const uy = Math.abs(bestWall.end.y - bestWall.start.y) / wallLen;
    const projectedWidth = cand.projection?.width ?? (cand.bboxWidthM * ux + cand.bboxDepthM * uy);
    if (cand.areaPx < 12 && projectedWidth < 0.25) continue;
    const isAmbiguous = cand.ambiguous === true;

    if (isAmbiguous) {
      // Preserve ambiguous candidates: do not auto-assign a type.
      // Mark for user review; include the conflicting types as metadata.
      ambigCount++;
      openings.push({
        id:            `ambig-ai-${ambigCount}`,
        type:          'ambiguous',
        wallId:        bestWall.id,
        position:      Math.round(bestT * 1000) / 1000,
        width:         Math.round(Math.min(1.0, wallLen * 0.4) * 100) / 100,
        height:        2.1,
        sillHeight:    0,
        isOpen:        false,
        _detected:     true,
        _evidence:     cand.evidence,
        _ambigTypes:   cand.ambiguousTypes ?? ['door', 'window'],
        _needsReview:  true,
      });
    } else {
      const defaultWidth = cand.type === 'door' ? 0.9 : 1.2;
      const passage = cand.evidence === 'opposed_jamb_passage' || cand.subtype === 'passage';
      const observedWidth = passage ? projectedWidth :
        projectedWidth >= 0.45 ? Math.min(projectedWidth, cand.type === 'door' ? 2.4 : 3.5) : defaultWidth;
      const width = Math.min(observedWidth, 2 * wallLen * Math.min(bestT, 1-bestT));

      if (cand.type === 'door') {
        doorCount++;
        openings.push({
          id:         `door-ai-${doorCount}`,
          type:       'door',
          wallId:     bestWall.id,
          position:   Math.round(bestT * 1000) / 1000,
          width:      Math.round(width * 100) / 100,
          height:     2.1,
          sillHeight: 0,
          isOpen:     passage,
          ...(passage && { passage: true }),
          _detected:  true,
          _evidence:  cand.evidence,
        });
      } else {
        winCount++;
        openings.push({
          id:         `window-ai-${winCount}`,
          type:       'window',
          wallId:     bestWall.id,
          position:   Math.round(bestT * 1000) / 1000,
          width:      Math.round(width * 100) / 100,
          height:     1.2,
          sillHeight: 0.9,
          isOpen:     false,
          _detected:  true,
          _evidence:  cand.evidence,
        });
      }
    }
  }

  const lengthByWall = new Map(walls.map(w => [
    w.id, Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y),
  ]));
  const kept = [];
  for (const opening of openings) {
    const duplicate = kept.find(other => {
      if (other.wallId !== opening.wallId) return false;
      const distance = Math.abs(other.position - opening.position) * lengthByWall.get(other.wallId);
      return distance <= 0.35 * Math.min(other.width, opening.width);
    });
    if (!duplicate) {
      kept.push(opening);
    } else if (duplicate.type !== opening.type) {
      duplicate._ambigTypes = [...new Set([
        ...(duplicate._ambigTypes ?? [duplicate.type]),
        ...(opening._ambigTypes ?? [opening.type]),
      ])];
      duplicate.type = 'ambiguous';
      duplicate._needsReview = true;
    }
  }
  return kept;
}
