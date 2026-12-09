import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Trash2,
} from 'lucide-react';

/**
 * FloorBar — Sleek architectural datum bar displaying multi-floor tabs,
 * level elevation offsets, 3D stack toggle, and live scene health metrics.
 */
export default function FloorBar({
  floors = [],
  floorBaseYs = [],
  activeFloorId,
  showAllFloors = false,
  onSelectFloor,
  onAddFloor,
  onDeleteFloor,
  onToggleShowAll,
  metrics = null,
}) {
  const canDelete = floors.length > 1;
  const issueCount = metrics?.issueCount || 0;

  return (
    <div className="floor-bar">
      {/* Left: Level Tabs with Datum Offset */}
      <div className="floor-tabs" role="tablist" aria-label="Building Levels">
        <span className="floor-bar-label">
          <Layers size={13} className="floor-bar-icon" aria-hidden="true" />
          <span>LEVELS</span>
        </span>

        {floors.map((floor, idx) => {
          const isActive = floor.id === activeFloorId;
          const elev = floorBaseYs[idx] ?? idx * 3;
          return (
            <button
              key={floor.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              id={`floor-tab-${floor.id}`}
              className={`floor-tab ${isActive ? 'floor-tab-active' : ''}`}
              onClick={() => onSelectFloor && onSelectFloor(floor.id)}
              title={`${floor.label} (Elevation +${elev.toFixed(1)} m)`}
            >
              <span className="floor-tab-code">L{idx}</span>
              <span className="floor-tab-name">{floor.label}</span>
              <span className="floor-tab-elev">+{elev.toFixed(1)}m</span>
            </button>
          );
        })}

        <button
          type="button"
          id="btn-add-floor"
          className="floor-add-chip"
          onClick={onAddFloor}
          title="Add a new floor above highest level"
          aria-label="Add Floor"
        >
          <Plus size={12} aria-hidden="true" />
          <span>Add Level</span>
        </button>

        <button
          type="button"
          id="btn-delete-floor"
          className="floor-del-chip"
          onClick={() => canDelete && onDeleteFloor && onDeleteFloor(activeFloorId)}
          disabled={!canDelete}
          title={
            canDelete
              ? `Delete ${floors.find((f) => f.id === activeFloorId)?.label || 'active floor'}`
              : 'At least one floor is required'
          }
          aria-label="Delete active floor"
        >
          <Trash2 size={12} aria-hidden="true" />
        </button>
      </div>

      {/* Right: Metrics + Validation Badge + Stack 3D Toggle */}
      <div className="floor-bar-actions">
        {metrics && (
          <div className="floor-metrics" aria-label="Active level summary">
            <span className="floor-metric">
              <strong>{metrics.walls}</strong> walls
            </span>
            <span className="floor-metric-dot" aria-hidden="true">·</span>
            <span className="floor-metric">
              <strong>{metrics.rooms}</strong> {metrics.rooms === 1 ? 'room' : 'rooms'}
            </span>
            {metrics.areaSqm > 0 && (
              <>
                <span className="floor-metric-dot" aria-hidden="true">·</span>
                <span className="floor-metric floor-metric-area">
                  {metrics.areaSqm.toFixed(1)} m²
                </span>
              </>
            )}

            {issueCount > 0 ? (
              <span
                className="floor-health floor-health--warn"
                title={metrics.issueSummary || `${issueCount} spatial validation warning(s)`}
              >
                <AlertTriangle size={12} aria-hidden="true" />
                <span>{issueCount} {issueCount === 1 ? 'alert' : 'alerts'}</span>
              </span>
            ) : metrics.rooms > 0 ? (
              <span className="floor-health floor-health--ok" title="No spatial collisions or unsupported walls">
                <CheckCircle2 size={12} aria-hidden="true" />
                <span>Valid</span>
              </span>
            ) : null}
          </div>
        )}

        <div className="floor-bar-sep" aria-hidden="true" />

        <button
          type="button"
          id="btn-show-all-floors"
          className={`btn btn-xs floor-stack-btn ${showAllFloors ? 'floor-stack-btn-active' : ''}`}
          onClick={onToggleShowAll}
          aria-pressed={showAllFloors}
          title={showAllFloors ? 'Showing all stacked floors in 3D' : 'Showing active floor only in 3D'}
        >
          {showAllFloors ? <Eye size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
          <span>{showAllFloors ? '3D: All Levels' : '3D: Active Level'}</span>
        </button>
      </div>
    </div>
  );
}
