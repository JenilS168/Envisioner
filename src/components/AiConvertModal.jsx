/**
 * AiConvertModal.jsx — Multi-step modal for AI Floor Plan → 3D conversion (v3).
 *
 * Providers:
 *  • Local ML   — sends image to local Python service (hg_furukawa_original).
 *                 Requires `python ml/server.py` running on localhost:7437.
 *  • Basic      — browser-only Hough pipeline (no server required).
 *
 * Provider identity is preserved in diagData and shown in Review + Diagnostics.
 * Switching provider before processing is explicit — no silent fallback.
 */

import React, {
  useState, useEffect, useRef, useCallback, useMemo,
} from 'react';
import './AiPlanReview.css';
import {
  X, Upload, CheckCircle, AlertTriangle, ChevronRight, ChevronLeft,
  ScanLine, BarChart2, Wifi, WifiOff, DoorOpen, RectangleHorizontal,
  Ban, Edit3, Home, RotateCw,
} from 'lucide-react';

import {
  loadImageFile,
  analyseColorMode,
  extractStructuralMask,
  removeSmallNoise,
  morphologicalClose,
  skeletonize,
} from '../utils/imageProcessing';
import {
  detectLineSegments,
  consolidateDoubleLines,
  mergeCollinearSegments,
  snapSegmentsToAxes,
} from '../utils/lineDetection';
import {
  calculatePixelsPerMeter,
  makeCoordTransform,
  convertSegmentsToWorld,
  createWallsFromSegments,
  detectRooms,
  detectOpenings,
  assembleReviewedProject,
} from '../utils/planToEnvisioner';
import { STAIR_CATALOG } from '../utils/stairs';
import { adaptMlResponse }  from '../utils/mlAdapter';
import { ML_ENDPOINTS, ML_IS_REMOTE, ML_SERVICE_BASE, PROVIDERS } from '../utils/mlConfig';
import AiConvertReviewCanvas from './AiConvertReviewCanvas';
import AiDiagnosticsPanel from './AiDiagnosticsPanel';

// ---------------------------------------------------------------------------
const STEPS = ['Upload', 'Scale', 'Process', 'Review'];
const MAX_FILE_SIZE = 15 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IS_HOSTED_ORIGIN =
  typeof window !== 'undefined' &&
  !['localhost', '127.0.0.1', ''].includes(window.location.hostname);

// ---------------------------------------------------------------------------
export default function AiConvertModal({ onClose, onGenerateProject, theme = 'dark' }) {
  const isLight = theme === 'light';
  const [step, setStep]               = useState(0);
  const [imageFile, setImageFile]     = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [imageMeta, setImageMeta]     = useState(null);   // { width, height } original
  const [uploadError, setUploadError] = useState('');

  // Provider selection — default to browser Basic on hosted frontends without a remote ML URL
  const [provider, setProvider]       = useState(
    !IS_HOSTED_ORIGIN || ML_IS_REMOTE ? PROVIDERS.LOCAL_ML : PROVIDERS.BASIC
  );
  // ML service health: null=unchecked, true=ready, false=unavailable
  const [mlHealth, setMlHealth]       = useState(null);
  const [mlHealthMsg, setMlHealthMsg] = useState('');
  // AbortController for the in-flight ML fetch (allows browser-side cancellation)
  const mlAbortRef = useRef(null);

  // Scale step
  const [refLine, setRefLine]         = useState(null);   // image-original pixels
  const [refLength, setRefLength]     = useState('');
  const [scaleError, setScaleError]   = useState('');

  // Processing
  const [processing, setProcessing]   = useState(false);
  const [processStage, setProcessStage] = useState('');
  const [processProgress, setProcessProgress] = useState(0);
  const [processError, setProcessError] = useState('');
  const cancelledRef = useRef(false);
  // runGenRef: incremented on each processing start; late results from
  // an older run are silently discarded if the generation token mismatches.
  const runGenRef = useRef(0);

  // Diagnostics state (preserved after processing; cleared on new upload)
  const [diagData, setDiagData]       = useState(null);
  const [showDiag, setShowDiag]       = useState(false);

  // Results
  const [reviewFurniture, setReviewFurniture] = useState([]);
  const [reviewWalls, setReviewWalls] = useState([]);
  const deletedRoomIds = useRef(new Set());
  const [reviewRooms, setReviewRooms] = useState([]);
  const [reviewOpenings, setReviewOpenings] = useState([]);
  const [selectedId, setSelectedId]   = useState(null);

  // xform for opening detection and diagnostics (stored after processing)
  const xformRef = useRef(null);

  // bump this to re-trigger the health check without changing provider
  const [mlHealthRetry, setMlHealthRetry] = useState(0);

  // ---- ML health check (runs when provider switches to LOCAL_ML or user retries) ----
  useEffect(() => {
    if (provider !== PROVIDERS.LOCAL_ML) { setMlHealth(null); return; }
    let cancelled = false;
    setMlHealth(null);
    setMlHealthMsg(
      ML_IS_REMOTE ? 'Waking Cloud ML server (up to ~20s on idle cold start)...' : 'Checking...'
    );
    fetch(ML_ENDPOINTS.health, { signal: AbortSignal.timeout(ML_IS_REMOTE ? 25000 : 4000) })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data.status === 'ready') {
          setMlHealth(true);
          setMlHealthMsg(`Ready · ${data.model ?? ''} · ${data.device ?? ''}`);
        } else {
          setMlHealth(false);
          setMlHealthMsg(data.error ?? 'Service returned unexpected status.');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setMlHealth(false);
        setMlHealthMsg(
          IS_HOSTED_ORIGIN && !ML_IS_REMOTE
            ? 'No cloud ML URL configured — switch to Browser Basic (runs in-browser)'
            : `ML service unavailable at ${ML_SERVICE_BASE}. Start ml/server.py or use Browser Basic.`
        );
      });
    return () => { cancelled = true; };
  }, [provider, mlHealthRetry]);

  // ---- Escape key ----
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape' && !processing) { if (showDiag) setShowDiag(false); else onClose?.(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, processing, showDiag]);

  // --------------------------------------------------------------------------
  // Step 1 — Upload
  // --------------------------------------------------------------------------
  function handleFileSelect(file) {
    setUploadError('');
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setUploadError('Unsupported file type. Use PNG, JPG, or WEBP.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setUploadError('File is too large (max 15 MB).');
      return;
    }
    setImageFile(file);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { setImageMeta({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.src = url;
    const reader = new FileReader();
    reader.onload = (ev) => setImagePreview(ev.target.result);
    reader.readAsDataURL(file);
    // Reset state from any previous run
    setDiagData(null);
    setReviewFurniture([]);
    setReviewWalls([]); setReviewRooms([]); setReviewOpenings([]);
    setRefLine(null); setRefLength('');
  }

  // --------------------------------------------------------------------------
  // Step 2 — Scale reference line
  // --------------------------------------------------------------------------
  const scaleContainerRef = useRef(null); // the wrapper div, not canvas
  const scaleCanvasRef    = useRef(null);
  const [drawing, setDrawing]     = useState(false);
  const [drawStart, setDrawStart] = useState(null);
  const [drawCurrent, setDrawCurrent] = useState(null);

  // Draw the reference line on the overlay canvas
  useEffect(() => {
    const canvas = scaleCanvasRef.current;
    if (!canvas) return;
    // Sync canvas pixel buffer to its DOM display size
    if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
      canvas.width  = canvas.clientWidth  || 400;
      canvas.height = canvas.clientHeight || 300;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const line = refLine || (drawStart && drawCurrent
      ? { x1: drawStart.x, y1: drawStart.y, x2: drawCurrent.x, y2: drawCurrent.y }
      : null);
    if (!line) return;

    // The canvas is sized to the *rendered* image dimensions (not original)
    // Coordinates stored in refLine are in ORIGINAL pixel space.
    // We need to map them through the letterbox transform to canvas space.
    const rendered = _getRenderedImageRect(scaleContainerRef.current, imageMeta);
    if (!rendered) return;

    function toCanvas(imgX, imgY) {
      return {
        x: rendered.left + (imgX / imageMeta.width)  * rendered.width,
        y: rendered.top  + (imgY / imageMeta.height) * rendered.height,
      };
    }

    const c1 = toCanvas(line.x1, line.y1);
    const c2 = toCanvas(line.x2, line.y2);

    const scaleColor = isLight ? '#0D9488' : '#2FC497';
    ctx.beginPath();
    ctx.moveTo(c1.x, c1.y);
    ctx.lineTo(c2.x, c2.y);
    ctx.strokeStyle = scaleColor;
    ctx.lineWidth   = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    [c1, c2].forEach(({ x, y }) => {
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = scaleColor;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isLight ? '#F7F6F2' : '#0D0F10';
      ctx.stroke();
    });
  }, [refLine, drawing, drawStart, drawCurrent, imageMeta, isLight]);

  /**
   * Convert a mouse event on the canvas to ORIGINAL image pixel coordinates.
   * Accounts for letterboxing / pillarboxing from object-fit:contain.
   */
  function getImagePoint(e) {
    const container = scaleContainerRef.current;
    if (!container || !imageMeta) return null;
    const rendered = _getRenderedImageRect(container, imageMeta);
    if (!rendered) return null;
    const rect = container.getBoundingClientRect();
    const cx   = e.clientX - rect.left;
    const cy   = e.clientY - rect.top;
    // Map from container coords to image coords
    const ix = (cx - rendered.left) / rendered.width  * imageMeta.width;
    const iy = (cy - rendered.top)  / rendered.height * imageMeta.height;
    return { x: Math.max(0, Math.min(imageMeta.width - 1, ix)), y: Math.max(0, Math.min(imageMeta.height - 1, iy)) };
  }

  function handleScaleMouseDown(e) {
    e.preventDefault();
    const pt = getImagePoint(e);
    if (!pt) return;
    setDrawing(true);
    setDrawStart(pt);
    setDrawCurrent(pt);
    setRefLine(null);
    setScaleError('');
  }
  function handleScaleMouseMove(e) {
    if (!drawing) return;
    const pt = getImagePoint(e);
    if (pt) setDrawCurrent(pt);
  }
  function handleScaleMouseUp(e) {
    if (!drawing || !drawStart) return;
    const pt = getImagePoint(e);
    if (!pt) return;
    setDrawing(false);
    setRefLine({ x1: drawStart.x, y1: drawStart.y, x2: pt.x, y2: pt.y });
    setDrawStart(null);
    setDrawCurrent(null);
  }

  const computedPixelsPerMeter = useMemo(() => {
    if (!refLine || !refLength) return null;
    const len = parseFloat(refLength);
    if (isNaN(len) || len <= 0) return null;
    return calculatePixelsPerMeter(refLine, len);
  }, [refLine, refLength]);

  // --------------------------------------------------------------------------
  // Step 3 — Processing pipeline (routes to ML or Basic based on provider)
  // --------------------------------------------------------------------------
  async function runProcessing() {
    if (!imageFile) return;
    setProcessing(true);
    setProcessError('');
    setDiagData(null);
    cancelledRef.current = false;
    const t0 = Date.now();

    // Capture generation token so late async results from a superseded run
    // cannot overwrite state from a newer run.
    const myGen = ++runGenRef.current;
    const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const ppmOriginal = computedPixelsPerMeter?.pixelsPerMeter;
    if (!ppmOriginal) {
      setProcessError('Invalid scale. Go back and redraw the reference line.');
      setProcessing(false);
      return;
    }

    try {
      if (provider === PROVIDERS.LOCAL_ML) {
        await runMlProcessing({ myGen, runId, ppmOriginal, t0 });
      } else {
        await runBasicProcessing({ myGen, runId, ppmOriginal, t0 });
      }
    } catch (err) {
      console.error('[AI Convert] Processing error:', err);
      setProcessError(
        `Processing failed: ${err.message || 'Unknown error'}. ` +
        (provider === PROVIDERS.LOCAL_ML
          ? `Check ML service (${ML_SERVICE_BASE}) or switch to Browser Basic.`
          : 'Check the diagnostics panel for details.')
      );
    } finally {
      setProcessing(false);
    }
  }

  // --------------------------------------------------------------------------
  // Local ML path
  // --------------------------------------------------------------------------
  async function runMlProcessing({ myGen, runId, ppmOriginal, t0 }) {
    setProcessStage('Sending image to ML service...'); setProcessProgress(10);
    await _yield();
    if (cancelledRef.current) return;

    // Build multipart form with the actual current file
    const formData = new FormData();
    formData.append('image', imageFile, imageFile.name);

    // Create an AbortController so Back button can cancel the fetch
    const controller = new AbortController();
    mlAbortRef.current = controller;

    setProcessStage('Running ML inference...'); setProcessProgress(30);
    let serverJson;
    try {
      const resp = await fetch(ML_ENDPOINTS.convert, {
        method: 'POST',
        body:   formData,
        signal: controller.signal,
      });
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(errBody.error ?? `HTTP ${resp.status}`);
      }
      serverJson = await resp.json();
    } finally {
      mlAbortRef.current = null;
    }

    if (cancelledRef.current || runGenRef.current !== myGen) return;

    setProcessStage('Adapting ML results...'); setProcessProgress(70);
    await _yield();

    const calibration = { refLine, refLengthMeters: parseFloat(refLength) };
    const { walls, rooms, openings, furniture, stairs, diagData, xform } = adaptMlResponse(
      serverJson, calibration, runId
    );
    xformRef.current = xform;

    if (runGenRef.current !== myGen) return;

    setProcessStage('Complete'); setProcessProgress(100);
    await _yield();

    setReviewFurniture([...furniture, ...stairs].map(item => ({ ...item, excluded: !!item.needsReview })));
    setDiagData(diagData);
    setReviewWalls(walls.map((w) => ({ ...w })));
    deletedRoomIds.current.clear();
    setReviewRooms(rooms.map((r) => ({ ...r })));
    setReviewOpenings(openings.map((o) => ({ ...o })));
    setStep(3);
  }

  // --------------------------------------------------------------------------
  // Basic (browser heuristic) path — preserved exactly, provider labelled
  // --------------------------------------------------------------------------
  async function runBasicProcessing({ myGen, runId, ppmOriginal, t0 }) {
    try {
      // Stage 1: Load + resize image
      setProcessStage('Loading image...'); setProcessProgress(5);
      await _yield();
      if (cancelledRef.current) return;

      const loaded = await loadImageFile(imageFile, 1600);
      const { imageData, width: procW, height: procH, scale: imgScale } = loaded;

      if (cancelledRef.current) return;

      // Build the single coordinate transform for this run
      const xform = makeCoordTransform(ppmOriginal, procW, procH, imgScale);
      xformRef.current = xform;

      // Stage 2: Colour analysis + structural mask
      setProcessStage('Analysing colours...'); setProcessProgress(12);
      await _yield();

      const colorInfo = analyseColorMode(imageData);
      const rawMask   = extractStructuralMask(imageData, colorInfo.mode);

      // Stage 3: Noise removal
      setProcessStage('Removing noise...'); setProcessProgress(25);
      await _yield();
      if (cancelledRef.current) return;

      // minSizePx: at least 1% of the smaller image dimension (scales with resolution)
      const minBlob   = Math.max(8, Math.round(Math.min(procW, procH) * 0.004));
      const maskClean = removeSmallNoise(rawMask, procW, procH, minBlob);

      // Stage 4: Morphological close (fill small gaps in wall lines)
      setProcessStage('Filling gaps...'); setProcessProgress(35);
      await _yield();
      const maskClosed = morphologicalClose(maskClean, procW, procH, 1);

      // Stage 5: Skeletonize
      setProcessStage('Thinning structures...'); setProcessProgress(48);
      await _yield();
      if (cancelledRef.current) return;
      const skeleton = skeletonize(maskClosed, procW, procH);

      // Stage 6: Hough line detection
      setProcessStage('Detecting line segments...'); setProcessProgress(58);
      await _yield();
      if (cancelledRef.current) return;

      // Vote threshold: proportional to ppm in processing space (longer walls → more votes)
      // A wall of 0.5m at ppm_proc pixels should exceed threshold.
      const ppmProc = xform.ppm;
      const voteThreshold    = Math.max(20, Math.round(ppmProc * 0.3));
      const minSegmentLength = Math.max(10, Math.round(ppmProc * 0.15));
      const maxGap           = Math.max(5,  Math.round(ppmProc * 0.04));

      const rawSegments = detectLineSegments(skeleton, procW, procH, {
        thetaResolution:  1,
        rhoResolution:    1,
        voteThreshold,
        minSegmentLength,
        maxGap,
        scanBand: 2,
      });

      // Stage 7: Double-line consolidation (replace wall-edges with centrelines)
      setProcessStage('Consolidating walls...'); setProcessProgress(68);
      await _yield();
      if (cancelledRef.current) return;

      // Thickness range in pixels (processing space)
      const minThickPx = Math.max(4,  Math.round(ppmProc * 0.05)); // ~5cm
      const maxThickPx = Math.min(60, Math.round(ppmProc * 0.45)); // ~45cm

      const consolidated = consolidateDoubleLines(rawSegments, {
        minThicknessPx: minThickPx,
        maxThicknessPx: maxThickPx,
        angleTolDeg:    4,
        overlapFrac:    0.35,
      });

      // Stage 8: Merge collinear segments
      setProcessStage('Merging segments...'); setProcessProgress(76);
      await _yield();

      const distTol  = Math.max(4, Math.round(ppmProc * 0.03));
      const gapTol   = Math.max(8, Math.round(ppmProc * 0.06));

      let merged = mergeCollinearSegments(consolidated, {
        angleTolerance:    3,
        distanceTolerance: distTol,
        gapTolerance:      gapTol,
      });
      merged = snapSegmentsToAxes(merged, 8);

      // Stage 9: Convert to world space + create walls
      setProcessStage('Building wall graph...'); setProcessProgress(84);
      await _yield();
      if (cancelledRef.current) return;

      const worldSegs = convertSegmentsToWorld(merged, xform);
      const walls     = createWallsFromSegments(worldSegs, {
        thickness: 0.2,
        height:    2.8,
        color:     '#D9D4CB',
        material:  'plaster',
        snapTol:   0.12,
        minLength: 0.2,
      });

      // Count dangling endpoints for diagnostics
      const epCount = new Map();
      for (const w of walls) {
        [[w.start.x, w.start.y], [w.end.x, w.end.y]].forEach(([x, y]) => {
          const k = `${x},${y}`;
          epCount.set(k, (epCount.get(k) || 0) + 1);
        });
      }
      const dangling = [...epCount.values()].filter((v) => v === 1).length;

      // Stage 10: Room detection
      setProcessStage('Detecting rooms...'); setProcessProgress(90);
      await _yield();
      if (cancelledRef.current) return;

      const { rooms, loops } = detectRooms(walls, { minArea: 0.6 });
      const roomsWithLoops = rooms.map((r) => ({
        ...r,
        _loop: loops.find((l) => l.id === r.id),
      }));

      // Stage 11: Opening detection
      setProcessStage('Detecting openings...'); setProcessProgress(96);
      await _yield();

      const openings = detectOpenings(walls, loops, skeleton, procW, procH, xform);

      // Done
      setProcessStage('Complete'); setProcessProgress(100);
      await _yield();

      // Guard: if this run was superseded by a newer one, discard results silently.
      if (runGenRef.current !== myGen) return;

      // Per-stage orientation counts (H = within 10° of horizontal, V = within 10° of vertical)
      function orientationCounts(segs) {
        let h = 0, v = 0, d = 0;
        for (const s of segs) {
          const angle = s.houghAngle ?? (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180 / Math.PI);
          const norm  = ((angle % 180) + 180) % 180;
          if (norm <= 10 || norm >= 170) h++;
          else if (Math.abs(norm - 90) <= 10) v++;
          else d++;
        }
        return { h, v, d };
      }
      const rawOrient    = orientationCounts(rawSegments);
      const mergedOrient = orientationCounts(merged);

      // Coordinate bounds of merged segments (processing pixels)
      const mergedBounds = merged.length ? {
        x: [Math.min(...merged.map((s) => Math.min(s.x1, s.x2))), Math.max(...merged.map((s) => Math.max(s.x1, s.x2)))],
        y: [Math.min(...merged.map((s) => Math.min(s.y1, s.y2))), Math.max(...merged.map((s) => Math.max(s.y1, s.y2)))],
      } : null;

      // Build diagnostics payload
      const diag = {
        // Run identity — answers "what image, what pipeline, when"
        runId,
        provider:          'Basic (Browser Heuristics)',
        providerDetail:    'imageProcessing.js + lineDetection.js + planToEnvisioner.js',
        inputFile:         imageFile.name,
        inputDimensions:   imageMeta ? `${imageMeta.width} × ${imageMeta.height} px` : '?',
        processingDims:    `${procW} × ${procH} px (scale ${loaded.scale.toFixed(3)})`,
        calibration: {
          pixelsPerMeterOriginal: ppmOriginal.toFixed(2),
          pixelsPerMeterProc:     xform.ppm.toFixed(2),
          coordOrigin:            'image centre → world metres',
          yAxis:                  'image Y-down → editor Y-down',
        },
        timestamp:         new Date().toISOString(),

        // Image data for stage thumbnails
        originalImageData: imageData,
        mask:              rawMask,
        maskCleaned:       maskClean,
        skeleton,
        rawSegments,
        mergedSegments:    merged,
        wallSegmentsWorld: worldSegs,
        xform,
        procWidth:  procW,
        procHeight: procH,
        wasRedPlan: colorInfo.mode === 'red',

        counts: {
          colorMode:        colorInfo.mode,
          rawSegments:      rawSegments.length,
          rawH:             rawOrient.h,
          rawV:             rawOrient.v,
          rawD:             rawOrient.d,
          afterConsolidate: consolidated.length,
          mergedSegments:   merged.length,
          mergedH:          mergedOrient.h,
          mergedV:          mergedOrient.v,
          mergedD:          mergedOrient.d,
          mergedBounds,
          walls:            walls.length,
          dangling,
          rooms:            rooms.length,
          openings:         openings.length,
          duration:         Date.now() - t0,
        },
      };
      setDiagData(diag);

      // Commit to review state
      setReviewWalls(walls.map((w) => ({ ...w })));
      setReviewFurniture([]);
      deletedRoomIds.current.clear();
      setReviewRooms(roomsWithLoops.map((r) => ({ ...r })));
      setReviewOpenings(openings.map((o) => ({ ...o })));

      setStep(3);
    } catch (err) {
      console.error('[AI Convert] Processing error:', err);
      setProcessError(
        `Processing failed: ${err.message || 'Unknown error'}. Check the diagnostics panel for details.`
      );
    } finally {
      setProcessing(false);
    }
  }

  async function _yield() { return new Promise((r) => setTimeout(r, 0)); }

  // --------------------------------------------------------------------------
  // Review corrections
  // --------------------------------------------------------------------------
  function handleToggleWall(wallId) {
    setReviewWalls((prev) => prev.map((w) => w.id === wallId ? { ...w, _disabled: !w._disabled } : w));
  }
  function handleChangeOpening(id, newType) {
    setReviewOpenings((prev) => prev.map((o) => o.id === id ? { ...o, type: newType } : o));
  }
  function handleRenameRoom(roomId, name) {
    setReviewRooms((prev) => prev.map((r) => r.id === roomId ? { ...r, name } : r));
  }
  function handleDeleteRoom(roomId) {
    deletedRoomIds.current.add(roomId);
    setReviewRooms((prev) => prev.filter((r) => r.id !== roomId));
    if (selectedId === roomId) setSelectedId(null);
  }

  const selectedWall    = reviewWalls.find((w) => w.id === selectedId);
  const selectedOpening = reviewOpenings.find((o) => o.id === selectedId);
  const selectedRoom    = reviewRooms.find((r) => r.id === selectedId);

  // --------------------------------------------------------------------------
  // Confirm & generate
  // --------------------------------------------------------------------------
  function handleConfirmGenerate() {
    const { design, projectName } = assembleReviewedProject(
      reviewWalls, reviewRooms, reviewOpenings, reviewFurniture, deletedRoomIds.current,
      diagData?.counts?.colorMode === 'ml'
    );
    onGenerateProject?.({ design, projectName });
  }

  // --------------------------------------------------------------------------
  // Navigation
  // --------------------------------------------------------------------------
  function canGoNext() {
    if (step === 0) return !!imageFile;
    if (step === 1) {
      if (!refLine || !(parseFloat(refLength) > 0) || computedPixelsPerMeter?.error) return false;
      // Block processing if Local ML is chosen but the service isn't ready
      if (provider === PROVIDERS.LOCAL_ML && mlHealth !== true) return false;
      return true;
    }
    if (step === 2) return !processing;
    return true;
  }

  function handleNext() {
    if (step === 0) { setStep(1); return; }
    if (step === 1) {
      const result = computedPixelsPerMeter;
      if (result?.error) { setScaleError(result.error); return; }
      if (!result?.pixelsPerMeter) { setScaleError('Enter a reference length.'); return; }
      setStep(2);
      setTimeout(() => runProcessing(), 50);
      return;
    }
    if (step === 3) { handleConfirmGenerate(); return; }
  }

  function handleBack() {
    if (step === 2 && processing) {
      cancelledRef.current = true;
      mlAbortRef.current?.abort();
      mlAbortRef.current = null;
      setProcessing(false);
    }
    setStep((s) => Math.max(0, s - 1));
  }

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------
  return (
    <div className="ai-modal-backdrop" onClick={(e) => { if (!processing && e.target === e.currentTarget) onClose?.(); }}>
      <div className="ai-modal" role="dialog" aria-modal="true" aria-label="AI Floor Plan Converter">

        {/* Header */}
        <div className="ai-modal-header">
          <div className="ai-modal-title">
            <ScanLine size={17} style={{ color: 'var(--accent-primary)' }} />
            <span>AI Floor Plan Converter</span>
            <span className="ai-exp-tag">EXPERIMENTAL</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {diagData && (
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setShowDiag((v) => !v)}
                title="View diagnostics"
              >
                <BarChart2 size={13} /> Diagnostics
              </button>
            )}
            <button className="btn btn-icon btn-sm" onClick={onClose} disabled={processing} aria-label="Close modal">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Step indicator */}
        <div className="ai-step-bar">
          {STEPS.map((label, i) => (
            <div key={label} className={`ai-step-item ${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`}>
              <div className="ai-step-circle">
                {i < step ? <CheckCircle size={12} /> : <span>{i + 1}</span>}
              </div>
              <span className="ai-step-label">{label}</span>
              {i < STEPS.length - 1 && <div className="ai-step-connector" />}
            </div>
          ))}
        </div>

        {/* Diagnostics overlay */}
        {showDiag && diagData && (
          <AiDiagnosticsPanel diag={diagData} theme={theme} onClose={() => setShowDiag(false)} />
        )}

        {/* Body */}
        {!showDiag && (
          <div className="ai-modal-body">
            {step === 0 && (
              <UploadStep
                imageFile={imageFile}
                imagePreview={imagePreview}
                imageMeta={imageMeta}
                error={uploadError}
                onFileSelect={handleFileSelect}
                provider={provider}
                onSetProvider={setProvider}
                mlHealth={mlHealth}
                mlHealthMsg={mlHealthMsg}
                onRetryHealth={() => setMlHealthRetry((n) => n + 1)}
              />
            )}
            {step === 1 && (
              <ScaleStep
                imagePreview={imagePreview}
                imageMeta={imageMeta}
                refLine={refLine}
                refLength={refLength}
                onRefLengthChange={setRefLength}
                computedScale={computedPixelsPerMeter}
                scaleContainerRef={scaleContainerRef}
                scaleCanvasRef={scaleCanvasRef}
                onMouseDown={handleScaleMouseDown}
                onMouseMove={handleScaleMouseMove}
                onMouseUp={handleScaleMouseUp}
                error={scaleError}
              />
            )}
            {step === 2 && (
              <ProcessStep
                stage={processStage}
                progress={processProgress}
                error={processError}
                processing={processing}
              />
            )}
            {step === 3 && (
              <ReviewStep
                imagePreview={imagePreview}
                reviewFurniture={reviewFurniture}
                onToggleFurniture={(id) => setReviewFurniture(items => items.map(item =>
                  item.id === id ? { ...item, excluded: !item.excluded } : item))}
                reviewWalls={reviewWalls}
                reviewRooms={reviewRooms}
                reviewOpenings={reviewOpenings}
                selectedId={selectedId}
                onSelect={setSelectedId}
                selectedWall={selectedWall}
                selectedOpening={selectedOpening}
                selectedRoom={selectedRoom}
                onToggleWall={handleToggleWall}
                onChangeOpening={handleChangeOpening}
                onRenameRoom={handleRenameRoom}
                onDeleteRoom={handleDeleteRoom}
                diagData={diagData}
                onShowDiag={() => setShowDiag(true)}
                theme={theme}
              />
            )}
          </div>
        )}

        {/* Footer */}
        {!showDiag && (
          <div className="ai-modal-footer">
            <button
              className="btn btn-secondary btn-sm"
              onClick={handleBack}
              disabled={step === 0}
            >
              <ChevronLeft size={14} /> Back
            </button>

            <div className="ai-footer-info">
              {step === 3 && (
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {reviewWalls.filter((w) => !w._disabled).length} walls ·{' '}
                  {reviewRooms.length} rooms ·{' '}
                  {reviewOpenings.filter((o) => o.type !== 'ignore').length} openings
                  {diagData?.counts?.rooms === 0 && (
                    <span className="ai-footer-warn">
                      <AlertTriangle size={12} /> No closed rooms — check diagnostics
                    </span>
                  )}
                </span>
              )}
            </div>

            {step < 3 && step !== 2 && (
              <button
                className="btn btn-accent btn-sm"
                onClick={handleNext}
                disabled={!canGoNext() || processing}
              >
                {step === 1 ? 'Process' : 'Next'}
                <ChevronRight size={14} />
              </button>
            )}
            {step === 2 && !processing && processError && (
              <button className="btn btn-secondary btn-sm" onClick={() => { setProcessError(''); setStep(1); }}>
                <ChevronLeft size={13} /> Adjust Scale
              </button>
            )}
            {step === 3 && (
              <button className="btn btn-accent btn-sm" onClick={handleConfirmGenerate}>
                <CheckCircle size={14} /> Confirm & Generate 3D
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function UploadStep({ imageFile, imagePreview, imageMeta, error, onFileSelect,
  provider, onSetProvider, mlHealth, mlHealthMsg, onRetryHealth }) {
  const inputRef = useRef(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const lowRes = imageMeta && (imageMeta.width < 600 || imageMeta.height < 600);

  return (
    <div className="ai-step-content">
      <p className="ai-step-desc">
        Upload a 2D architectural floor plan image. Colour plans (red walls) and monochrome scans both work.
      </p>

      {/* Provider selector */}
      <div className="ai-provider-bar">
        <span className="ai-provider-label">Provider:</span>
        <button
          className={`ai-provider-btn ${provider === PROVIDERS.LOCAL_ML ? 'active' : ''}`}
          onClick={() => onSetProvider(PROVIDERS.LOCAL_ML)}
          title={ML_IS_REMOTE ? `Hosted AI inference (${ML_SERVICE_BASE})` : 'Run the CubiCasa5K ML model locally (requires python ml/server.py)'}
        >
          {mlHealth === true
            ? <Wifi size={12} style={{ color: 'var(--accent-primary)' }} />
            : mlHealth === false
              ? <WifiOff size={12} style={{ color: 'var(--accent-warning)' }} />
              : <Wifi size={12} style={{ opacity: 0.4 }} />
          }
          {' '}{ML_IS_REMOTE ? 'Cloud ML' : 'Local ML'}
        </button>
        <button
          className={`ai-provider-btn ${provider === PROVIDERS.BASIC ? 'active' : ''}`}
          onClick={() => onSetProvider(PROVIDERS.BASIC)}
          title="Browser-only Hough pipeline — no server required"
        >
          Basic / Experimental
        </button>
        {provider === PROVIDERS.LOCAL_ML && (
          <span className={`ai-provider-status ${mlHealth === true ? 'ready' : mlHealth === false ? 'error' : 'checking'}`}>
            {mlHealth === false && (
              <>
                <button className="ai-provider-retry" onClick={onRetryHealth} title="Retry health check">
                  <RotateCw size={12} />
                </button>
                <button
                  type="button"
                  className="btn btn-accent-soft btn-xs"
                  onClick={() => onSetProvider(PROVIDERS.BASIC)}
                  style={{ marginLeft: '6px', marginRight: '6px', padding: '2px 8px', fontSize: '0.7rem' }}
                >
                  Use Browser Basic
                </button>
              </>
            )}
            {mlHealthMsg || ''}
          </span>
        )}
      </div>

      {!imagePreview ? (
        <div
          className={`ai-dropzone ${isDragOver ? 'dragover' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setIsDragOver(false); onFileSelect(e.dataTransfer.files[0]); }}
          role="button" tabIndex={0}
          aria-label="Upload floor plan image"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
        >
          <Upload size={32} style={{ color: 'var(--accent-primary)', marginBottom: 12 }} />
          <p style={{ fontWeight: 600, marginBottom: 4 }}>Drop image here or click to browse</p>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>PNG, JPG, WEBP · Max 15 MB</p>
        </div>
      ) : (
        <div className="ai-preview-area">
          <img src={imagePreview} alt="Floor plan preview" className="ai-preview-img" />
          <div className="ai-preview-info">
            <span className="ai-preview-chip">{imageMeta?.width} × {imageMeta?.height} px</span>
            <span className="ai-preview-chip">{imageFile?.name}</span>
            <button className="btn btn-secondary btn-sm" onClick={() => inputRef.current?.click()} style={{ marginLeft: 'auto' }}>
              Change
            </button>
          </div>
          {lowRes && (
            <div className="ai-warning-banner">
              <AlertTriangle size={14} /> Low-resolution image may reduce detection accuracy.
            </div>
          )}
        </div>
      )}

      {error && <div className="ai-error-banner"><AlertTriangle size={14} /> {error}</div>}

      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => onFileSelect(e.target.files[0])}
        aria-label="File input"
      />

      <div className="ai-tips">
        <p className="ai-tips-title">Tips for best results:</p>
        <ul>
          <li>Use a clean, printed or CAD-generated floor plan</li>
          <li>Colour plans (red walls on white) work better than greyscale scans</li>
          <li>Higher resolution (&gt;1000px) gives more accurate detection</li>
          <li>Avoid photos of screens or very low-contrast scans</li>
        </ul>
      </div>
    </div>
  );
}

function ScaleStep({
  imagePreview, imageMeta, refLine, refLength, onRefLengthChange,
  computedScale, scaleContainerRef, scaleCanvasRef,
  onMouseDown, onMouseMove, onMouseUp, error,
}) {
  const lineLength = refLine
    ? Math.round(Math.hypot(refLine.x2 - refLine.x1, refLine.y2 - refLine.y1))
    : 0;

  return (
    <div className="ai-step-content">
      <p className="ai-step-desc">
        Draw a line along a known wall or labelled dimension. Enter its real-world length in metres.
      </p>

      <div className="ai-scale-area">
        <div
          className="ai-scale-img-wrapper"
          ref={scaleContainerRef}
          style={{ position: 'relative', cursor: 'crosshair' }}
        >
          <img src={imagePreview} alt="Reference" className="ai-scale-img" draggable={false} />
          <canvas
            ref={scaleCanvasRef}
            className="ai-scale-canvas"
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            aria-label="Draw reference line"
          />
          <div className="ai-scale-hint">Click and drag to draw a reference line</div>
        </div>
      </div>

      <div className="ai-scale-controls">
        <div className="form-group" style={{ flex: 1 }}>
          <label className="form-label" htmlFor="ai-ref-length">Reference length (metres)</label>
          <input
            id="ai-ref-length"
            type="number"
            className="ai-text-input"
            value={refLength}
            onChange={(e) => onRefLengthChange(e.target.value)}
            placeholder="e.g. 4.2"
            min="0.1"
            step="0.1"
          />
        </div>
        <div className="ai-scale-badge">
          {computedScale?.pixelsPerMeter
            ? `1 m = ${computedScale.pixelsPerMeter.toFixed(1)} px`
            : refLine
              ? `Line: ${lineLength} px`
              : 'Draw a line →'}
        </div>
      </div>

      {(error || computedScale?.error) && (
        <div className="ai-error-banner">
          <AlertTriangle size={14} /> {error || computedScale?.error}
        </div>
      )}

      <p className="ai-step-helper">
        Draw along a wall whose length you know from the plan labels (e.g. "13'-0"" = 3.96 m).
      </p>
    </div>
  );
}

function ProcessStep({ stage, progress, error, processing }) {
  const stages = [
    'Loading image...',
    'Analysing colours...',
    'Removing noise...',
    'Filling gaps...',
    'Thinning structures...',
    'Detecting line segments...',
    'Consolidating walls...',
    'Merging segments...',
    'Building wall graph...',
    'Detecting rooms...',
    'Detecting openings...',
    'Complete',
  ];

  return (
    <div className="ai-step-content ai-process-step">
      {error ? (
        <div className="ai-error-large">
          <AlertTriangle size={32} style={{ color: 'var(--accent-warning)' }} />
          <p>{error}</p>
        </div>
      ) : (
        <>
          <div className="ai-spinner-wrap">
            {processing
              ? <div className="ai-spinner" aria-label="Processing" />
              : <CheckCircle size={48} style={{ color: 'var(--accent-primary)' }} />
            }
          </div>
          <p className="ai-process-stage">{stage || 'Starting...'}</p>
          <div className="ai-progress-bar-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="ai-progress-bar-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="ai-process-checklist">
            {stages.map((s) => {
              const stageIdx = stages.indexOf(stage);
              const thisIdx  = stages.indexOf(s);
              const done     = thisIdx < stageIdx || progress === 100;
              const active   = s === stage;
              return (
                <div key={s} className={`ai-check-item ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
                  <span className="ai-check-dot" />
                  <span>{s}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function ReviewStep({
  imagePreview, reviewWalls, reviewRooms, reviewOpenings, reviewFurniture, onToggleFurniture,
  selectedId, onSelect,
  selectedWall, selectedOpening, selectedRoom,
  onToggleWall, onChangeOpening, onRenameRoom, onDeleteRoom,
  diagData, onShowDiag, theme = 'dark',
}) {
  const [renamingRoom, setRenamingRoom] = useState(null);
  const [renameValue, setRenameValue]   = useState('');
  const [locatedId, setLocatedId] = useState(null);
  const sourcePreview = useRef(null);
  const [imageSize, setImageSize] = useState(null);
  const located = reviewFurniture.find(item => item.id === locatedId);
  const noRooms = !reviewRooms || reviewRooms.length === 0;

  function startRename(room) { setRenamingRoom(room.id); setRenameValue(room.name); }
  function commitRename(id)  { onRenameRoom?.(id, renameValue || 'Room'); setRenamingRoom(null); }

  return (
    <div className="ai-review-layout">
      {/* Left: original image */}
      <div className="ai-review-pane">
        <div className="ai-review-pane-label">Original Plan</div>
        <div className="ai-source-preview" ref={sourcePreview}>
          <img src={imagePreview} alt="Original floor plan" className="ai-review-img"
            onLoad={({ currentTarget: img }) => setImageSize([img.naturalWidth, img.naturalHeight])} />
          {located?.sourceBox && imageSize && (
            <svg viewBox={`0 0 ${imageSize.join(' ')}`} aria-label={`Location of ${located.type} on original plan`}>
              <rect {...located.sourceBox} fill="none" stroke="black" strokeWidth="5" vectorEffect="non-scaling-stroke" />
              <rect {...located.sourceBox} fill="none" stroke="#ffce48" strokeWidth="3" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </div>
        {diagData && (
          <button
            type="button"
            className="btn btn-secondary btn-xs ai-pane-diag-btn"
            onClick={onShowDiag}
          >
            <BarChart2 size={12} /> View Diagnostics
          </button>
        )}
      </div>

      {/* Middle: detected wireframe */}
      <div className="ai-review-pane">
        <div className="ai-review-pane-label">
          Detected Geometry
          {diagData?.provider && (
            <span style={{ marginLeft: 8, fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 400 }}>
              — {diagData.provider}
            </span>
          )}
        </div>
        {noRooms && (
          <div className="ai-warning-banner" style={{ margin: '0 0 6px' }}>
            <AlertTriangle size={13} /> No closed rooms detected. Use diagnostics to find disconnected walls.
          </div>
        )}
        <div className="ai-review-canvas-wrap">
          <AiConvertReviewCanvas
            furniture={reviewFurniture.filter(item => !item.excluded || item.needsReview)}
            walls={reviewWalls}
            rooms={reviewRooms}
            openings={reviewOpenings.filter(opening =>
              reviewWalls.some(wall => wall.id === opening.wallId && !wall._disabled))}
            selectedId={selectedId}
            onSelect={onSelect}
            onToggleWall={onToggleWall}
            onChangeOpening={onChangeOpening}
            onRenameRoom={onRenameRoom}
            onDeleteRoom={onDeleteRoom}
            theme={theme}
          />
        </div>
      </div>

      {/* Inspector */}
      <div className="ai-inspector">
        {reviewFurniture.length > 0 && (
          <fieldset>
            <legend>Import furniture and stairs</legend>
            {reviewFurniture.map((item, index) => (
              <div key={item.id} className="ai-symbol-row" onFocus={() => setLocatedId(item.id)}
                onMouseEnter={() => setLocatedId(item.id)}>
                <label><input type="checkbox" checked={!item.excluded} onChange={() => onToggleFurniture(item.id)} />
                  {STAIR_CATALOG[item.type] ? STAIR_CATALOG[item.type].label + ' stairs' : item.type} {index + 1}
                </label>
                <button type="button" aria-pressed={locatedId === item.id}
                  onClick={() => {
                    setLocatedId(item.id);
                    sourcePreview.current?.scrollIntoView({ block: 'nearest' });
                  }}>Show on plan</button>
              </div>
            ))}
          </fieldset>
        )}
        {!selectedId && (
          <div className="ai-inspector-empty">
            <p>Click any wall, opening, or room to inspect and edit.</p>
            <div className="ai-legend">
              <span className="ai-legend-item wall-color">─ Wall</span>
              <span className="ai-legend-item door-color">─ Door</span>
              <span className="ai-legend-item win-color">─ Window</span>
              <span className="ai-legend-item room-color">▪ Room</span>
            </div>
            {diagData?.counts && (
              <div className="ai-diag-summary">
                <p style={{ fontWeight: 600, marginBottom: 4, color: 'var(--text-primary)' }}>Detection summary</p>
                <p>{diagData.counts.walls} walls · {diagData.counts.rooms} rooms · {diagData.counts.openings} openings · {diagData.counts.furniture ?? 0} furniture items · {diagData.counts.stairs ?? 0} stair flights</p>
                <p>Raw segments: {diagData.counts.rawSegments} → merged: {diagData.counts.mergedSegments}</p>
                <p>Processing: {diagData.counts.duration} ms · {diagData.counts.colorMode} mode</p>
                {diagData.counts.dangling > 0 && (
                  <p style={{ color: 'var(--accent-warning)', display: 'flex', alignItems: 'center', gap: 5, marginTop: 4 }}>
                    <AlertTriangle size={12} /> {diagData.counts.dangling} dangling endpoint{diagData.counts.dangling !== 1 ? 's' : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {selectedWall && (
          <div className="ai-inspector-panel">
            <div className="ai-inspector-title">Wall Segment</div>
            <div className="ai-inspector-row">
              <span>Length</span>
              <strong>
                {Math.hypot(
                  selectedWall.end.x - selectedWall.start.x,
                  selectedWall.end.y - selectedWall.start.y
                ).toFixed(2)} m
              </strong>
            </div>
            <div className="ai-inspector-row">
              <span>Thickness</span><strong>{selectedWall.thickness} m</strong>
            </div>
            <div className="ai-inspector-row">
              <span>Status</span>
              <strong>{selectedWall._disabled ? 'Disabled' : 'Enabled'}</strong>
            </div>
            <button
              className={`btn btn-sm ${selectedWall._disabled ? 'btn-accent' : 'btn-secondary'}`}
              onClick={() => onToggleWall?.(selectedWall.id)}
              style={{ marginTop: 8, width: '100%' }}
            >
              {selectedWall._disabled ? 'Enable Wall' : 'Disable Wall'}
            </button>
          </div>
        )}

        {selectedOpening && (
          <div className="ai-inspector-panel">
            <div className="ai-inspector-title">
              {selectedOpening.type === 'door' ? (
                <><DoorOpen size={13} /> <span>Door Opening</span></>
              ) : selectedOpening.type === 'window' ? (
                <><RectangleHorizontal size={13} /> <span>Window Opening</span></>
              ) : (
                <><Ban size={13} /> <span>Ignored Opening</span></>
              )}
            </div>
            <div className="ai-inspector-row"><span>Width</span><strong>{selectedOpening.width} m</strong></div>
            <div className="ai-inspector-row"><span>Height</span><strong>{selectedOpening.height} m</strong></div>
            {selectedOpening.type === 'window' && (
              <div className="ai-inspector-row"><span>Sill</span><strong>{selectedOpening.sillHeight} m</strong></div>
            )}
            <div className="ai-inspector-row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
              {['door', 'window', 'ignore'].map((t) => (
                <button
                  key={t}
                  className={`btn btn-sm ${selectedOpening.type === t ? 'btn-accent' : 'btn-secondary'}`}
                  style={{ flex: 1 }}
                  onClick={() => onChangeOpening?.(selectedOpening.id, t)}
                >
                  {t === 'door' ? <DoorOpen size={12} /> : t === 'window' ? <RectangleHorizontal size={12} /> : <Ban size={12} />}
                  <span>{t[0].toUpperCase() + t.slice(1)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {selectedRoom && (
          <div className="ai-inspector-panel">
            <div className="ai-inspector-title"><Home size={13} /> <span>Enclosed Room</span></div>
            <div className="ai-inspector-row">
              <span>Name</span>
              {renamingRoom === selectedRoom.id ? (
                <input
                  className="ai-text-input ai-rename-input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => commitRename(selectedRoom.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitRename(selectedRoom.id); if (e.key === 'Escape') setRenamingRoom(null); }}
                  autoFocus
                />
              ) : (
                <button className="ai-rename-btn" onClick={() => startRename(selectedRoom)}>
                  <span>{selectedRoom.name}</span>
                  <Edit3 size={11} />
                </button>
              )}
            </div>
            <div className="ai-inspector-row">
              <span>Area</span><strong>{selectedRoom._loop?.area?.toFixed(1) || '?'} m²</strong>
            </div>
            <div className="ai-inspector-row">
              <span>Roof</span><strong>{selectedRoom.roof?.type || 'flat'}</strong>
            </div>
            <button
              className="btn btn-danger-soft btn-sm"
              onClick={() => onDeleteRoom?.(selectedRoom.id)}
              style={{ marginTop: 8, width: '100%' }}
            >
              Delete Room
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Compute the rendered image bounds within an object-fit:contain container.
 * Returns { left, top, width, height } in container-local pixels, or null.
 */
function _getRenderedImageRect(container, imageMeta) {
  if (!container || !imageMeta) return null;
  const cW = container.clientWidth;
  const cH = container.clientHeight;
  const iW = imageMeta.width;
  const iH = imageMeta.height;

  // object-fit: contain scaling
  const scaleToFit = Math.min(cW / iW, cH / iH);
  const rW = iW * scaleToFit;
  const rH = iH * scaleToFit;

  // Centred (letterbox / pillarbox)
  const left = (cW - rW) / 2;
  const top  = (cH - rH) / 2;

  return { left, top, width: rW, height: rH };
}
