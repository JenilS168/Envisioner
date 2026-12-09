import React from 'react';
import {
  Box,
  DoorOpen,
  ListOrdered,
  Maximize2,
  MousePointer2,
  PenLine,
  RectangleHorizontal,
  Ruler,
  Trash2,
} from 'lucide-react';

const TOOLS = [
  {
    mode: 'select',
    label: 'Select',
    icon: <MousePointer2 size={17} strokeWidth={1.85} />,
    shortcut: 'S',
    tip: 'Select, move, and edit items',
    id: 'btn-mode-select',
  },
  { type: 'sep' },
  {
    mode: 'wall',
    label: 'Wall',
    icon: <PenLine size={17} strokeWidth={1.85} />,
    shortcut: 'W',
    tip: 'Click and drag on grid to draw walls',
    id: 'btn-mode-wall',
  },
  {
    mode: 'door',
    label: 'Door',
    icon: <DoorOpen size={17} strokeWidth={1.85} />,
    shortcut: 'D',
    tip: 'Click on a wall to host a door',
    id: 'btn-mode-door',
  },
  {
    mode: 'window',
    label: 'Window',
    icon: <RectangleHorizontal size={17} strokeWidth={1.85} />,
    shortcut: 'N',
    tip: 'Click on a wall to host a window',
    id: 'btn-mode-window',
  },
  {
    mode: 'stairs',
    label: 'Stairs',
    icon: <ListOrdered size={17} strokeWidth={1.85} />,
    shortcut: 'T',
    tip: 'Place stairs connecting floors',
    id: 'btn-mode-stairs',
  },
  {
    mode: 'furniture',
    label: 'Furnish',
    icon: <Box size={17} strokeWidth={1.85} />,
    shortcut: 'F',
    tip: 'Place furniture inside closed rooms',
    id: 'btn-mode-furniture',
  },
  { type: 'sep' },
  {
    mode: 'measure',
    label: 'Measure',
    icon: <Ruler size={17} strokeWidth={1.85} />,
    shortcut: 'M',
    tip: 'Measure distances, X/Y deltas & angles between two points',
    id: 'btn-mode-measure',
  },
];

export default function Toolbar({
  mode,
  onModeChange,
  selectedId = null,
  onDeleteSelected,
  onFitView,
}) {
  return (
    <aside className="toolbar-rail" role="toolbar" aria-label="Drafting tools" aria-orientation="vertical">
      <div className="toolbar-rail-group">
        {TOOLS.map((tool, idx) => {
          if (tool.type === 'sep') {
            return <div key={`sep-${idx}`} className="toolbar-rail-sep" />;
          }
          const isActive = mode === tool.mode;
          return (
            <div key={tool.mode} className="toolbar-rail-item">
              <button
                type="button"
                id={tool.id}
                className={`toolbar-rail-btn${isActive ? ' toolbar-rail-btn-active' : ''}`}
                onClick={() => onModeChange(tool.mode)}
                aria-label={`${tool.label} (${tool.shortcut})`}
                aria-pressed={isActive}
              >
                <span className="toolbar-rail-icon">{tool.icon}</span>
                <span className="toolbar-rail-label">{tool.label}</span>
              </button>

              <div className="toolbar-flyout" role="tooltip">
                <div className="toolbar-flyout-head">
                  <span className="toolbar-flyout-title">{tool.label}</span>
                  <kbd className="toolbar-flyout-kbd">{tool.shortcut}</kbd>
                </div>
                <span className="toolbar-flyout-tip">{tool.tip}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="toolbar-rail-bottom">
        {onFitView && (
          <div className="toolbar-rail-item">
            <button
              type="button"
              className="toolbar-rail-btn"
              onClick={onFitView}
              aria-label="Center and fit plan in 2D view"
            >
              <span className="toolbar-rail-icon"><Maximize2 size={15} strokeWidth={1.8} /></span>
              <span className="toolbar-rail-label">Fit</span>
            </button>
            <div className="toolbar-flyout" role="tooltip">
              <div className="toolbar-flyout-head">
                <span className="toolbar-flyout-title">Center &amp; Fit Plan</span>
              </div>
              <span className="toolbar-flyout-tip">Frame all walls inside 2D view</span>
            </div>
          </div>
        )}

        {onDeleteSelected && (
          <div className="toolbar-rail-item">
            <button
              type="button"
              className={`toolbar-rail-btn ${selectedId ? 'toolbar-rail-btn-danger' : ''}`}
              onClick={onDeleteSelected}
              disabled={!selectedId}
              aria-label="Delete selected item (Del)"
            >
              <span className="toolbar-rail-icon"><Trash2 size={15} strokeWidth={1.8} /></span>
              <span className="toolbar-rail-label">Del</span>
            </button>
            <div className="toolbar-flyout" role="tooltip">
              <div className="toolbar-flyout-head">
                <span className="toolbar-flyout-title">Delete Selected</span>
                <kbd className="toolbar-flyout-kbd">Del</kbd>
              </div>
              <span className="toolbar-flyout-tip">Remove active element</span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
