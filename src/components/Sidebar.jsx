import React, { useState, useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Layers,
  ListOrdered,
  Palette,
  RectangleHorizontal,
  Search,
  Sliders,
  Square,
} from 'lucide-react';
import { FURNITURE_CATEGORIES, FURNITURE_CATALOG } from '../utils/furniture';
import { STAIR_CATALOG, calculateStepCount } from '../utils/stairs';
import {
  DOOR_STYLE_OPTIONS,
  WINDOW_STYLE_OPTIONS,
  getDoorStyleId,
  getWindowStyleId,
} from '../utils/openings';

// ---------------------------------------------------------------------------
// ColorRow — three-phase commit swatch + hex code + native color picker
// ---------------------------------------------------------------------------
function ColorRow({ label, value, onSnapshot, onChange, onCommit }) {
  const latestRef = useRef(value);
  const safeHex = String(value || '#888888').toUpperCase();

  return (
    <div className="color-row">
      <span className="form-label">{label}</span>
      <label className="color-picker-chip" title={`Change ${label}`}>
        <span className="color-swatch" style={{ background: value }} />
        <span className="color-hex">{safeHex}</span>
        <input
          type="color"
          value={value}
          onFocus={() => {
            latestRef.current = value;
            onSnapshot?.();
          }}
          onChange={(e) => {
            latestRef.current = e.target.value;
            onChange?.(e.target.value);
          }}
          onBlur={() => onCommit?.(latestRef.current)}
          className="color-input-hidden"
          aria-label={label}
        />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PresetSelect — discrete dropdown
// ---------------------------------------------------------------------------
function PresetSelect({ label, value, onChange, options }) {
  return (
    <div className="form-group">
      <label className="form-label">{label}</label>
      <select className="form-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RangeRow — slider with percentage track fill and tabular mono value badge
// ---------------------------------------------------------------------------
function RangeRow({
  label,
  displayValue,
  value,
  min,
  max,
  step,
  onSnapshot,
  onChange,
  onCommit,
  hints,
}) {
  const latestRef = useRef(value);
  const minN = parseFloat(min);
  const maxN = parseFloat(max);
  const valN = parseFloat(value);
  const pct = maxN > minN ? Math.max(0, Math.min(100, ((valN - minN) / (maxN - minN)) * 100)) : 0;

  return (
    <div className="form-group">
      <div className="form-label-row">
        <label className="form-label">{label}</label>
        <span className="form-value-badge">{displayValue}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        className="form-slider"
        value={value}
        style={{ '--range-pct': `${pct}%` }}
        onMouseDown={() => {
          latestRef.current = value;
          onSnapshot?.();
        }}
        onChange={(e) => {
          latestRef.current = e.target.value;
          onChange?.(e.target.value);
        }}
        onMouseUp={() => onCommit?.(latestRef.current)}
        onPointerUp={() => onCommit?.(latestRef.current)}
      />
      {hints && <div className="slider-hints">{hints}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SwitchRow — restrained architectural toggle switch
// ---------------------------------------------------------------------------
function SwitchRow({ id, label, checked, onChange }) {
  return (
    <label htmlFor={id} className="switch-row">
      <span className="form-label" style={{ margin: 0 }}>{label}</span>
      <span className={`cad-switch ${checked ? 'checked' : ''}`}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="cad-switch-input"
        />
        <span className="cad-switch-thumb" />
      </span>
    </label>
  );
}

const WALL_PRESETS = [
  { value: 'plain', label: 'Plain Plaster' },
  { value: 'brick', label: 'Masonry Brick' },
  { value: 'concrete', label: 'Architectural Concrete' },
  { value: 'wood', label: 'Timber Cladding' },
];

const ROOF_PRESETS = [
  { value: 'plain', label: 'Plain Matte' },
  { value: 'tiles', label: 'Ceramic Tiles' },
  { value: 'metal', label: 'Standing Seam Metal' },
];

const TABS = [
  { id: 'roof', label: 'Structure', icon: Layers },
  { id: 'materials', label: 'Materials', icon: Palette },
  { id: 'furniture', label: 'Furnish', icon: Box },
  { id: 'stairs', label: 'Stairs', icon: ListOrdered },
];

export default function Sidebar({
  selectedId,
  walls = [],
  doors = [],
  windows = [],
  closedLoops = [],
  rooms = [],
  materials = {},
  furniture = [],
  selectedDoorStyle = 'single',
  selectedWindowStyle = 'casement',
  selectedFurnitureType = 'bed',
  mode,
  snapRotation = true,

  // Discrete callbacks
  onUpdateRoomName,
  onUpdateRoomRoof,
  onApplyWallMaterialToAll,
  onApplyRoofMaterialToAll,
  onSelectDoorStyle,
  onSelectWindowStyle,
  onUpdateDoorProps,
  onUpdateWindowProps,
  onSelectFurnitureType,
  onSelectStairType,
  onToggleDoor,
  onToggleWindow,
  onFlipDoorHinge,
  onFlipDoorSwing,

  // Wall material
  onWallMatStart,
  onUpdateWallMaterial,
  onCommitWallMaterial,

  // Wall dimensions
  onWallDimStart,
  onUpdateWallDimensions,
  onCommitWallDimensions,

  // Roof material
  onRoofMatStart,
  onUpdateRoomRoofMaterial,
  onCommitRoofMaterial,

  // Roof height
  onRoofHeightStart,
  onUpdateRoomRoofHeight,
  onCommitRoofHeight,

  // Floor color
  onFloorColorStart,
  onUpdateRoomFloor,
  onCommitRoomFloor,

  // Global materials
  onGlobalMatStart,
  onUpdateMaterials,
  onCommitMaterials,

  // Furniture
  onFurnColorStart,
  onUpdateFurnitureColor,
  onCommitFurnitureColor,
  onFurnScaleStart,
  onUpdateFurnitureScale,
  onCommitFurnitureScale,

  // Stairs
  onStairColorStart,
  onUpdateStairColor,
  onCommitStairColor,
  onStairDimStart,
  onUpdateStairDimensions,
  onCommitStairDimensions,
  onStairTurnChange,

  // Floor context
  activeFloorIndex = 0,
  totalFloors = 1,
  floorHeight = 3,
  stairs = [],
  selectedStairType = 'straight',

  // Misc
  onToggleSnapRotation,
  isOpen = true,
  hideMobileFab = false,
  onToggleOpen,
}) {
  const [activeTab, setActiveTab] = useState('roof');
  const [furnCategory, setFurnCategory] = useState('All');
  const [furnQuery, setFurnQuery] = useState('');
  const [prevMode, setPrevMode] = useState(mode);
  const [prevSelectedId, setPrevSelectedId] = useState(selectedId);

  if (mode !== prevMode) {
    setPrevMode(mode);
    if (mode === 'furniture') setActiveTab('furniture');
    else if (mode === 'stairs') setActiveTab('stairs');
    else if (mode === 'door' || mode === 'window') setActiveTab('roof');
  }

  if (selectedId !== prevSelectedId) {
    setPrevSelectedId(selectedId);
    if (selectedId) {
      if (furniture.some((f) => f.id === selectedId)) {
        setActiveTab('furniture');
      } else if (stairs.some((s) => s.id === selectedId)) {
        setActiveTab('stairs');
      } else if (doors.some((d) => d.id === selectedId) || windows.some((w) => w.id === selectedId)) {
        setActiveTab('roof');
      } else if (walls.some((w) => w.id === selectedId) && activeTab !== 'materials' && activeTab !== 'roof') {
        setActiveTab('materials');
      } else if (closedLoops.some((l) => l.id === selectedId) && activeTab !== 'materials' && activeTab !== 'roof') {
        setActiveTab('roof');
      }
    }
  }

  const hasClosedLoop = closedLoops.length > 0;

  // Identify selected entity
  const selectedWall = walls.find((w) => w.id === selectedId) || null;
  const selectedLoop = closedLoops.find((l) => l.id === selectedId) || null;
  const selectedRoomData = rooms.find((r) => r.id === selectedId) || null;
  const selectedDoor = doors.find((d) => d.id === selectedId) || null;
  const selectedWindow = windows.find((w) => w.id === selectedId) || null;
  const selectedFurniture = furniture.find((f) => f.id === selectedId) || null;
  const selectedStair = stairs.find((s) => s.id === selectedId) || null;

  // Dynamic inspector selection tag
  let selectionTag = 'FLOOR DEFAULTS';
  if (selectedWall) selectionTag = 'WALL';
  else if (selectedLoop) selectionTag = `ROOM · ${selectedLoop.area.toFixed(1)}m²`;
  else if (selectedDoor) selectionTag = 'DOOR';
  else if (selectedWindow) selectionTag = 'WINDOW';
  else if (selectedFurniture) {
    selectionTag = (FURNITURE_CATALOG[selectedFurniture.type]?.label || selectedFurniture.type).toUpperCase();
  } else if (selectedStair) selectionTag = 'STAIRCASE';

  const defaultRoof = { enabled: false, type: 'flat', height: 1.5 };
  const currentRoof = selectedRoomData?.roof ?? defaultRoof;

  const wallMatColor = selectedWall?.material?.color ?? materials.wallColor ?? '#d6c2a1';
  const wallMatPreset = selectedWall?.material?.preset ?? materials.wallPreset ?? 'plain';
  const wallHeight = selectedWall?.height ?? 3;
  const wallThickness = selectedWall?.thickness ?? 0.2;
  const wallLength = selectedWall
    ? Math.hypot(selectedWall.end.x - selectedWall.start.x, selectedWall.end.y - selectedWall.start.y)
    : 0;

  const roofColor = currentRoof?.color ?? materials.roofColor ?? '#555555';
  const roofPreset = currentRoof?.preset ?? materials.roofPreset ?? 'plain';
  const currentFloorColor = selectedRoomData?.floorColor || '#94a3b8';

  function handleRoofTypeChange(e) {
    if (!selectedLoop) return;
    onUpdateRoomRoof?.(selectedLoop.id, { ...currentRoof, type: e.target.value });
  }
  function handleToggleRoof() {
    if (!selectedLoop) return;
    onUpdateRoomRoof?.(selectedLoop.id, { ...currentRoof, enabled: !currentRoof.enabled });
  }

  return (
    <>
      {isOpen && (
        <div
          className="sidebar-mobile-backdrop"
          onClick={onToggleOpen}
          aria-hidden="true"
        />
      )}
      {!isOpen && !hideMobileFab && (
        <button
          type="button"
          className="sidebar-mobile-fab"
          onClick={onToggleOpen}
          aria-label="Open Inspector & Library"
        >
          <Sliders size={14} aria-hidden="true" />
          <span>{selectedId ? 'Edit Item' : 'Library'}</span>
        </button>
      )}
      <aside className={`sidebar ${isOpen ? 'sidebar-open' : 'sidebar-collapsed'}`} aria-label="Property Inspector">
      {/* Docked Sidebar Header */}
      <div className="sidebar-top-bar">
        {isOpen && (
          <div className="sidebar-title-wrap">
            <Sliders size={14} className="text-accent" aria-hidden="true" />
            <span className="sidebar-title-text">Inspector</span>
            <span className="sidebar-sel-pill">{selectionTag}</span>
          </div>
        )}
        <button
          type="button"
          className="sidebar-toggle-btn btn-icon btn-xs"
          onClick={onToggleOpen}
          title={isOpen ? 'Collapse Inspector' : 'Expand Inspector'}
          aria-label={isOpen ? 'Collapse Inspector' : 'Expand Inspector'}
        >
          {isOpen ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>
      </div>

      {/* Collapsed Quick-Jump Icon Rail */}
      {!isOpen && (
        <div className="sidebar-collapsed-rail">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`sidebar-rail-tab ${active ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab(tab.id);
                  onToggleOpen?.();
                }}
                title={`${tab.label} Inspector`}
                aria-label={`${tab.label} Inspector`}
              >
                <Icon size={16} />
              </button>
            );
          })}
        </div>
      )}

      {isOpen && (
        <div className="sidebar-content">
          {/* Tab Switcher */}
          <div className="tab-bar" role="tablist" aria-label="Inspector Categories">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`tab-btn ${active ? 'tab-btn-active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ============================================================
              TAB: Structure & Roof
          ============================================================ */}
          {activeTab === 'roof' && (
            <div className="sidebar-section">
              <div className={`status-badge ${hasClosedLoop ? 'status-success' : 'status-warning'}`}>
                {hasClosedLoop ? (
                  <>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>
                      {closedLoops.length} closed {closedLoops.length === 1 ? 'room' : 'rooms'} enclosed
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>Connect walls into a closed loop to generate floor &amp; roof</span>
                  </>
                )}
              </div>

              {/* Quick Contextual Card when Wall Selected */}
              {selectedWall && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      <Square size={13} aria-hidden="true" />
                      <span>Selected Wall</span>
                    </span>
                    <span className="prop-mono-chip">{wallLength.toFixed(2)} m</span>
                  </div>
                  <div className="prop-kv-grid">
                    <div className="prop-kv">
                      <span>Height</span>
                      <strong>{wallHeight.toFixed(1)} m</strong>
                    </div>
                    <div className="prop-kv">
                      <span>Thickness</span>
                      <strong>{(wallThickness * 100).toFixed(0)} cm</strong>
                    </div>
                    <div className="prop-kv">
                      <span>Finish</span>
                      <strong style={{ textTransform: 'capitalize' }}>{wallMatPreset}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs apply-all-btn"
                    onClick={() => setActiveTab('materials')}
                  >
                    Edit Wall Dimensions &amp; Finish
                  </button>
                </div>
              )}

              {/* Active Door / Window Placement Style Selector */}
              {(mode === 'door' || mode === 'window') && !selectedDoor && !selectedWindow && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      {mode === 'door' ? <DoorOpen size={13} /> : <RectangleHorizontal size={13} />}
                      <span>{mode === 'door' ? 'Door Assembly Type' : 'Window Glazing Type'}</span>
                    </span>
                    <span className="prop-mono-chip">PLACE MODE</span>
                  </div>
                  <div className="opening-style-grid">
                    {(mode === 'door' ? DOOR_STYLE_OPTIONS : WINDOW_STYLE_OPTIONS).map((opt) => {
                      const activeStyle = mode === 'door' ? selectedDoorStyle : selectedWindowStyle;
                      const isActive = activeStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`opening-style-btn ${isActive ? 'is-active' : ''}`}
                          onClick={() =>
                            mode === 'door'
                              ? onSelectDoorStyle?.(opt.id)
                              : onSelectWindowStyle?.(opt.id)
                          }
                          title={opt.description}
                        >
                          <strong>{opt.label}</strong>
                          <span>{opt.defaultWidth.toFixed(1)}×{opt.defaultHeight.toFixed(1)}m</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick Contextual Card when Door / Window Selected */}
              {(selectedDoor || selectedWindow) && (() => {
                const isDoor = Boolean(selectedDoor);
                const entity = selectedDoor || selectedWindow;
                const currentStyle = isDoor ? getDoorStyleId(entity) : getWindowStyleId(entity);
                const styleOptions = isDoor ? DOOR_STYLE_OPTIONS : WINDOW_STYLE_OPTIONS;
                return (
                  <div className="prop-card">
                    <div className="prop-card-head">
                      <span className="prop-card-title">
                        {isDoor ? <DoorOpen size={13} /> : <RectangleHorizontal size={13} />}
                        <span>{isDoor ? 'Selected Door' : 'Selected Window'}</span>
                      </span>
                      <span className="prop-mono-chip">
                        {Math.round((entity.position ?? 0.5) * 100)}%
                      </span>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="opening-style-select">
                        {isDoor ? 'Door Type' : 'Window Type'}
                      </label>
                      <select
                        id="opening-style-select"
                        className="form-select"
                        value={currentStyle}
                        onChange={(e) => {
                          const nextOpt = styleOptions.find((o) => o.id === e.target.value);
                          if (!nextOpt) return;
                          if (isDoor) {
                            onUpdateDoorProps?.(entity.id, {
                              style: nextOpt.id,
                              width: nextOpt.defaultWidth,
                              height: nextOpt.defaultHeight,
                            });
                          } else {
                            onUpdateWindowProps?.(entity.id, {
                              style: nextOpt.id,
                              width: nextOpt.defaultWidth,
                              height: nextOpt.defaultHeight,
                              sillHeight: nextOpt.defaultSillHeight,
                            });
                          }
                        }}
                      >
                        {styleOptions.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label} ({o.defaultWidth.toFixed(2)}m × {o.defaultHeight.toFixed(2)}m)
                          </option>
                        ))}
                      </select>
                    </div>

                    <RangeRow
                      label="Opening Width"
                      displayValue={`${(entity.width ?? 0.9).toFixed(2)} m`}
                      value={entity.width ?? 0.9}
                      min="0.5"
                      max="3.2"
                      step="0.05"
                      onChange={(val) =>
                        isDoor
                          ? onUpdateDoorProps?.(entity.id, { width: parseFloat(val) }, true)
                          : onUpdateWindowProps?.(entity.id, { width: parseFloat(val) }, true)
                      }
                      onCommit={(val) =>
                        isDoor
                          ? onUpdateDoorProps?.(entity.id, { width: parseFloat(val) }, false)
                          : onUpdateWindowProps?.(entity.id, { width: parseFloat(val) }, false)
                      }
                      hints={
                        <>
                          <span>0.5 m</span>
                          <span>3.2 m</span>
                        </>
                      }
                    />

                    <RangeRow
                      label="Opening Height"
                      displayValue={`${(entity.height ?? (isDoor ? 2.1 : 1.0)).toFixed(2)} m`}
                      value={entity.height ?? (isDoor ? 2.1 : 1.0)}
                      min="0.4"
                      max="2.7"
                      step="0.05"
                      onChange={(val) =>
                        isDoor
                          ? onUpdateDoorProps?.(entity.id, { height: parseFloat(val) }, true)
                          : onUpdateWindowProps?.(entity.id, { height: parseFloat(val) }, true)
                      }
                      onCommit={(val) =>
                        isDoor
                          ? onUpdateDoorProps?.(entity.id, { height: parseFloat(val) }, false)
                          : onUpdateWindowProps?.(entity.id, { height: parseFloat(val) }, false)
                      }
                      hints={
                        <>
                          <span>0.4 m</span>
                          <span>2.7 m</span>
                        </>
                      }
                    />

                    {!isDoor && (
                      <RangeRow
                        label="Sill Elevation"
                        displayValue={`${(entity.sillHeight ?? 0.9).toFixed(2)} m`}
                        value={entity.sillHeight ?? 0.9}
                        min="0.1"
                        max="2.3"
                        step="0.05"
                        onChange={(val) =>
                          onUpdateWindowProps?.(entity.id, { sillHeight: parseFloat(val) }, true)
                        }
                        onCommit={(val) =>
                          onUpdateWindowProps?.(entity.id, { sillHeight: parseFloat(val) }, false)
                        }
                        hints={
                          <>
                            <span>0.1 m</span>
                            <span>2.3 m</span>
                          </>
                        }
                      />
                    )}

                    {selectedDoor && (
                      <div className="door-actions-stack">
                        {onToggleDoor && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs apply-all-btn"
                            onClick={() => onToggleDoor(selectedDoor.id)}
                          >
                            {selectedDoor.isOpen ? 'Close Door Leaf' : 'Open / Slide Door'}
                          </button>
                        )}
                        {(onFlipDoorHinge || onFlipDoorSwing) && (
                          <div className="door-flip-row">
                            {onFlipDoorHinge && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                onClick={() => onFlipDoorHinge(selectedDoor.id)}
                                title="Flip hinge or slide edge between left and right"
                              >
                                Side: {selectedDoor.hingeSide === 'right' ? 'Right' : 'Left'}
                              </button>
                            )}
                            {onFlipDoorSwing && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                onClick={() => onFlipDoorSwing(selectedDoor.id)}
                                title="Flip swing direction between inside and outside"
                              >
                                Swing: {selectedDoor.swingDir === -1 ? 'Reversed' : 'Standard'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedWindow && onToggleWindow && (
                      <div className="door-actions-stack">
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs apply-all-btn"
                          onClick={() => onToggleWindow(selectedWindow.id)}
                        >
                          {selectedWindow.isOpen ? 'Close Window' : 'Open / Tilt Window'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Room / Roof Configuration */}
              <div className="section-title">
                <Layers size={13} aria-hidden="true" />
                <span>Roof Configuration</span>
              </div>

              {!selectedLoop ? (
                <div className="info-card">
                  <p className="text-xs text-muted">
                    Select any enclosed room slab in 2D or 3D to toggle its roof assembly and configure pitch geometry.
                  </p>
                </div>
              ) : (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">Selected Enclosure</span>
                    <span className="prop-mono-chip">{selectedLoop.area.toFixed(1)} m²</span>
                  </div>

                  <div className="form-group">
                    <label htmlFor="room-zone-name-input" className="form-label">
                      Room Zone Name
                    </label>
                    <input
                      id="room-zone-name-input"
                      type="text"
                      className="auth-input room-name-input"
                      placeholder="e.g. Living Room, Kitchen, Master Suite"
                      value={selectedRoomData?.name || ''}
                      onChange={(e) => onUpdateRoomName?.(selectedLoop.id, e.target.value)}
                    />
                    <div className="room-preset-chips" aria-label="Quick room labels">
                      {['Living Room', 'Kitchen', 'Dining', 'Bedroom', 'Master Bath', 'Study', 'Foyer'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`room-preset-chip ${selectedRoomData?.name === preset ? 'is-active' : ''}`}
                          onClick={() => onUpdateRoomName?.(selectedLoop.id, preset)}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`btn ${currentRoof.enabled ? 'btn-danger' : 'btn-primary'}`}
                    style={{ width: '100%' }}
                    onClick={handleToggleRoof}
                  >
                    {currentRoof.enabled ? 'Remove Roof Assembly' : 'Add Roof Assembly'}
                  </button>

                  {currentRoof.enabled && (
                    <>
                      <div className="form-group">
                        <label htmlFor="roof-type-select" className="form-label">
                          Roof Profile
                        </label>
                        <select
                          id="roof-type-select"
                          className="form-select"
                          value={currentRoof.type || 'flat'}
                          onChange={handleRoofTypeChange}
                        >
                          <option value="flat">Flat Slab Roof</option>
                          <option value="gable">Pitched Hip Roof</option>
                        </select>
                      </div>

                      {currentRoof.type === 'gable' && (
                        <RangeRow
                          label="Ridge Elevation"
                          displayValue={`${(currentRoof.height || 1.5).toFixed(1)} m`}
                          value={currentRoof.height || 1.5}
                          min="0.5"
                          max="3.5"
                          step="0.1"
                          onSnapshot={() => onRoofHeightStart && onRoofHeightStart()}
                          onChange={(val) =>
                            onUpdateRoomRoofHeight &&
                            onUpdateRoomRoofHeight(selectedLoop.id, {
                              ...currentRoof,
                              height: parseFloat(val),
                            })
                          }
                          onCommit={(val) =>
                            onCommitRoofHeight &&
                            onCommitRoofHeight(selectedLoop.id, {
                              ...currentRoof,
                              height: parseFloat(val),
                            })
                          }
                          hints={
                            <>
                              <span>0.5 m</span>
                              <span>3.5 m</span>
                            </>
                          }
                        />
                      )}

                      <p className="text-xs text-muted">
                        {currentRoof.type === 'gable'
                          ? 'Hip geometry adapts along the selected room perimeter polygon.'
                          : 'Beveled structural roof slab spanning the active room boundary.'}
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ============================================================
              TAB: Materials
          ============================================================ */}
          {activeTab === 'materials' && (
            <div className="sidebar-section">
              {!selectedWall && !selectedLoop && (
                <div className="info-card context-hint">
                  <AlertTriangle size={14} style={{ color: 'var(--accent-warning)', flexShrink: 0 }} />
                  <p className="text-xs text-muted">
                    Select a <strong>wall</strong> or <strong>room slab</strong> to customize instance materials, or configure floor defaults below.
                  </p>
                </div>
              )}

              {selectedWall && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      <Square size={13} aria-hidden="true" />
                      <span>Selected Wall</span>
                    </span>
                    <span className="prop-mono-chip">{wallLength.toFixed(2)} m</span>
                  </div>

                  <PresetSelect
                    label="Surface Finish"
                    value={wallMatPreset}
                    onChange={(val) =>
                      onCommitWallMaterial && onCommitWallMaterial(selectedWall.id, { preset: val })
                    }
                    options={WALL_PRESETS}
                  />

                  <ColorRow
                    label="Surface Tint"
                    value={wallMatColor}
                    onSnapshot={() => onWallMatStart && onWallMatStart()}
                    onChange={(color) =>
                      onUpdateWallMaterial && onUpdateWallMaterial(selectedWall.id, { color })
                    }
                    onCommit={(color) =>
                      onCommitWallMaterial && onCommitWallMaterial(selectedWall.id, { color })
                    }
                  />

                  <RangeRow
                    label="Height"
                    displayValue={`${wallHeight.toFixed(1)} m`}
                    value={wallHeight}
                    min="1"
                    max="6"
                    step="0.1"
                    onSnapshot={() => onWallDimStart && onWallDimStart()}
                    onChange={(val) =>
                      onUpdateWallDimensions &&
                      onUpdateWallDimensions(selectedWall.id, { height: parseFloat(val) })
                    }
                    onCommit={(val) =>
                      onCommitWallDimensions &&
                      onCommitWallDimensions(selectedWall.id, { height: parseFloat(val) })
                    }
                    hints={
                      <>
                        <span>1.0 m</span>
                        <span>6.0 m</span>
                      </>
                    }
                  />

                  <RangeRow
                    label="Thickness"
                    displayValue={`${wallThickness.toFixed(2)} m`}
                    value={wallThickness}
                    min="0.05"
                    max="0.5"
                    step="0.01"
                    onSnapshot={() => onWallDimStart && onWallDimStart()}
                    onChange={(val) =>
                      onUpdateWallDimensions &&
                      onUpdateWallDimensions(selectedWall.id, { thickness: parseFloat(val) })
                    }
                    onCommit={(val) =>
                      onCommitWallDimensions &&
                      onCommitWallDimensions(selectedWall.id, { thickness: parseFloat(val) })
                    }
                    hints={
                      <>
                        <span>5 cm</span>
                        <span>50 cm</span>
                      </>
                    }
                  />

                  <button
                    type="button"
                    className="btn btn-secondary apply-all-btn"
                    onClick={() =>
                      onApplyWallMaterialToAll &&
                      onApplyWallMaterialToAll({ color: wallMatColor, preset: wallMatPreset })
                    }
                    title="Apply finish & tint to all walls on this level"
                  >
                    Apply Finish to All Walls
                  </button>
                </div>
              )}

              {selectedLoop && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      <Layers size={13} aria-hidden="true" />
                      <span>Selected Room &amp; Roof</span>
                    </span>
                    <span className="prop-mono-chip">{selectedLoop.area.toFixed(1)} m²</span>
                  </div>

                  <ColorRow
                    label="Floor Slab Finish"
                    value={currentFloorColor}
                    onSnapshot={() => onFloorColorStart && onFloorColorStart()}
                    onChange={(color) =>
                      onUpdateRoomFloor && onUpdateRoomFloor(selectedLoop.id, color)
                    }
                    onCommit={(color) =>
                      onCommitRoomFloor && onCommitRoomFloor(selectedLoop.id, color)
                    }
                  />

                  <div className="section-divider" />

                  {!currentRoof.enabled ? (
                    <p className="text-xs text-muted">
                      No active roof on this room. Enable a roof in the <strong>Structure</strong> tab to customize roof finishes.
                    </p>
                  ) : (
                    <>
                      <PresetSelect
                        label="Roof Cladding"
                        value={roofPreset}
                        onChange={(val) =>
                          onCommitRoofMaterial &&
                          onCommitRoofMaterial(selectedLoop.id, { preset: val })
                        }
                        options={ROOF_PRESETS}
                      />

                      <ColorRow
                        label="Roof Color"
                        value={roofColor}
                        onSnapshot={() => onRoofMatStart && onRoofMatStart()}
                        onChange={(color) =>
                          onUpdateRoomRoofMaterial &&
                          onUpdateRoomRoofMaterial(selectedLoop.id, { color })
                        }
                        onCommit={(color) =>
                          onCommitRoofMaterial &&
                          onCommitRoofMaterial(selectedLoop.id, { color })
                        }
                      />

                      <button
                        type="button"
                        className="btn btn-secondary apply-all-btn"
                        onClick={() =>
                          onApplyRoofMaterialToAll &&
                          onApplyRoofMaterialToAll({ color: roofColor, preset: roofPreset })
                        }
                      >
                        Apply Finish to All Roofs
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Global Defaults */}
              <div className="section-title">
                <Palette size={13} aria-hidden="true" />
                <span>Level Palette Defaults</span>
              </div>

              <div className="prop-card">
                <div className="subsection-label">New Wall Defaults</div>
                <PresetSelect
                  label="Preset"
                  value={materials.wallPreset || 'plain'}
                  onChange={(val) => onCommitMaterials && onCommitMaterials({ wallPreset: val })}
                  options={WALL_PRESETS}
                />
                <ColorRow
                  label="Color"
                  value={materials.wallColor || '#d6c2a1'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) => onUpdateMaterials && onUpdateMaterials({ wallColor: color })}
                  onCommit={(color) => onCommitMaterials && onCommitMaterials({ wallColor: color })}
                />

                <div className="section-divider" />
                <div className="subsection-label">New Roof Defaults</div>
                <PresetSelect
                  label="Preset"
                  value={materials.roofPreset || 'plain'}
                  onChange={(val) => onCommitMaterials && onCommitMaterials({ roofPreset: val })}
                  options={ROOF_PRESETS}
                />
                <ColorRow
                  label="Color"
                  value={materials.roofColor || '#555555'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) => onUpdateMaterials && onUpdateMaterials({ roofColor: color })}
                  onCommit={(color) => onCommitMaterials && onCommitMaterials({ roofColor: color })}
                />

                <div className="section-divider" />
                <div className="subsection-label">Doors</div>
                <ColorRow
                  label="Frame"
                  value={materials.doorFrameColor || '#4b2e1e'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) =>
                    onUpdateMaterials && onUpdateMaterials({ doorFrameColor: color })
                  }
                  onCommit={(color) =>
                    onCommitMaterials && onCommitMaterials({ doorFrameColor: color })
                  }
                />
                <ColorRow
                  label="Panel"
                  value={materials.doorPanelColor || '#8b5a2b'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) =>
                    onUpdateMaterials && onUpdateMaterials({ doorPanelColor: color })
                  }
                  onCommit={(color) =>
                    onCommitMaterials && onCommitMaterials({ doorPanelColor: color })
                  }
                />

                <div className="section-divider" />
                <div className="subsection-label">Windows</div>
                <ColorRow
                  label="Mullion Frame"
                  value={materials.windowFrameColor || '#eeeeee'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) =>
                    onUpdateMaterials && onUpdateMaterials({ windowFrameColor: color })
                  }
                  onCommit={(color) =>
                    onCommitMaterials && onCommitMaterials({ windowFrameColor: color })
                  }
                />
                <ColorRow
                  label="Glazing Tint"
                  value={materials.windowGlassColor || '#78c7e8'}
                  onSnapshot={() => onGlobalMatStart && onGlobalMatStart()}
                  onChange={(color) =>
                    onUpdateMaterials && onUpdateMaterials({ windowGlassColor: color })
                  }
                  onCommit={(color) =>
                    onCommitMaterials && onCommitMaterials({ windowGlassColor: color })
                  }
                />
              </div>
            </div>
          )}

          {/* ============================================================
              TAB: Furniture
          ============================================================ */}
          {activeTab === 'furniture' && (
            <div className="sidebar-section">
              <div className={`status-badge ${mode === 'furniture' ? 'status-success' : 'status-warning'}`}>
                {mode === 'furniture' ? (
                  <>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>Click inside any enclosed room to place</span>
                  </>
                ) : (
                  <>
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>Choose a fixture below to enter placement mode</span>
                  </>
                )}
              </div>

              {/* Category & Search Filter Bar */}
              <div className="furn-filter-bar">
                <div className="furn-search-wrap">
                  <Search size={12} className="furn-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="furn-search-input"
                    placeholder="Search 30 fixtures..."
                    value={furnQuery}
                    onChange={(e) => setFurnQuery(e.target.value)}
                    aria-label="Filter architectural library"
                  />
                </div>
                <div className="furn-cat-pills" role="group" aria-label="Filter by category">
                  {['All', ...FURNITURE_CATEGORIES].map((c) => {
                    const shortName = c === 'All' ? 'All' : c.split(' & ')[0];
                    return (
                      <button
                        key={c}
                        type="button"
                        className={`furn-cat-pill ${furnCategory === c ? 'is-active' : ''}`}
                        onClick={() => setFurnCategory(c)}
                        title={c}
                      >
                        {shortName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(furnCategory === 'All' ? FURNITURE_CATEGORIES : [furnCategory]).map((catGroup) => {
                const q = furnQuery.trim().toLowerCase();
                const entries = Object.entries(FURNITURE_CATALOG).filter(
                  ([type, cat]) =>
                    cat.category === catGroup &&
                    (!q || cat.label.toLowerCase().includes(q) || type.toLowerCase().includes(q))
                );
                if (entries.length === 0) return null;
                return (
                  <div key={catGroup} className="furniture-category-group">
                    <div className="subsection-label">{catGroup}</div>
                    <div className="furniture-catalog">
                      {entries.map(([type, cat]) => {
                        const isActive = mode === 'furniture' && selectedFurnitureType === type;
                        return (
                          <button
                            type="button"
                            key={type}
                            id={`furn-catalog-${type}`}
                            className={`furniture-catalog-btn ${isActive ? 'furniture-catalog-btn-active' : ''}`}
                            onClick={() => onSelectFurnitureType && onSelectFurnitureType(type)}
                            title={`Place ${cat.label} (${cat.footprintW}m × ${cat.footprintD}m)`}
                          >
                            <span className="furniture-btn-top">
                              <span className="furniture-color-chip" style={{ background: cat.color }} />
                              <span className="furniture-catalog-label">{cat.label}</span>
                            </span>
                            <span className="furniture-dims">
                              {cat.footprintW.toFixed(2)}×{cat.footprintD.toFixed(2)}m
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div className="info-card">
                <p className="text-xs text-muted">
                  In Select mode: drag to move (auto-clamps flush against walls), press <kbd>R</kbd> for 15° steps, or drag the ring grip to freely orient.
                </p>
              </div>

              {selectedFurniture && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      {FURNITURE_CATALOG[selectedFurniture.type]?.label || selectedFurniture.type}
                    </span>
                    <span className="prop-mono-chip">
                      {Math.round(selectedFurniture.rotation ?? 0)}°
                    </span>
                  </div>

                  <ColorRow
                    label="Finish Color"
                    value={
                      selectedFurniture.color ||
                      FURNITURE_CATALOG[selectedFurniture.type]?.color ||
                      '#888888'
                    }
                    onSnapshot={() => onFurnColorStart && onFurnColorStart()}
                    onChange={(color) =>
                      onUpdateFurnitureColor &&
                      onUpdateFurnitureColor(selectedFurniture.id, color)
                    }
                    onCommit={(color) =>
                      onCommitFurnitureColor &&
                      onCommitFurnitureColor(selectedFurniture.id, color)
                    }
                  />

                  <RangeRow
                    label="Scale Multiplier"
                    displayValue={`${((selectedFurniture.scale ?? 1.0) * 100).toFixed(0)}%`}
                    value={selectedFurniture.scale ?? 1.0}
                    min="0.8"
                    max="1.5"
                    step="0.05"
                    onSnapshot={() => onFurnScaleStart && onFurnScaleStart()}
                    onChange={(val) =>
                      onUpdateFurnitureScale &&
                      onUpdateFurnitureScale(selectedFurniture.id, val)
                    }
                    onCommit={(val) =>
                      onCommitFurnitureScale &&
                      onCommitFurnitureScale(selectedFurniture.id, val)
                    }
                    hints={
                      <>
                        <span>80%</span>
                        <span>100%</span>
                        <span>150%</span>
                      </>
                    }
                  />

                  <SwitchRow
                    id="snap-rotation-toggle"
                    label="Snap rotation to 15°"
                    checked={snapRotation}
                    onChange={onToggleSnapRotation}
                  />
                </div>
              )}
            </div>
          )}

          {/* ============================================================
              TAB: Stairs
          ============================================================ */}
          {activeTab === 'stairs' && (
            <div className="sidebar-section">
              {activeFloorIndex >= totalFloors - 1 ? (
                <div className="status-badge status-warning">
                  <AlertCircle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                  <span>
                    Add a floor above this level to unlock vertical staircase placement.
                  </span>
                </div>
              ) : (
                <>
                  <div className={`status-badge ${mode === 'stairs' ? 'status-success' : 'status-warning'}`}>
                    {mode === 'stairs' ? (
                      <>
                        <CheckCircle2 size={14} aria-hidden="true" />
                        <span>Click inside a room to place stairs</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>Select a staircase shape to start placing</span>
                      </>
                    )}
                  </div>

                  <div className="seg-pill-control" role="group" aria-label="Select Stair Shape">
                    {Object.entries(STAIR_CATALOG).map(([type, cat]) => {
                      const isActive = mode === 'stairs' && selectedStairType === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          id={`stair-catalog-${type}`}
                          className={`seg-pill-btn ${isActive ? 'active' : ''}`}
                          onClick={() => onSelectStairType && onSelectStairType(type)}
                          title={`Place ${cat.label} Stairs`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="info-card">
                    <p className="text-xs text-muted">
                      In Select mode: drag to reposition, drag handle to orient, or press <kbd>Del</kbd> to remove.
                    </p>
                  </div>
                </>
              )}

              {selectedStair && (
                <div className="prop-card">
                  <div className="prop-card-head">
                    <span className="prop-card-title">
                      {STAIR_CATALOG[selectedStair.type]?.label || selectedStair.type} Stairs
                    </span>
                    <span className="prop-mono-chip">
                      {Math.round(selectedStair.rotation ?? 0)}°
                    </span>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Configuration</label>
                    <div className="seg-pill-control" role="group" aria-label="Stair Shape">
                      {Object.entries(STAIR_CATALOG).map(([type, cat]) => {
                        const isSelected = selectedStair.type === type;
                        return (
                          <button
                            key={type}
                            type="button"
                            className={`seg-pill-btn ${isSelected ? 'active' : ''}`}
                            onClick={() =>
                              onCommitStairDimensions &&
                              onCommitStairDimensions(selectedStair.id, { type })
                            }
                          >
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {['l_shape', 'u_shape', 'winder', 'spiral'].includes(selectedStair.type) && (
                    <div className="form-group">
                      <label className="form-label">
                        {selectedStair.type === 'spiral' ? 'Spiral Coil Direction' : 'Turn Direction'}
                      </label>
                      <div className="seg-pill-control" role="group" aria-label="Turn Direction">
                        <button
                          type="button"
                          className={`seg-pill-btn ${
                            selectedStair.turnDirection === 'left' ? 'active' : ''
                          }`}
                          onClick={() =>
                            onStairTurnChange && onStairTurnChange(selectedStair.id, 'left')
                          }
                        >
                          {selectedStair.type === 'spiral' ? 'CCW' : 'Left Turn'}
                        </button>
                        <button
                          type="button"
                          className={`seg-pill-btn ${
                            selectedStair.turnDirection === 'right' ? 'active' : ''
                          }`}
                          onClick={() =>
                            onStairTurnChange && onStairTurnChange(selectedStair.id, 'right')
                          }
                        >
                          {selectedStair.type === 'spiral' ? 'CW' : 'Right Turn'}
                        </button>
                      </div>
                    </div>
                  )}

                  <ColorRow
                    label="Finish Color"
                    value={selectedStair.color || '#8b6b45'}
                    onSnapshot={() => onStairColorStart && onStairColorStart()}
                    onChange={(color) =>
                      onUpdateStairColor && onUpdateStairColor(selectedStair.id, color)
                    }
                    onCommit={(color) =>
                      onCommitStairColor && onCommitStairColor(selectedStair.id, color)
                    }
                  />

                  <RangeRow
                    label={selectedStair.type === 'spiral' ? 'Tread Radius Span' : 'Flight Width'}
                    displayValue={`${(selectedStair.width ?? 1.0).toFixed(2)} m`}
                    value={selectedStair.width ?? 1.0}
                    min="0.6"
                    max="2.0"
                    step="0.05"
                    onSnapshot={() => onStairDimStart && onStairDimStart()}
                    onChange={(val) =>
                      onUpdateStairDimensions &&
                      onUpdateStairDimensions(selectedStair.id, { width: parseFloat(val) })
                    }
                    onCommit={(val) =>
                      onCommitStairDimensions &&
                      onCommitStairDimensions(selectedStair.id, { width: parseFloat(val) })
                    }
                    hints={
                      <>
                        <span>0.6 m</span>
                        <span>2.0 m</span>
                      </>
                    }
                  />

                  {selectedStair.type !== 'spiral' && (
                    <RangeRow
                      label="Total Run"
                    displayValue={`${(selectedStair.run ?? 3.0).toFixed(2)} m`}
                    value={selectedStair.run ?? 3.0}
                    min="1.0"
                    max="6.0"
                    step="0.1"
                    onSnapshot={() => onStairDimStart && onStairDimStart()}
                    onChange={(val) =>
                      onUpdateStairDimensions &&
                      onUpdateStairDimensions(selectedStair.id, { run: parseFloat(val) })
                    }
                    onCommit={(val) =>
                      onCommitStairDimensions &&
                      onCommitStairDimensions(selectedStair.id, { run: parseFloat(val) })
                    }
                    hints={
                      <>
                        <span>1.0 m</span>
                        <span>6.0 m</span>
                      </>
                    }
                  />
                  )}

                  {(selectedStair.type === 'l_shape' || selectedStair.type === 'u_shape') && (
                    <RangeRow
                      label="Landing Depth"
                      displayValue={`${(selectedStair.landingLength ?? 1.0).toFixed(2)} m`}
                      value={selectedStair.landingLength ?? 1.0}
                      min="0.5"
                      max="2.0"
                      step="0.05"
                      onSnapshot={() => onStairDimStart && onStairDimStart()}
                      onChange={(val) =>
                        onUpdateStairDimensions &&
                        onUpdateStairDimensions(selectedStair.id, {
                          landingLength: parseFloat(val),
                        })
                      }
                      onCommit={(val) =>
                        onCommitStairDimensions &&
                        onCommitStairDimensions(selectedStair.id, {
                          landingLength: parseFloat(val),
                        })
                      }
                      hints={
                        <>
                          <span>0.5 m</span>
                          <span>2.0 m</span>
                        </>
                      }
                    />
                  )}

                  <RangeRow
                    label="Step Count"
                    displayValue={`${selectedStair.stepCount ?? calculateStepCount(floorHeight)}`}
                    value={selectedStair.stepCount ?? calculateStepCount(floorHeight)}
                    min="10"
                    max="30"
                    step="1"
                    onSnapshot={() => onStairDimStart && onStairDimStart()}
                    onChange={(val) =>
                      onUpdateStairDimensions &&
                      onUpdateStairDimensions(selectedStair.id, {
                        stepCount: parseInt(val, 10),
                      })
                    }
                    onCommit={(val) =>
                      onCommitStairDimensions &&
                      onCommitStairDimensions(selectedStair.id, {
                        stepCount: parseInt(val, 10),
                      })
                    }
                    hints={
                      <>
                        <span>10</span>
                        <span>30</span>
                      </>
                    }
                  />

                  <div className="prop-kv-grid">
                    <div className="prop-kv">
                      <span>Floor-to-Floor</span>
                      <strong>{floorHeight.toFixed(2)} m</strong>
                    </div>
                    <div className="prop-kv">
                      <span>Riser Height</span>
                      <strong>
                        {(
                          (floorHeight * 100) /
                          (selectedStair.stepCount ?? calculateStepCount(floorHeight))
                        ).toFixed(1)}{' '}
                        cm
                      </strong>
                    </div>
                  </div>

                  <SwitchRow
                    id="snap-rotation-toggle-stairs"
                    label="Snap rotation to 15°"
                    checked={snapRotation}
                    onChange={onToggleSnapRotation}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </aside>
    </>
  );
}
