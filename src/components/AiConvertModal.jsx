/**
 * AiConvertModal.jsx — Multi-step modal for AI Floor Plan → 3D conversion (v3).
 *
 * Uses the trained Envisioner ML service (`hg_furukawa_original` + post-processing)
 * hosted locally (`python ml/server.py`) or via `VITE_ML_API_URL`.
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
  calculatePixelsPerMeter,
  assembleReviewedProject,
} from '../utils/planToEnvisioner';
import { STAIR_CATALOG } from '../utils/stairs';
import { FURNITURE_CATALOG, FURNITURE_CATEGORIES } from '../utils/furniture';
import { adaptMlResponse, reviewFurnitureType } from '../utils/mlAdapter';
import { ML_ENDPOINTS, ML_IS_REMOTE, ML_SERVICE_BASE } from '../utils/mlConfig';
import AiConvertReviewCanvas from './AiConvertReviewCanvas';
import AiDiagnosticsPanel from './AiDiagnosticsPanel';

// ---------------------------------------------------------------------------
const STEPS = ['Upload', 'Scale', 'Process', 'Review'];
const catalogOptions = FURNITURE_CATEGORIES.map(group => (
  <optgroup key={group} label={group}>
    {Object.entries(FURNITURE_CATALOG).filter(([, spec]) => spec.category === group)
      .map(([key, spec]) => <option key={key} value={key}>{spec.label}</option>)}
  </optgroup>
));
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

  // ML service health: null=unchecked, true=ready, false=unavailable
  const [mlHealth, setMlHealth]       = useState(null);
  const [mlHealthMsg, setMlHealthMsg] = useState('');
  // AbortController for the in-flight ML fetch (allows browser-side cancellation)
  const mlAbortRef = useRef(null);
  const conversionRef = useRef(null);
  const [printedScales, setPrintedScales] = useState(null);
  const [scaleStatus, setScaleStatus] = useState('');
  useEffect(() => () => mlAbortRef.current?.abort(), []);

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

  // bump this to re-trigger the health check
  const [mlHealthRetry, setMlHealthRetry] = useState(0);

  // ---- ML health check (runs on mount or when user retries) ----
  useEffect(() => {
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
          setMlHealthMsg(['Ready', data.model, data.pipeline_version, data.device].filter(Boolean).join(' · '));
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
            ? 'No cloud ML URL configured (set VITE_ML_API_URL).'
            : `ML service unavailable at ${ML_SERVICE_BASE}.`
        );
      });
    return () => { cancelled = true; };
  }, [mlHealthRetry]);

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
    mlAbortRef.current?.abort();
    conversionRef.current = null;
    setPrintedScales(null);
    setScaleStatus('');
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
  // Step 3 — Processing pipeline (trained hg_furukawa_original ML model)
  // --------------------------------------------------------------------------
  async function runProcessing() {
    if (!imageFile) return;
    setProcessing(true);
    setProcessError('');
    setDiagData(null);
    cancelledRef.current = false;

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
      await runMlProcessing({ myGen, runId });
    } catch (err) {
      console.error('[AI Convert] Processing error:', err);
      setProcessError(
        `Processing failed: ${err.message || 'Unknown error'}. Check ML service (${ML_SERVICE_BASE}) and try again.`
      );
    } finally {
      setProcessing(false);
    }
  }

  // --------------------------------------------------------------------------
  // ML inference path (hg_furukawa_original)
  // --------------------------------------------------------------------------
  function requestConversion() {
    if (conversionRef.current?.file === imageFile) return conversionRef.current.promise;
    const formData = new FormData();
    formData.append('image', imageFile, imageFile.name);

    // Create an AbortController so Back button can cancel the fetch
    const controller = new AbortController();
    mlAbortRef.current = controller;

    const promise = fetch(ML_ENDPOINTS.convert, {
        method: 'POST',
        body:   formData,
        signal: controller.signal,
      }).then(async (resp) => {
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(errBody.error ?? `HTTP ${resp.status}`);
      }
      return resp.json();
    }).catch(err => {
      if (mlAbortRef.current === controller) conversionRef.current = null;
      throw err;
    });
    conversionRef.current = { file: imageFile, promise };
    return promise;
  }

  async function findDimensions() {
    setScaleStatus('Reading printed dimensions…');
    try {
      const data = await requestConversion();
      if (conversionRef.current?.file !== imageFile) return;
      const choices = data.scale_suggestions ?? [];
      setPrintedScales(choices);
      setScaleStatus(choices.length ? 'Select a dimension and verify the highlighted line.' : 'No printed span matched. Draw a reference line to calibrate.');
    } catch (err) {
      if (err.name !== 'AbortError') setScaleStatus('Could not read dimensions. Draw a reference line or retry.');
    }
  }

  async function runMlProcessing({ myGen, runId }) {
    setProcessStage('Running ML inference...'); setProcessProgress(30);
    const serverJson = await requestConversion();

    if (cancelledRef.current || runGenRef.current !== myGen) return;

    setProcessStage('Adapting ML results...'); setProcessProgress(70);
    await _yield();

    const calibration = { refLine, refLengthMeters: parseFloat(refLength) };
    const { walls, rooms, openings, furniture, stairs, layoutIdeas, diagData, xform } = adaptMlResponse(
      serverJson, calibration, runId
    );
    xformRef.current = xform;

    if (runGenRef.current !== myGen) return;

    setProcessStage('Complete'); setProcessProgress(100);
    await _yield();

    setReviewFurniture([...furniture, ...stairs, ...layoutIdeas].map(item => ({ ...item, excluded: !!item.needsReview })));
    setDiagData(diagData);
    setReviewWalls(walls.map((w) => ({ ...w })));
    deletedRoomIds.current.clear();
    setReviewRooms(rooms.map((r) => ({ ...r })));
    setReviewOpenings(openings.map((o) => ({ ...o })));
    setStep(3);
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
      // Block processing when the trained ML service isn't ready
      if (mlHealth !== true) return false;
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
      conversionRef.current = null;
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
                onFindDimensions={findDimensions}
                printedScales={printedScales}
                scaleStatus={scaleStatus}
                onChooseDimension={choice => {
                  setRefLine(choice.refLine);
                  setRefLength(String(choice.refLengthMeters));
                  setScaleError('');
                }}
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
                onEditFurniture={(id, type) => setReviewFurniture(items => items.map(item =>
                  item.id === id ? reviewFurnitureType(item, type, computedPixelsPerMeter.pixelsPerMeter) : item))}
                onRotateFurniture={id => setReviewFurniture(items => items.map(item =>
                  item.id === id ? { ...item, rotation: (item.rotation + 90) % 360 } : item))}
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
  mlHealth, mlHealthMsg, onRetryHealth }) {
  const inputRef = useRef(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const lowRes = imageMeta && (imageMeta.width < 600 || imageMeta.height < 600);

  return (
    <div className="ai-step-content">
      <p className="ai-step-desc">
        Upload a 2D architectural floor plan image. Colour plans (red walls) and monochrome scans both work.
      </p>

      {/* Trained ML model status bar */}
      <div className="ai-provider-bar">
        <span className="ai-provider-label">AI Model:</span>
        <span
          className="ai-provider-btn active"
          style={{ cursor: 'default' }}
          title={ML_IS_REMOTE ? `Hosted AI inference (${ML_SERVICE_BASE})` : 'Trained hg_furukawa_original model via ml/server.py'}
        >
          {mlHealth === true
            ? <Wifi size={12} style={{ color: 'var(--accent-primary)' }} />
            : mlHealth === false
              ? <WifiOff size={12} style={{ color: 'var(--accent-warning)' }} />
              : <Wifi size={12} style={{ opacity: 0.4 }} />
          }
          {' '}{ML_IS_REMOTE ? 'Cloud ML (hg_furukawa_original)' : 'Local ML (hg_furukawa_original)'}
        </span>
        <span className={`ai-provider-status ${mlHealth === true ? 'ready' : mlHealth === false ? 'error' : 'checking'}`}>
          {mlHealth === false && (
            <button className="ai-provider-retry" onClick={onRetryHealth} title="Retry health check" style={{ marginRight: '6px' }}>
              <RotateCw size={12} />
            </button>
          )}
          {mlHealthMsg || ''}
        </span>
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
  onFindDimensions, printedScales, scaleStatus, onChooseDimension,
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
        <button type="button" className="btn btn-secondary btn-sm" onClick={onFindDimensions}>
          Find printed dimensions
        </button>
        {printedScales?.map((choice, i) => (
          <button key={i} type="button" className="btn btn-secondary btn-sm" onClick={() => onChooseDimension(choice)}>
            {choice.text} ({choice.refLengthMeters} m) · {choice.refLine.x1 === choice.refLine.x2 ? 'Vertical' : 'Horizontal'}
          </button>
        ))}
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

      {scaleStatus && <p role="status">{scaleStatus}</p>}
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
    'Sending image to ML service...',
    'Running ML inference...',
    'Adapting ML results...',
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
  onEditFurniture, onRotateFurniture,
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
            <legend>{reviewFurniture[0]?.layoutIdea ? 'Optional furniture layout' : 'Import furniture and stairs'}</legend>
            {reviewFurniture[0]?.layoutIdea && <p>No furniture symbols detected. These placements are ideas based on room names. Select only the items you want to add.</p>}
            {reviewFurniture.map((item, index) => (
              <div key={item.id} className="ai-symbol-row" onFocus={() => setLocatedId(item.id)}
                onMouseEnter={() => setLocatedId(item.id)}>
                <label><input type="checkbox" checked={!item.excluded} onChange={() => onToggleFurniture(item.id)}
                  aria-label={`Import ${FURNITURE_CATALOG[item.type]?.label ?? 'stairs'} ${index + 1}`} />
                  {index + 1} {STAIR_CATALOG[item.type] && STAIR_CATALOG[item.type].label + ' stairs'}
                  {item.type === 'straight' && (item.needsReview ? ' · Check direction' : ' · Direction verified')}
                </label>
                {FURNITURE_CATALOG[item.type] && <>
                  <select value={item.type} aria-label={`Furniture type ${index + 1}`}
                    onChange={e => onEditFurniture(item.id, e.target.value)}>{catalogOptions}</select>
                  <button type="button" className="ai-rotate-item" aria-label={`Rotate furniture ${index + 1} by 90 degrees`}
                    onClick={() => onRotateFurniture(item.id)}><RotateCw size={12} /> {Math.round(item.rotation)}°</button>
                </>}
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
                {diagData.counts.normalizedDarkCanvas && <p>Dark background normalized</p>}
                {diagData.counts.detailTiles > 0 && <p>{diagData.counts.detailTiles} detail regions checked</p>}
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
