import React, { useState, useMemo } from 'react';
import {
  ArrowRight,
  Box,
  Cloud,
  Compass,
  Cpu,
  DoorOpen,
  FileJson,
  FolderOpen,
  History,
  Layers,
  LogIn,
  PenLine,
  ScanLine,
  ShieldCheck,
  X,
} from 'lucide-react';
import { TEMPLATE_CATALOG } from '../data/templates';
import { FURNITURE_CATALOG } from '../utils/furniture';
import { formatRelativeTime } from '../utils/autosave';
import BrandMark from './BrandMark';
import ThemeToggle from './ThemeToggle';

/**
 * Renders an authentic miniature architectural vector blueprint directly from a
 * starter template's real Ground Floor geometry (walls, doors, windows, stairs, furniture).
 */
function TemplatePlanPreview({ project }) {
  const floor = project?.floors?.[0];

  const geom = useMemo(() => {
    const walls = floor?.walls || [];
    if (walls.length === 0) {
      return { viewBox: '0 0 120 90', walls: [], doors: [], windows: [], furniture: [], stairs: [] };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const w of walls) {
      minX = Math.min(minX, w.start.x, w.end.x);
      minY = Math.min(minY, w.start.y, w.end.y);
      maxX = Math.max(maxX, w.start.x, w.end.x);
      maxY = Math.max(maxY, w.start.y, w.end.y);
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const pad = Math.max(spanX, spanY) * 0.22;
    const vbX = (minX - pad).toFixed(3);
    const vbY = (minY - pad).toFixed(3);
    const vbW = (spanX + pad * 2).toFixed(3);
    const vbH = (spanY + pad * 2).toFixed(3);

    const wallMap = new Map(walls.map((w) => [w.id, w]));

    const doors = (floor?.doors || [])
      .map((d) => {
        const w = wallMap.get(d.wallId);
        if (!w) return null;
        const dx = w.end.x - w.start.x;
        const dy = w.end.y - w.start.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;
        const cx = w.start.x + dx * d.position;
        const cy = w.start.y + dy * d.position;
        const hw = (d.width || 0.9) / 2;
        const p1x = cx - ux * hw;
        const p1y = cy - uy * hw;
        const p2x = cx + ux * hw;
        const p2y = cy + uy * hw;
        const leafX = p1x + nx * (d.width || 0.9);
        const leafY = p1y + ny * (d.width || 0.9);
        return { id: d.id, p1x, p1y, p2x, p2y, leafX, leafY, r: d.width || 0.9 };
      })
      .filter(Boolean);

    const windows = (floor?.windows || [])
      .map((win) => {
        const w = wallMap.get(win.wallId);
        if (!w) return null;
        const dx = w.end.x - w.start.x;
        const dy = w.end.y - w.start.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const cx = w.start.x + dx * win.position;
        const cy = w.start.y + dy * win.position;
        const hw = (win.width || 1.2) / 2;
        return {
          id: win.id,
          x1: cx - ux * hw,
          y1: cy - uy * hw,
          x2: cx + ux * hw,
          y2: cy + uy * hw,
        };
      })
      .filter(Boolean);

    const furniture = (floor?.furniture || []).map((f) => {
      const cat = FURNITURE_CATALOG[f.type] || { footprintW: 1, footprintD: 1 };
      const w = cat.footprintW * (f.scale ?? 1);
      const d = cat.footprintD * (f.scale ?? 1);
      return { id: f.id, x: f.x, y: f.y, w, d, rotation: f.rotation ?? 0 };
    });

    const stairs = (floor?.stairs || []).map((s) => ({
      id: s.id,
      x: s.x,
      y: s.y,
      w: s.width ?? 1.0,
      run: s.run ?? 2.6,
      rotation: s.rotation ?? 0,
    }));

    return {
      viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
      walls,
      doors,
      windows,
      furniture,
      stairs,
    };
  }, [floor]);

  return (
    <svg
      className="lp-tpl-svg"
      viewBox={geom.viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {/* Furniture silhouettes */}
      {geom.furniture.map((f) => (
        <rect
          key={f.id}
          x={f.x - f.w / 2}
          y={f.y - f.d / 2}
          width={f.w}
          height={f.d}
          rx={0.08}
          transform={`rotate(${f.rotation} ${f.x} ${f.y})`}
          fill="var(--lp-furn-fill)"
          stroke="var(--lp-furn-stroke)"
          strokeWidth={0.07}
        />
      ))}

      {/* Stairs */}
      {geom.stairs.map((s) => (
        <g key={s.id} transform={`rotate(${s.rotation} ${s.x} ${s.y})`}>
          <rect
            x={s.x - s.w / 2}
            y={s.y - s.run / 2}
            width={s.w}
            height={s.run}
            fill="var(--lp-stair-fill)"
            stroke="var(--accent-primary)"
            strokeOpacity={0.7}
            strokeWidth={0.08}
          />
          <line
            x1={s.x}
            y1={s.y + s.run * 0.3}
            x2={s.x}
            y2={s.y - s.run * 0.3}
            stroke="var(--accent-primary)"
            strokeOpacity={0.9}
            strokeWidth={0.08}
          />
        </g>
      ))}

      {/* Walls */}
      {geom.walls.map((w) => (
        <line
          key={w.id}
          x1={w.start.x}
          y1={w.start.y}
          x2={w.end.x}
          y2={w.end.y}
          stroke="var(--lp-plan-wall)"
          strokeWidth={w.thickness ?? 0.2}
          strokeLinecap="square"
        />
      ))}

      {/* Door openings + swing */}
      {geom.doors.map((d) => (
        <g key={d.id}>
          <line
            x1={d.p1x}
            y1={d.p1y}
            x2={d.p2x}
            y2={d.p2y}
            stroke="var(--canvas-2d-bg)"
            strokeWidth={0.28}
          />
          <line
            x1={d.p1x}
            y1={d.p1y}
            x2={d.leafX}
            y2={d.leafY}
            stroke="var(--accent-primary)"
            strokeWidth={0.09}
          />
          <path
            d={`M ${d.leafX} ${d.leafY} A ${d.r} ${d.r} 0 0 1 ${d.p2x} ${d.p2y}`}
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={0.06}
            strokeDasharray="0.16 0.14"
            opacity={0.75}
          />
        </g>
      ))}

      {/* Windows */}
      {geom.windows.map((win) => (
        <line
          key={win.id}
          x1={win.x1}
          y1={win.y1}
          x2={win.x2}
          y2={win.y2}
          stroke="var(--accent-sky)"
          strokeWidth={0.22}
        />
      ))}
    </svg>
  );
}

/**
 * Interactive 3-mode Hero Specimen showing 2D Architectural Plan, 3D Volumetric
 * Stacking, and AI Raster-to-Graph Extraction without static screenshots or bloat.
 */
function ArchitecturalSpecimen({ activeTab, onTabChange }) {
  return (
    <div className="lp-specimen">
      {/* Top Instrument Bar */}
      <div className="lp-specimen-bar">
        <div className="lp-specimen-tabs" role="tablist" aria-label="Architecture Engine Modes">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'plan'}
            className={`lp-spec-tab ${activeTab === 'plan' ? 'active' : ''}`}
            onClick={() => onTabChange('plan')}
          >
            <PenLine size={13} aria-hidden="true" />
            <span>01 // 2D Plan</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'space'}
            className={`lp-spec-tab ${activeTab === 'space' ? 'active' : ''}`}
            onClick={() => onTabChange('space')}
          >
            <Box size={13} aria-hidden="true" />
            <span>02 // 3D Extrude</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            className={`lp-spec-tab ${activeTab === 'ai' ? 'active' : ''}`}
            onClick={() => onTabChange('ai')}
          >
            <Cpu size={13} aria-hidden="true" />
            <span>03 // AI Extract</span>
          </button>
        </div>
        <span className="lp-specimen-scale">SCALE 1:100</span>
      </div>

      {/* Interactive Viewport Canvas */}
      <div className="lp-specimen-stage">
        {/* Corner CAD Datum Crosshairs */}
        <span className="lp-datum lp-datum-tl" aria-hidden="true">+</span>
        <span className="lp-datum lp-datum-tr" aria-hidden="true">+</span>
        <span className="lp-datum lp-datum-bl" aria-hidden="true">+</span>
        <span className="lp-datum lp-datum-br" aria-hidden="true">+</span>

        {activeTab === 'plan' && (
          <svg
            className="lp-spec-svg"
            viewBox="0 0 460 300"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            {/* Reference Grid Subdivisions */}
            <g stroke="var(--specimen-grid)" strokeWidth="1">
              {[80, 120, 160, 200, 240, 280, 320, 360, 400].map((x) => (
                <line key={`vx-${x}`} x1={x} y1="24" x2={x} y2="268" />
              ))}
              {[60, 100, 140, 180, 220, 260].map((y) => (
                <line key={`hy-${y}`} x1="44" y1={y} x2="416" y2={y} />
              ))}
            </g>

            {/* Closed Room Slab Fills */}
            <rect x="80" y="64" width="160" height="172" fill="var(--accent-primary-glow)" />
            <rect x="240" y="64" width="140" height="104" fill="var(--accent-sky-soft)" />
            <rect x="240" y="168" width="140" height="68" fill="var(--specimen-wall-a)" />

            {/* Room Zone Labels */}
            <text x="160" y="138" fill="var(--text-secondary)" fontSize="9.5" fontFamily="JetBrains Mono, monospace" textAnchor="middle" letterSpacing="1.2">LIVING ZONE</text>
            <text x="160" y="153" fill="var(--accent-primary)" fontSize="9" fontFamily="JetBrains Mono, monospace" textAnchor="middle">38.4 m²</text>
            <text x="310" y="112" fill="var(--text-secondary)" fontSize="9.5" fontFamily="JetBrains Mono, monospace" textAnchor="middle" letterSpacing="1.2">SUITE 01</text>
            <text x="310" y="127" fill="var(--accent-sky)" fontSize="9" fontFamily="JetBrains Mono, monospace" textAnchor="middle">24.0 m²</text>
            <text x="310" y="204" fill="var(--text-muted)" fontSize="8.5" fontFamily="JetBrains Mono, monospace" textAnchor="middle" letterSpacing="1">STAIRWELL</text>

            {/* Exterior Structural Perimeter */}
            <rect x="80" y="64" width="300" height="172" stroke="var(--lp-plan-wall)" strokeWidth="4.5" />
            {/* Interior T-Junction Partitions */}
            <line x1="240" y1="64" x2="240" y2="236" stroke="var(--lp-plan-wall)" strokeWidth="3" />
            <line x1="240" y1="168" x2="380" y2="168" stroke="var(--lp-plan-wall)" strokeWidth="3" />

            {/* Snapped Junction Dots */}
            {[
              [80, 64], [240, 64], [380, 64],
              [80, 236], [240, 236], [380, 236],
              [240, 168], [380, 168],
            ].map(([cx, cy], idx) => (
              <circle key={idx} cx={cx} cy={cy} r="3.2" fill="var(--accent-primary)" stroke="var(--canvas-2d-bg)" strokeWidth="1" />
            ))}

            {/* Entry Door on South Wall + Swing Arc */}
            <rect x="122" y="232" width="34" height="8" fill="var(--canvas-2d-bg)" />
            <line x1="122" y1="236" x2="122" y2="202" stroke="var(--accent-primary)" strokeWidth="2" />
            <path d="M 122 202 A 34 34 0 0 1 156 236" stroke="var(--accent-primary)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.85" />

            {/* Interior Door on Partition */}
            <rect x="237" y="102" width="6" height="28" fill="var(--canvas-2d-bg)" />
            <line x1="240" y1="102" x2="212" y2="102" stroke="var(--accent-primary)" strokeWidth="1.8" />
            <path d="M 212 102 A 28 28 0 0 0 240 130" stroke="var(--accent-primary)" strokeWidth="1" strokeDasharray="3 3" opacity="0.8" />

            {/* Glazed Windows */}
            <rect x="116" y="61.5" width="76" height="5" fill="var(--canvas-2d-bg)" />
            <line x1="116" y1="64" x2="192" y2="64" stroke="var(--accent-sky)" strokeWidth="2.5" />
            <rect x="282" y="61.5" width="56" height="5" fill="var(--canvas-2d-bg)" />
            <line x1="282" y1="64" x2="338" y2="64" stroke="var(--accent-sky)" strokeWidth="2.5" />

            {/* Stair Treads */}
            {[258, 272, 286, 300, 314, 328, 342].map((sx) => (
              <line key={sx} x1={sx} y1="180" x2={sx} y2="224" stroke="var(--accent-primary)" strokeOpacity="0.45" strokeWidth="1.2" />
            ))}
            <line x1="252" y1="202" x2="352" y2="202" stroke="var(--accent-primary)" strokeWidth="1.3" />
            <path d="M 346 198 L 352 202 L 346 206" stroke="var(--accent-primary)" strokeWidth="1.3" fill="none" />

            {/* Dimension Strings */}
            <g stroke="var(--text-muted)" strokeWidth="1">
              <line x1="80" y1="38" x2="380" y2="38" />
              <line x1="80" y1="32" x2="80" y2="44" />
              <line x1="240" y1="33" x2="240" y2="43" />
              <line x1="380" y1="32" x2="380" y2="44" />
              <line x1="54" y1="64" x2="54" y2="236" />
              <line x1="48" y1="64" x2="60" y2="64" />
              <line x1="48" y1="236" x2="60" y2="236" />
            </g>
            <rect x="196" y="29" width="68" height="16" fill="var(--canvas-2d-bg)" />
            <text x="230" y="40" fill="var(--text-primary)" fontSize="10" fontFamily="JetBrains Mono, monospace" textAnchor="middle">10.00 m</text>
            <rect x="29" y="138" width="48" height="16" fill="var(--canvas-2d-bg)" transform="rotate(-90 53 146)" />
            <text x="53" y="150" fill="var(--text-primary)" fontSize="10" fontFamily="JetBrains Mono, monospace" textAnchor="middle" transform="rotate(-90 53 150)">8.00 m</text>
          </svg>
        )}

        {activeTab === 'space' && (
          <svg
            className="lp-spec-svg"
            viewBox="0 0 460 300"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            {/* Ground Grid Plane */}
            <path d="M 55 215 L 230 132 L 405 215 L 230 288 Z" fill="var(--specimen-wall-a)" stroke="var(--specimen-grid)" strokeWidth="1" />

            {/* Ground Floor Slab */}
            <path d="M 110 212 L 230 156 L 350 212 L 230 268 Z" fill="var(--accent-primary-glow)" stroke="var(--accent-primary)" strokeWidth="1.3" />

            {/* Lower Level Extruded Walls */}
            <path d="M 110 212 L 110 156 L 230 100 L 230 156 Z" fill="var(--specimen-wall-a)" stroke="var(--lp-plan-wall)" strokeWidth="1.5" />
            <path d="M 230 156 L 230 100 L 350 156 L 350 212 Z" fill="var(--specimen-wall-b)" stroke="var(--lp-plan-wall)" strokeWidth="1.5" />
            <path d="M 110 212 L 110 156 L 230 212 L 230 268 Z" fill="var(--specimen-wall-a)" stroke="var(--lp-plan-wall)" strokeOpacity="0.65" strokeWidth="1.5" />
            <path d="M 230 268 L 230 212 L 350 156 L 350 212 Z" fill="var(--specimen-wall-b)" stroke="var(--lp-plan-wall)" strokeOpacity="0.75" strokeWidth="1.5" />

            {/* CSG Glazed Window Cutouts on Ground Floor */}
            <polygon points="145,198 182,215 182,188 145,171" fill="var(--accent-sky-soft)" stroke="var(--accent-sky)" strokeWidth="1.2" />
            <polygon points="262,218 298,201 298,176 262,193" fill="var(--accent-sky-soft)" stroke="var(--accent-sky)" strokeWidth="1.2" />

            {/* Upper Floor Stacked Volume + Stairwell Void */}
            <path d="M 110 156 L 230 100 L 350 156 L 230 212 Z" fill="var(--accent-primary-glow)" stroke="var(--accent-primary)" strokeWidth="1.2" strokeDasharray="4 3" />
            <polygon points="242,162 276,146 300,157 266,173" fill="var(--canvas-2d-bg)" stroke="var(--accent-primary)" strokeWidth="1.2" />

            {/* Upper Story + Gable Roof Pitch */}
            <path d="M 110 156 L 110 104 L 230 48 L 230 100" stroke="var(--lp-plan-wall)" strokeWidth="1.4" opacity="0.8" />
            <path d="M 350 156 L 350 104 L 230 48" stroke="var(--lp-plan-wall)" strokeWidth="1.4" opacity="0.8" />
            <path d="M 110 104 L 170 46 L 290 92 L 230 160 Z" fill="var(--accent-primary-glow)" stroke="var(--accent-primary)" strokeWidth="2" strokeLinejoin="round" />
            <path d="M 170 46 L 230 48 L 350 104 L 290 92" fill="var(--specimen-wall-b)" stroke="var(--accent-primary)" strokeWidth="1.6" strokeLinejoin="round" />

            {/* Elevation Datum Callouts */}
            <g fontFamily="JetBrains Mono, monospace" fontSize="9.5" fill="var(--text-secondary)">
              <line x1="364" y1="212" x2="386" y2="212" stroke="var(--text-muted)" strokeDasharray="2 2" />
              <text x="392" y="215">EL +0.00m</text>
              <line x1="364" y1="156" x2="386" y2="156" stroke="var(--text-muted)" strokeDasharray="2 2" />
              <text x="392" y="159" fill="var(--accent-primary)">EL +3.00m</text>
              <line x1="302" y1="46" x2="386" y2="46" stroke="var(--text-muted)" strokeDasharray="2 2" />
              <text x="392" y="49">EL +6.20m</text>
            </g>

            {/* Export Tag */}
            <rect x="64" y="44" width="118" height="22" rx="3" fill="var(--bg-surface)" stroke="var(--accent-primary)" strokeOpacity="0.45" />
            <text x="74" y="59" fill="var(--accent-primary)" fontSize="9.5" fontFamily="JetBrains Mono, monospace">GLTF 2.0 // CSG</text>
          </svg>
        )}

        {activeTab === 'ai' && (
          <svg
            className="lp-spec-svg"
            viewBox="0 0 460 300"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            {/* Left Source Scan Frame */}
            <rect x="44" y="48" width="160" height="196" rx="3" fill="var(--specimen-wall-a)" stroke="var(--border-medium)" />
            <text x="54" y="66" fill="var(--text-muted)" fontSize="8.5" fontFamily="JetBrains Mono, monospace">INPUT // RASTER SCAN</text>
            {/* Simulated blueprint scan lines */}
            <rect x="68" y="88" width="112" height="128" stroke="var(--text-secondary)" strokeOpacity="0.4" strokeWidth="6" />
            <line x1="124" y1="88" x2="124" y2="216" stroke="var(--text-secondary)" strokeOpacity="0.4" strokeWidth="4" />
            <line x1="68" y1="154" x2="124" y2="154" stroke="var(--text-secondary)" strokeOpacity="0.4" strokeWidth="4" />
            {/* Scale Calibration Line */}
            <line x1="68" y1="228" x2="180" y2="228" stroke="var(--accent-sky)" strokeWidth="1.5" strokeDasharray="4 3" />
            <circle cx="68" cy="228" r="3" fill="var(--accent-sky)" />
            <circle cx="180" cy="228" r="3" fill="var(--accent-sky)" />
            <text x="124" y="239" fill="var(--accent-sky)" fontSize="8.5" fontFamily="JetBrains Mono, monospace" textAnchor="middle">REF 8.40 m</text>

            {/* Pipeline Vector Arrow */}
            <line x1="214" y1="146" x2="246" y2="146" stroke="var(--accent-primary)" strokeWidth="1.8" />
            <path d="M 240 141 L 247 146 L 240 151" stroke="var(--accent-primary)" strokeWidth="1.8" fill="none" />

            {/* Right Snapped Graph Output */}
            <rect x="256" y="48" width="160" height="196" rx="3" fill="var(--accent-primary-glow)" stroke="var(--accent-primary)" strokeOpacity="0.45" />
            <text x="266" y="66" fill="var(--accent-primary)" fontSize="8.5" fontFamily="JetBrains Mono, monospace">GRAPH // SNAPPED</text>
            <rect x="280" y="88" width="112" height="128" fill="var(--accent-primary-glow)" stroke="var(--lp-plan-wall)" strokeWidth="2.5" />
            <line x1="336" y1="88" x2="336" y2="216" stroke="var(--lp-plan-wall)" strokeWidth="2" />
            <line x1="280" y1="154" x2="336" y2="154" stroke="var(--lp-plan-wall)" strokeWidth="2" />
            {/* Detected Doors & Windows */}
            <line x1="296" y1="88" x2="320" y2="88" stroke="var(--accent-sky)" strokeWidth="3.5" />
            <line x1="336" y1="112" x2="336" y2="132" stroke="var(--accent-primary)" strokeWidth="3.5" />
            <line x1="280" y1="178" x2="280" y2="196" stroke="var(--accent-primary)" strokeWidth="3.5" />
            {/* Vertex Handles */}
            {[[280, 88], [336, 88], [392, 88], [280, 154], [336, 154], [280, 216], [336, 216], [392, 216]].map(([cx, cy], idx) => (
              <circle key={idx} cx={cx} cy={cy} r="2.8" fill="var(--accent-primary)" />
            ))}
            <text x="336" y="236" fill="var(--text-secondary)" fontSize="8.5" fontFamily="JetBrains Mono, monospace" textAnchor="middle">3 ROOMS · 8 WALLS</text>
          </svg>
        )}
      </div>

      {/* Bottom Title Block Strip */}
      <div className="lp-specimen-footer">
        <div className="lp-spec-meta">
          <span className="lp-spec-kv"><strong>SHEET</strong> A-101</span>
          <span className="lp-spec-kv"><strong>GRID</strong> 0.50 m SNAP</span>
          <span className="lp-spec-kv"><strong>EXPORT</strong> .GLB / .JSON</span>
        </div>
        <span className="lp-spec-live">INTERACTIVE WORKSPACE ENGINE</span>
      </div>
    </div>
  );
}

export default function LandingPage({
  onLaunchStudio,
  onLoadTemplate,
  onOpenAiConvert,
  onLoadProject,
  autosaveDraft = null,
  onResumeDraft,
  onDiscardDraft,
  userProfile = null,
  savedProjects = [],
  onOpenProjects,
  onResumeSavedProject,
  onOpenAuth,
  theme = 'dark',
  onToggleTheme,
}) {
  const [specimenTab, setSpecimenTab] = useState('plan');

  const demoVillaTemplate =
    TEMPLATE_CATALOG.find((t) => t.id === 'modernist-villa') ||
    TEMPLATE_CATALOG[1] ||
    TEMPLATE_CATALOG[0];

  const handleOpenAi = () => {
    if (onOpenAiConvert) onOpenAiConvert();
    else onLaunchStudio?.();
  };

  return (
    <div className="lp-root">
      {/* Subtle architectural coordinate grid backdrop */}
      <div className="lp-bg-grid" aria-hidden="true" />

      {/* ── Nav ── */}
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <div className="lp-nav-brand">
            <BrandMark size={28} />
            <span className="lp-brand-name">Envisioner</span>
            <span className="lp-nav-pill">CAD · 3D STUDIO</span>
          </div>

          <nav className="lp-nav-links" aria-label="Primary Navigation">
            <a href="#workflow" className="lp-nav-link">Workflow</a>
            <a href="#capabilities" className="lp-nav-link">Capabilities</a>
            <a href="#templates" className="lp-nav-link">Blueprints</a>
          </nav>

          <div className="lp-nav-actions">
            {onToggleTheme && <ThemeToggle theme={theme} onToggle={onToggleTheme} />}
            {onOpenProjects && (savedProjects.length > 0 || userProfile) && (
              <button
                type="button"
                className="lp-nav-ghost"
                onClick={onOpenProjects}
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>My Projects ({savedProjects.length})</span>
              </button>
            )}
            {onOpenAuth && (
              userProfile ? (
                <button
                  type="button"
                  className="lp-nav-user-pill"
                  onClick={onOpenProjects}
                  title={`Signed in as ${userProfile.email || userProfile.name}`}
                >
                  {userProfile.avatarUrl ? (
                    <img src={userProfile.avatarUrl} alt="" className="lp-nav-avatar" />
                  ) : (
                    <span className="lp-nav-initials">{userProfile.initials}</span>
                  )}
                  <span>{userProfile.name}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="lp-nav-ghost"
                  onClick={onOpenAuth}
                >
                  <LogIn size={14} aria-hidden="true" />
                  <span>Sign In</span>
                </button>
              )
            )}
            {onLoadProject && (
              <button
                type="button"
                className="lp-nav-ghost"
                onClick={onLoadProject}
              >
                <FileJson size={14} aria-hidden="true" />
                <span>Open .JSON</span>
              </button>
            )}
            <button type="button" className="lp-nav-cta" onClick={onLaunchStudio}>
              <span>Open Studio</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* ── Hero ── */}
      <section className="lp-hero">
        <div className="lp-hero-content">
          <div className="lp-hero-eyebrow">
            <span className="lp-eyebrow-dot" aria-hidden="true" />
            <span>ARCHITECTURAL DRAFTING &amp; REAL-TIME 3D BIM</span>
          </div>

          <h1 className="lp-hero-title">
            Draw in plan.<br />
            <span className="lp-hero-title-accent">See it in space.</span>
          </h1>

          <p className="lp-hero-sub">
            Precision 2D floor plan drafting paired with instantaneous 3D volumetric extrusion,
            CSG door and window cutouts, stacked multi-story stairs, and universal GLTF 2.0 export.
          </p>

          <div className="lp-hero-actions">
            <button type="button" className="lp-btn-primary" onClick={onLaunchStudio}>
              <Compass size={16} aria-hidden="true" />
              <span>Open Studio</span>
            </button>

            {demoVillaTemplate && (
              <button
                type="button"
                className="lp-btn-secondary"
                onClick={() => onLoadTemplate(demoVillaTemplate)}
              >
                <Layers size={16} aria-hidden="true" />
                <span>Load Demo Villa</span>
              </button>
            )}

            <button
              type="button"
              className="lp-btn-outline"
              onClick={handleOpenAi}
            >
              <ScanLine size={15} aria-hidden="true" />
              <span>Import Floor Plan</span>
            </button>
          </div>

          {savedProjects.length > 0 && onResumeSavedProject ? (
            <div className="lp-resume-card" role="region" aria-label="Resume latest saved project">
              <div className="lp-resume-info">
                <span className="lp-resume-badge">
                  {savedProjects[0].source === 'cloud' ? (
                    <Cloud size={12} aria-hidden="true" />
                  ) : (
                    <History size={12} aria-hidden="true" />
                  )}
                  <span>
                    {savedProjects[0].source === 'cloud' ? 'CLOUD PROJECT' : 'SAVED WORKSPACE'} ·{' '}
                    {formatRelativeTime(savedProjects[0].updatedAt)}
                  </span>
                </span>
                <div className="lp-resume-meta">
                  <strong>{savedProjects[0].projectName}</strong>
                  <span>
                    {savedProjects[0].floorCount} {savedProjects[0].floorCount === 1 ? 'level' : 'levels'}
                    {' · '}
                    {savedProjects[0].wallCount} walls
                    {savedProjects[0].totalAreaSqm > 0 ? ` · ${Number(savedProjects[0].totalAreaSqm).toFixed(1)} m²` : ''}
                  </span>
                </div>
              </div>
              <div className="lp-resume-actions">
                {savedProjects.length > 1 && onOpenProjects && (
                  <button
                    type="button"
                    className="lp-resume-all-btn"
                    onClick={onOpenProjects}
                  >
                    <span>All ({savedProjects.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  className="lp-resume-btn"
                  onClick={() => onResumeSavedProject(savedProjects[0])}
                >
                  <span>Continue</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            autosaveDraft && onResumeDraft && (
              <div className="lp-resume-card" role="region" aria-label="Recover unsaved local draft">
                <div className="lp-resume-info">
                  <span className="lp-resume-badge">
                    <History size={12} aria-hidden="true" />
                    <span>LOCAL AUTO-SAVE · {formatRelativeTime(autosaveDraft.savedAt)}</span>
                  </span>
                  <div className="lp-resume-meta">
                    <strong>{autosaveDraft.projectName}</strong>
                    <span>
                      {autosaveDraft.summary.floorCount} {autosaveDraft.summary.floorCount === 1 ? 'level' : 'levels'}
                      {' · '}
                      {autosaveDraft.summary.wallCount} walls
                    </span>
                  </div>
                </div>
                <div className="lp-resume-actions">
                  <button type="button" className="lp-resume-btn" onClick={onResumeDraft}>
                    <span>Resume Draft</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                  {onDiscardDraft && (
                    <button
                      type="button"
                      className="lp-resume-dismiss"
                      onClick={onDiscardDraft}
                      title="Discard saved draft"
                      aria-label="Discard saved draft"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )
          )}

          <div className="lp-hero-specs" aria-label="Studio technical highlights">
            <div className="lp-spec-item">
              <span className="lp-spec-val">0.1–0.5 m</span>
              <span className="lp-spec-lbl">Grid &amp; Object Snap</span>
            </div>
            <div className="lp-spec-divider" aria-hidden="true" />
            <div className="lp-spec-item">
              <span className="lp-spec-val">CSG</span>
              <span className="lp-spec-lbl">Boolean Wall Openings</span>
            </div>
            <div className="lp-spec-divider" aria-hidden="true" />
            <div className="lp-spec-item">
              <span className="lp-spec-val">SAT</span>
              <span className="lp-spec-lbl">Collision &amp; Wall Clamping</span>
            </div>
            <div className="lp-spec-divider" aria-hidden="true" />
            <div className="lp-spec-item">
              <span className="lp-spec-val">.GLB</span>
              <span className="lp-spec-lbl">GLTF 2.0 Scene Export</span>
            </div>
          </div>
        </div>

        <div className="lp-hero-visual">
          <ArchitecturalSpecimen activeTab={specimenTab} onTabChange={setSpecimenTab} />
        </div>
      </section>

      {/* ── Three Ways In Strip ── */}
      <section id="workflow" className="lp-ways-section" aria-label="Starting workflows">
        <div className="lp-ways-strip">
          <div className="lp-way-item">
            <div className="lp-way-head">
              <span className="lp-way-num">01</span>
              <span className="lp-way-kicker">BLANK SHEET</span>
            </div>
            <h2 className="lp-way-title">Draw from scratch</h2>
            <p className="lp-way-desc">
              Draft connected wall segments on the snap grid. Closed loops automatically generate floor slabs and editable roofs in 3D.
            </p>
            <button type="button" className="lp-way-btn" onClick={onLaunchStudio}>
              <span>Start drafting</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>

          <div className="lp-way-item">
            <div className="lp-way-head">
              <span className="lp-way-num">02</span>
              <span className="lp-way-kicker">VERIFIED BLUEPRINTS</span>
            </div>
            <h2 className="lp-way-title">Start from a template</h2>
            <p className="lp-way-desc">
              Load complete single-story studios, modernist villas, or stacked penthouses with calibrated stairs and interior zones.
            </p>
            <a href="#templates" className="lp-way-btn">
              <span>Browse blueprints</span>
              <ArrowRight size={13} aria-hidden="true" />
            </a>
          </div>

          <div className="lp-way-item">
            <div className="lp-way-head">
              <span className="lp-way-num">03</span>
              <span className="lp-badge-experimental">Experimental</span>
            </div>
            <h2 className="lp-way-title">Floor plan to 3D draft</h2>
            <p className="lp-way-desc">
              Upload a clean PNG, JPG, or WEBP floor plan, calibrate a reference wall length, inspect extracted vectors, and send to Studio.
            </p>
            <button type="button" className="lp-way-btn" onClick={handleOpenAi}>
              <span>Open AI Converter</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* ── Core Architecture Capabilities ── */}
      <section id="capabilities" className="lp-section">
        <div className="lp-section-header">
          <div className="lp-section-eyebrow">SYSTEM ARCHITECTURE</div>
          <h2 className="lp-section-title">Precision geometry from first wall stroke to GLB export</h2>
          <p className="lp-section-sub">
            Every architectural primitive shares a single parametric source of truth across the 2D drafting board and Three.js spatial viewport.
          </p>
        </div>

        <div className="lp-cap-grid">
          <div className="lp-cap-card">
            <div className="lp-cap-icon"><Compass size={18} aria-hidden="true" /></div>
            <h3 className="lp-cap-title">Closed-Loop Graph Solver</h3>
            <p className="lp-cap-desc">
              Traverses snapped endpoints and T-junction partitions in real time to detect enclosed room polygons and render slabs automatically.
            </p>
          </div>

          <div className="lp-cap-card">
            <div className="lp-cap-icon"><DoorOpen size={18} aria-hidden="true" /></div>
            <h3 className="lp-cap-title">CSG Wall Fenestration</h3>
            <p className="lp-cap-desc">
              Doors and windows sit along host wall vectors and subtract true volumetric openings in 3D with mitered frames, sills, and glazing.
            </p>
          </div>

          <div className="lp-cap-card">
            <div className="lp-cap-icon"><ShieldCheck size={18} aria-hidden="true" /></div>
            <h3 className="lp-cap-title">SAT Spatial Validation</h3>
            <p className="lp-cap-desc">
              Separating Axis Theorem bounds check furniture wall clamping, stairwell ceiling cutouts, and multi-floor cantilever support live.
            </p>
          </div>

          <div className="lp-cap-card">
            <div className="lp-cap-icon"><Box size={18} aria-hidden="true" /></div>
            <h3 className="lp-cap-title">Portable JSON &amp; GLTF 2.0</h3>
            <p className="lp-cap-desc">
              Save schema-versioned projects losslessly as JSON or export multi-floor scenes as standard binary .GLB files for external 3D pipelines.
            </p>
          </div>
        </div>
      </section>

      {/* ── Starter Blueprints Showcase ── */}
      <section id="templates" className="lp-section lp-section-alt">
        <div className="lp-section-header">
          <div className="lp-section-eyebrow">STARTER BLUEPRINTS</div>
          <h2 className="lp-section-title">Architectural Templates</h2>
          <p className="lp-section-sub">
            Rendered directly from each project&apos;s underlying wall, door, window, and stair vectors. Click any blueprint to inspect it in Studio.
          </p>
        </div>

        <div className="lp-templates-grid" role="region" aria-label="Template catalog">
          {TEMPLATE_CATALOG.map((tpl, idx) => (
            <article className="lp-tpl-card" key={tpl.id}>
              <div className="lp-tpl-preview-box">
                <span className="lp-tpl-sheet-tag">SHEET 0{idx + 1}</span>
                <TemplatePlanPreview project={tpl.project} />
              </div>

              <div className="lp-tpl-body">
                <div className="lp-tpl-title-row">
                  <h3 className="lp-tpl-title">{tpl.title}</h3>
                  <span className="lp-tpl-area">~{tpl.areaSqm} m²</span>
                </div>
                <p className="lp-tpl-desc">{tpl.description}</p>

                <dl className="lp-tpl-specs">
                  <div className="lp-tpl-spec">
                    <dt>Levels</dt>
                    <dd>{tpl.floors} {tpl.floors === 1 ? 'Floor' : 'Floors'}</dd>
                  </div>
                  <div className="lp-tpl-spec">
                    <dt>Roof</dt>
                    <dd>{tpl.roofType}</dd>
                  </div>
                  <div className="lp-tpl-spec">
                    <dt>Circulation</dt>
                    <dd>{tpl.stairType || 'Single-Level'}</dd>
                  </div>
                </dl>

                <button
                  type="button"
                  className="lp-tpl-action-btn"
                  onClick={() => onLoadTemplate(tpl)}
                >
                  <span>Open Blueprint in Studio</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* ── Footer ── */}
      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div className="lp-footer-brand">
            <BrandMark size={24} />
            <span className="lp-brand-name">Envisioner</span>
          </div>
          <p className="lp-footer-copy">
            2D Architectural Drafting · Real-Time 3D Extrusion · GLTF 2.0 Export
          </p>
          <button type="button" className="lp-footer-cta" onClick={onLaunchStudio}>
            <span>Launch Studio</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>
  );
}
