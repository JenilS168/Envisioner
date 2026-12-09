/**
 * AiDiagnosticsPanel.jsx — Developer diagnostics for AI floor-plan conversion.
 *
 * Provider-aware: shows run identity, pipeline stages, orientation counts,
 * and a JSON export. Works for both Basic (Heuristics) and Local ML providers.
 * Stages absent from a provider are shown as "Not produced by this provider."
 */

import React, { useEffect, useRef, useState } from 'react';
import { X, ChevronLeft, ChevronRight, AlertTriangle, Info, Download, Activity } from 'lucide-react';
import { binaryToImageData, overlayMaskOnImage } from '../utils/imageProcessing';

// ---------------------------------------------------------------------------
// Stage definitions
// ---------------------------------------------------------------------------
const STAGES = [
  { key: 'original',       label: '1. Original Image',           color: '#6366F1' },
  { key: 'mask',           label: '2. Structural Mask',          color: '#14B8A6' },
  { key: 'maskCleaned',    label: '3. Cleaned Mask',             color: '#14B8A6' },
  { key: 'skeleton',       label: '4. Skeleton',                 color: '#F59E0B' },
  { key: 'rawSegments',    label: '5. Raw Segments',             color: '#EF4444' },
  { key: 'mergedSegments', label: '6. Merged / Snapped',         color: '#22D3EE' },
  { key: 'wallGraph',      label: '7. Wall Graph',               color: '#A78BFA' },
  { key: 'overlay',        label: '8. Overlay on Original',      color: '#34D399' },
];

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export default function AiDiagnosticsPanel({ diag, onClose, theme = 'dark' }) {
  const isLight = theme === 'light';
  const [stageIdx, setStageIdx] = useState(0);
  const canvasRef = useRef(null);
  const stage = STAGES[stageIdx];

  // Render the selected stage onto the canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !diag) return;
    const ctx = canvas.getContext('2d');
    const blankBg = isLight ? '#F6F5F0' : '#101315';
    const dotBg = isLight ? '#181A18' : '#FFFFFF';

    const drawImageData = (imgData) => {
      canvas.width  = imgData.width;
      canvas.height = imgData.height;
      ctx.putImageData(imgData, 0, 0);
    };

    const drawSegsOnBlank = (segs, w, h, color = '#2FC497') => {
      canvas.width  = w;
      canvas.height = h;
      ctx.fillStyle = blankBg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      for (const s of segs) {
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
        ctx.fillStyle = dotBg;
        ctx.beginPath(); ctx.arc(s.x1, s.y1, 2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(s.x2, s.y2, 2, 0, Math.PI * 2); ctx.fill();
      }
    };

    const notProduced = (label) => {
      _placeholder(ctx, canvas, `Not produced by this provider\n(${label})`, isLight);
    };

    switch (stage.key) {
      case 'original':
        if (diag.originalImageData) drawImageData(diag.originalImageData);
        else notProduced('original image');
        break;

      case 'mask':
        if (diag.mask && diag.procWidth)
          drawImageData(binaryToImageData(diag.mask, diag.procWidth, diag.procHeight));
        else notProduced('structural mask');
        break;

      case 'maskCleaned':
        if (diag.maskCleaned && diag.procWidth)
          drawImageData(binaryToImageData(diag.maskCleaned, diag.procWidth, diag.procHeight));
        else notProduced('cleaned mask');
        break;

      case 'skeleton':
        if (diag.skeleton && diag.procWidth)
          drawImageData(binaryToImageData(diag.skeleton, diag.procWidth, diag.procHeight));
        else notProduced('skeleton');
        break;

      case 'rawSegments':
        if (diag.rawSegments?.length)
          drawSegsOnBlank(diag.rawSegments, diag.procWidth, diag.procHeight, '#EF4444');
        else if (diag.rawSegments)
          _placeholder(ctx, canvas, 'No raw segments detected', isLight);
        else notProduced('raw segments');
        break;

      case 'mergedSegments':
        if (diag.mergedSegments?.length)
          drawSegsOnBlank(diag.mergedSegments, diag.procWidth, diag.procHeight, '#22D3EE');
        else if (diag.mergedSegments)
          _placeholder(ctx, canvas, 'No merged segments', isLight);
        else notProduced('merged segments');
        break;

      case 'wallGraph': {
        const segs = diag.wallSegmentsWorld;
        if (segs && diag.xform && diag.procWidth) {
          const w = diag.procWidth, h = diag.procHeight;
          canvas.width = w; canvas.height = h;
          ctx.fillStyle = blankBg; ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = isLight ? '#0D9488' : '#A78BFA'; ctx.lineWidth = 1.5;
          for (const s of segs) {
            const p1 = diag.xform.worldToProc(s.x1, s.y1);
            const p2 = diag.xform.worldToProc(s.x2, s.y2);
            ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
          }
          const eps = new Map();
          for (const s of segs) {
            for (const [wx, wy] of [[s.x1, s.y1], [s.x2, s.y2]]) {
              const k = `${wx},${wy}`;
              eps.set(k, (eps.get(k) || 0) + 1);
            }
          }
          for (const [key, count] of eps) {
            const [wx, wy] = key.split(',').map(Number);
            const p = diag.xform.worldToProc(wx, wy);
            ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
            ctx.fillStyle = count > 1 ? '#34D399' : '#EF4444';
            ctx.fill();
          }
        } else notProduced('wall graph');
        break;
      }

      case 'overlay':
        if (diag.originalImageData && diag.skeleton)
          drawImageData(overlayMaskOnImage(diag.originalImageData, diag.skeleton));
        else if (diag.originalImageData)
          drawImageData(diag.originalImageData);
        else notProduced('overlay');
        break;

      default:
        _placeholder(ctx, canvas, 'Unknown stage', isLight);
    }
  }, [stageIdx, diag, stage, isLight]);

  if (!diag) return null;

  const counts   = diag.counts || {};
  const warnings = _buildWarnings(diag);

  function handleExportJson() {
    const exportable = {
      runId:            diag.runId ?? 'unknown',
      provider:         diag.provider ?? 'unknown',
      inputFile:        diag.inputFile ?? 'unknown',
      inputDimensions:  diag.inputDimensions ?? 'unknown',
      processingDims:   diag.processingDims ?? 'unknown',
      calibration:      diag.calibration ?? null,
      timestamp:        diag.timestamp ?? null,
      counts,
      warnings:         warnings.map((w) => ({ level: w.level, message: w.message })),
      mergedSegments:   (diag.mergedSegments ?? []).map((s) => ({
        x1: Math.round(s.x1), y1: Math.round(s.y1),
        x2: Math.round(s.x2), y2: Math.round(s.y2),
        houghAngle: s.houghAngle, length: s.length,
      })),
      wallSegmentsWorld: diag.wallSegmentsWorld ?? [],
    };
    const blob = new Blob([JSON.stringify(exportable, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `diag-${(diag.runId ?? 'run').slice(0, 16)}.json`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="diag-panel">
      {/* Header */}
      <div className="diag-panel-header">
        <span className="diag-panel-title">
          <Activity size={14} style={{ color: 'var(--accent-primary)' }} />
          <span>Pipeline Diagnostics</span>
        </span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="diag-close-btn" onClick={handleExportJson}
            title="Export diagnostics JSON (no image data)">
            <Download size={14} />
          </button>
          <button className="diag-close-btn" onClick={onClose} aria-label="Close diagnostics">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Run identity */}
      <div className="diag-identity">
        <span className="diag-identity-provider">{diag.provider ?? 'Unknown provider'}</span>
        {diag.inputFile       && <span className="diag-identity-file">{diag.inputFile}</span>}
        {diag.inputDimensions && <span className="diag-identity-dims">{diag.inputDimensions}</span>}
        {diag.processingDims  && <span className="diag-identity-dims">{diag.processingDims}</span>}
      </div>

      {/* Stage navigation */}
      <div className="diag-stage-nav">
        <button className="diag-nav-btn" onClick={() => setStageIdx((i) => Math.max(0, i - 1))}
          disabled={stageIdx === 0} aria-label="Previous stage">
          <ChevronLeft size={14} />
        </button>
        <span className="diag-stage-label" style={{ color: stage.color }}>{stage.label}</span>
        <button className="diag-nav-btn"
          onClick={() => setStageIdx((i) => Math.min(STAGES.length - 1, i + 1))}
          disabled={stageIdx === STAGES.length - 1} aria-label="Next stage">
          <ChevronRight size={14} />
        </button>
      </div>

      {/* Stage dots */}
      <div className="diag-stage-dots">
        {STAGES.map((s, i) => (
          <button key={s.key}
            className={`diag-dot ${i === stageIdx ? 'diag-dot--active' : ''}`}
            style={i === stageIdx ? { background: stage.color } : undefined}
            onClick={() => setStageIdx(i)} title={s.label} />
        ))}
      </div>

      {/* Canvas */}
      <div className="diag-canvas-wrap">
        <canvas ref={canvasRef} className="diag-canvas" />
      </div>

      {/* Counts */}
      <div className="diag-counts">
        <CountRow label="Provider"           value={diag.provider ?? '—'} />
        <CountRow label="Color mode"         value={counts.colorMode ?? '—'} />
        <CountRow label="Raw segments"       value={counts.rawSegments ?? '—'} />
        <CountRow label="Raw H / V / Diag"
          value={counts.rawH != null ? `${counts.rawH} / ${counts.rawV} / ${counts.rawD}` : '—'} />
        <CountRow label="After consolidate"  value={counts.afterConsolidate ?? '—'} />
        <CountRow label="Merged segments"    value={counts.mergedSegments ?? '—'} />
        <CountRow label="Merged H / V / Diag"
          value={counts.mergedH != null ? `${counts.mergedH} / ${counts.mergedV} / ${counts.mergedD}` : '—'} />
        {counts.graphVertices != null && (
          <CountRow label="Graph vertices"   value={counts.graphVertices} />
        )}
        {counts.graphEdges != null && (
          <CountRow label="Graph edges"      value={counts.graphEdges} />
        )}
        <CountRow label="Walls created"      value={counts.walls ?? '—'} />
        <CountRow label="Dangling endpoints" value={counts.dangling ?? '—'} warn={(counts.dangling ?? 0) > 4} />
        <CountRow label="Closed rooms"       value={counts.rooms ?? '—'} ok={(counts.rooms ?? 0) > 0} />
        <CountRow label="Openings"           value={counts.openings ?? '—'} />
        <CountRow label="Processing time"    value={counts.duration ? `${counts.duration} ms` : '—'} />
      </div>

      {/* Graph topology detail — shown when 0 rooms to aid diagnosis */}
      {(counts.rooms === 0) && diag.wallSegmentsWorld?.length > 0 && (() => {
        const segs = diag.wallSegmentsWorld;
        const epMap = new Map();
        for (const s of segs) {
          for (const [wx, wy] of [[s.x1, s.y1], [s.x2, s.y2]]) {
            const k = `${wx},${wy}`;
            epMap.set(k, (epMap.get(k) || 0) + 1);
          }
        }
        const xs = segs.flatMap((s) => [s.x1, s.x2]);
        const ys = segs.flatMap((s) => [s.y1, s.y2]);
        const xMin = Math.min(...xs).toFixed(2), xMax = Math.max(...xs).toFixed(2);
        const yMin = Math.min(...ys).toFixed(2), yMax = Math.max(...ys).toFixed(2);
        const dangling = [...epMap.values()].filter((v) => v === 1).length;
        const isolated = [...epMap.values()].filter((v) => v === 0).length;
        const connected = epMap.size - dangling - isolated;
        return (
          <div className="diag-counts" style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 4 }}>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.7rem', padding: '4px 0 2px' }}>Graph connectivity (world coords)</div>
            <CountRow label="Unique vertices"   value={epMap.size} />
            <CountRow label="Dangling (deg=1)"  value={dangling}  warn={dangling > 0} />
            <CountRow label="Connected (deg≥2)" value={connected} ok={connected > 0} />
            <CountRow label="World X range"     value={`${xMin} → ${xMax} m`} />
            <CountRow label="World Y range"     value={`${yMin} → ${yMax} m`} />
          </div>
        );
      })()}

      {/* Warnings */}
      {warnings.length > 0 && (
        <div className="diag-warnings">
          {warnings.map((w, i) => (
            <div key={i} className={`diag-warning diag-warning--${w.level}`}>
              {(w.level === 'error' || w.level === 'warn') && <AlertTriangle size={12} />}
              {w.level === 'info' && <Info size={12} />}
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function CountRow({ label, value, warn = false, ok = false }) {
  return (
    <div className="diag-count-row">
      <span className="diag-count-label">{label}</span>
      <span className="diag-count-value"
        style={warn ? { color: '#F59E0B' } : ok ? { color: '#34D399' } : undefined}>
        {String(value)}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function _placeholder(ctx, canvas, msg, isLight = false) {
  canvas.width  = 320;
  canvas.height = 180;
  ctx.fillStyle = isLight ? '#F6F5F0' : '#131618';
  ctx.fillRect(0, 0, 320, 180);
  ctx.fillStyle = isLight ? '#545852' : '#8C9493';
  ctx.font = '13px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = msg.split('\n');
  lines.forEach((line, i) => ctx.fillText(line, 160, 90 + (i - (lines.length - 1) / 2) * 20));
}

function _buildWarnings(diag) {
  const w = [];
  const c = diag.counts || {};
  if (!c.rooms || c.rooms === 0)
    w.push({ level: 'error', message: 'No closed rooms detected. Walls may not form closed loops.' });
  if (c.walls > 0 && c.rooms === 0)
    w.push({ level: 'warn', message: 'Walls exist but form no closed loops — check dangling endpoints (Stage 7).' });
  if ((c.dangling ?? 0) > (c.walls ?? 0) * 0.5)
    w.push({ level: 'warn', message: `High dangling endpoint count (${c.dangling}). Many walls disconnected.` });
  if ((c.rawSegments ?? 0) > 300)
    w.push({ level: 'warn', message: `${c.rawSegments} raw segments — many may be text/hatch artefacts.` });
  if (c.colorMode === 'dark' && !diag.wasRedPlan)
    w.push({ level: 'info', message: 'Monochrome plan detected. Colour extraction not used.' });
  if (c.rawSegments > 0 && c.mergedSegments < c.rawSegments * 0.3)
    w.push({ level: 'warn', message: 'Large reduction during merge — many fragments may have been dropped.' });
  if (c.mergedH === 0 && (c.mergedV ?? 0) > 0)
    w.push({ level: 'warn', message: 'No horizontal segments after merge — plan may be rotated or calibration off.' });
  if (c.mergedV === 0 && (c.mergedH ?? 0) > 0)
    w.push({ level: 'warn', message: 'No vertical segments after merge — plan may be rotated or calibration off.' });
  if (diag.provider && diag.provider.includes('Heuristic'))
    w.push({ level: 'info', message: 'Provider: Browser heuristics (Hough). No ML model used in this pipeline.' });
  return w;
}
