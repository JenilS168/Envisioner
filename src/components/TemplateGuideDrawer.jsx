import React, { useState } from 'react';
import {
  ArrowUpFromLine,
  BookOpen,
  Box,
  ChevronDown,
  ChevronRight,
  DoorOpen,
  Grid,
  Info,
  Layers,
  Sofa,
  X,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Step definitions — architectural guide content
// ---------------------------------------------------------------------------
const STEPS = [
  {
    id: 'walls',
    icon: <Grid size={14} />,
    title: 'Outer Wall Enclosure',
    summary: 'Closed polygon from connected walls',
    content: (
      <>
        <p>
          Walls drawn on the 2D canvas <strong>snap at their endpoints</strong> to form
          a closed polygon. Envisioner traverses the wall graph automatically — the moment
          endpoints enclose a loop, a <em>room slab</em> extrudes into the 3D scene.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Select any wall to refine its <strong>Height</strong>, <strong>Thickness</strong>, or surface material in the Inspector.
          </span>
        </p>
      </>
    ),
  },
  {
    id: 'zones',
    icon: <Layers size={14} />,
    title: 'Interior Spatial Zoning',
    summary: 'T-junction divider walls',
    content: (
      <>
        <p>
          Interior partition walls split the outer loop into sub-rooms using T-junction graph resolution, updating floor polygons dynamically on every edit.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Partition walls inherit floor slabs cleanly and host independent doors.
          </span>
        </p>
      </>
    ),
  },
  {
    id: 'stairs',
    icon: <ArrowUpFromLine size={14} />,
    title: 'Vertical Circulation (Stairs)',
    summary: 'Floor-to-floor L-Shape / U-Shape volumes',
    content: (
      <>
        <p>
          Stairs bridge stacked levels parametrically. Upper-floor slab cutouts are automatically punctured directly over each stair&apos;s SAT footprint polygon.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Switch to <strong>3D: All Levels</strong> in the top Levels bar to inspect stacked stairwell openings.
          </span>
        </p>
      </>
    ),
  },
  {
    id: 'openings',
    icon: <DoorOpen size={14} />,
    title: 'Fenestration (Doors & Windows)',
    summary: 'CSG cutouts hosted along wall vectors',
    content: (
      <>
        <p>
          Doors and windows bind to host wall segments as fractional offsets (0–1) and perform true volumetric <strong>CSG subtractions</strong> in 3D with mitered frames and glazing.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Press <kbd>D</kbd> for Doors or <kbd>N</kbd> for Windows, then click any wall segment to place.
          </span>
        </p>
      </>
    ),
  },
  {
    id: 'furniture',
    icon: <Sofa size={14} />,
    title: 'Spatial Furnishing & Wall Clamping',
    summary: 'SAT collision checks with boundary clamping',
    content: (
      <>
        <p>
          Furniture volumes validate overlaps using the <strong>Separating Axis Theorem (SAT)</strong> and clamp smoothly flush against interior wall surfaces while dragging.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Press <kbd>F</kbd> to place furniture inside rooms, and press <kbd>R</kbd> in Select mode to rotate 15°.
          </span>
        </p>
      </>
    ),
  },
  {
    id: 'roof',
    icon: <Box size={14} />,
    title: 'Roof Architecture & GLB Export',
    summary: 'Flat / pitched hip roofs + GLTF 2.0 binary',
    content: (
      <>
        <p>
          Select any closed floor slab, enable a roof in the <strong>Structure</strong> tab, and switch between Flat slabs and pitched roofs with adjustable ridge height.
        </p>
        <p className="guide-tip">
          <Info size={12} aria-hidden="true" />
          <span>
            Click <strong>Export .GLB</strong> anytime to download a standards-compliant multi-floor 3D binary scene.
          </span>
        </p>
      </>
    ),
  },
];

function AccordionStep({ step, index, isOpen, onToggle }) {
  return (
    <div className={`guide-step ${isOpen ? 'guide-step-open' : ''}`}>
      <button
        type="button"
        className="guide-step-header"
        onClick={onToggle}
        aria-expanded={isOpen}
      >
        <span className="guide-step-num">{String(index + 1).padStart(2, '0')}</span>
        <span className="guide-step-icon">{step.icon}</span>
        <span className="guide-step-title-wrap">
          <span className="guide-step-title">{step.title}</span>
          <span className="guide-step-summary">{step.summary}</span>
        </span>
        <span className="guide-step-chevron">
          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </button>
      {isOpen && <div className="guide-step-body">{step.content}</div>}
    </div>
  );
}

export default function TemplateGuideDrawer({ template, onClose }) {
  const [openStep, setOpenStep] = useState(0);

  if (!template) return null;

  function toggleStep(idx) {
    setOpenStep((prev) => (prev === idx ? -1 : idx));
  }

  return (
    <aside
      className="guide-drawer"
      role="complementary"
      aria-label="Template architectural guide"
    >
      <div className="guide-drawer-header">
        <div className="guide-drawer-title-row">
          <BookOpen size={14} className="guide-drawer-icon" aria-hidden="true" />
          <span className="guide-drawer-title">Blueprint Architecture</span>
        </div>
        <div className="guide-drawer-sub">{template.title}</div>
        <button
          type="button"
          className="guide-drawer-close"
          onClick={onClose}
          title="Close guide"
          aria-label="Close guide"
        >
          <X size={14} />
        </button>
      </div>

      <div className="guide-stats-row">
        <div className="guide-stat-pill">
          <span className="guide-stat-val">{template.floors}</span>
          <span className="guide-stat-label">Floors</span>
        </div>
        <div className="guide-stat-pill">
          <span className="guide-stat-val">~{template.areaSqm}</span>
          <span className="guide-stat-label">m²</span>
        </div>
        {template.stairType && (
          <div className="guide-stat-pill">
            <span className="guide-stat-val">{template.stairType}</span>
            <span className="guide-stat-label">Stair</span>
          </div>
        )}
        <div className="guide-stat-pill">
          <span className="guide-stat-val">{template.roofType}</span>
          <span className="guide-stat-label">Roof</span>
        </div>
      </div>

      <div className="guide-steps-list">
        {STEPS.map((step, i) => (
          <AccordionStep
            key={step.id}
            step={step}
            index={i}
            isOpen={openStep === i}
            onToggle={() => toggleStep(i)}
          />
        ))}
      </div>

      <div className="guide-footer">
        <Info size={12} aria-hidden="true" />
        <span>Select any wall, slab, or stair in 2D/3D to inspect parameters.</span>
      </div>
    </aside>
  );
}
