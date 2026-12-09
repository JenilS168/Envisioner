import React from 'react';
import { Code2, ChevronDown, ChevronUp, Compass } from 'lucide-react';

const MODE_LABELS = {
  wall: 'WALL',
  door: 'DOOR',
  window: 'WINDOW',
  select: 'SELECT',
  furniture: 'FURNISH',
  stairs: 'STAIRS',
  measure: 'MEASURE',
};

const MODE_HINTS = {
  wall: 'Drag to draw walls · Hold Shift for 45° lock · Type digits + Enter for exact length',
  door: 'Click any wall to host a door · Drag door along wall in Select mode',
  window: 'Click any wall to host a window · Drag window along wall to reposition',
  select: 'Click element to inspect · Drag endpoints/items · R to rotate · Del to delete',
  furniture: 'Click inside a closed room to place furniture · Customize scale & rotation in Inspector',
  stairs: 'Click inside a room to place stairs (requires a level above)',
  measure: 'Click point A and point B to measure distance, ΔX/ΔY & angle · Esc to clear',
};

export default function StatusBar({
  mode,
  debugOpen = false,
  onToggleDebug,
}) {
  const hint = MODE_HINTS[mode] || '';
  const badge = MODE_LABELS[mode] || 'READY';

  return (
    <footer className="status-bar">
      <div className="status-hint">
        <span className="status-mode-pill">
          <Compass size={11} aria-hidden="true" />
          <span>{badge}</span>
        </span>
        <span className="status-hint-text">{hint}</span>
      </div>

      <div className="status-right">
        <span className="status-controls-tip">
          <kbd>Space</kbd> + Drag pan · <kbd>Scroll</kbd> zoom
        </span>
        {onToggleDebug && (
          <button
            type="button"
            className={`status-inspector-btn ${debugOpen ? 'active' : ''}`}
            onClick={onToggleDebug}
            aria-expanded={debugOpen}
            title={debugOpen ? 'Hide JSON Scene Inspector' : 'Open JSON Scene Inspector'}
          >
            <Code2 size={12} aria-hidden="true" />
            <span>Scene JSON</span>
            {debugOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
          </button>
        )}
      </div>
    </footer>
  );
}
