import React, { useState, useRef, useEffect } from 'react';
import {
  BookOpen,
  Box,
  Camera,
  ChevronDown,
  ClipboardList,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FileType,
  FolderOpen,
  HelpCircle,
  Home,
  Image as ImageIcon,
  Keyboard,
  Link2,
  Loader2,
  LogIn,
  MoreHorizontal,
  Redo2,
  ScanLine,
  Share2,
  Smartphone,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import BrandMark from './BrandMark';
import ThemeToggle from './ThemeToggle';

// ---------------------------------------------------------------------------
// Keyboard Shortcuts Modal
// ---------------------------------------------------------------------------
function ShortcutsModal({ onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const groups = [
    {
      title: 'Drafting Tools',
      items: [
        ['S', 'Select, move & edit elements'],
        ['W', 'Draw connected walls'],
        ['D', 'Place door on wall'],
        ['N', 'Place window on wall'],
        ['T', 'Place multi-floor stairs'],
        ['F', 'Place room furniture'],
        ['M', 'Measure distance tool'],
      ],
    },
    {
      title: 'Canvas & Editing',
      items: [
        ['Shift (hold)', 'Lock wall / measure angle to 45° / 90°'],
        ['0–9 + Enter', 'Type exact wall length while drawing'],
        ['R', 'Rotate selected item 15°'],
        ['Ctrl + C / V', 'Copy & paste selected wall, opening, stair, or furniture'],
        ['Ctrl + D', 'Duplicate selected element cleanly'],
        ['Del / Backspace', 'Delete selected element'],
        ['Escape', 'Cancel active tool / clear selection'],
        ['Space + Drag', 'Pan 2D canvas (or Middle / Right drag)'],
        ['Scroll Wheel', 'Zoom 2D / 3D viewport'],
        ['Ctrl + Z / Y', 'Undo / Redo history'],
        ['Ctrl + S', 'Save project as JSON'],
        ['Alt + T', 'Toggle Carbon Jade / Atelier Vellum theme'],
        ['W A S D + Drag', 'Walk & look inside 3D Walkthrough mode'],
      ],
    },
  ];

  return (
    <div className="hdr-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="hdr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <Keyboard size={17} style={{ color: 'var(--accent-primary)' }} />
          <h3 id="shortcuts-modal-title">Keyboard Shortcuts</h3>
          <button
            type="button"
            className="hdr-modal-close"
            onClick={onClose}
            aria-label="Close shortcuts"
          >
            <X size={15} />
          </button>
        </div>

        <div className="hdr-shortcuts-groups">
          {groups.map((grp) => (
            <div key={grp.title} className="hdr-shortcut-group">
              <div className="hdr-shortcut-group-title">{grp.title}</div>
              <div className="hdr-modal-body">
                {grp.items.map(([key, desc]) => (
                  <div className="hdr-shortcut-row" key={key}>
                    <kbd className="hdr-kbd">{key}</kbd>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm Home Navigation Dialog (unsaved changes)
// ---------------------------------------------------------------------------
function ConfirmDialog({ message, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="hdr-modal-backdrop" onClick={onCancel} role="presentation">
      <div
        className="hdr-modal hdr-confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-home-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <Home size={17} style={{ color: 'var(--accent-primary)' }} />
          <h3 id="confirm-home-title">Return to Home?</h3>
          <button
            type="button"
            className="hdr-modal-close"
            onClick={onCancel}
            aria-label="Close dialog"
          >
            <X size={15} />
          </button>
        </div>
        <p className="hdr-confirm-msg">{message}</p>
        <div className="hdr-confirm-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Stay in Studio
          </button>
          <button type="button" className="btn btn-accent" onClick={onConfirm}>
            Go Home
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header — Precision Single-Row Studio Command Bar (46px)
// ---------------------------------------------------------------------------
export default function Header({
  projectName,
  onProjectNameChange,
  onGoHome,
  onSaveProject,
  onLoadProject,
  onExportGlb,
  onExportUsdz,
  onExportBlueprintSvg,
  onExportBlueprintPng,
  onExport3dSnapshot,
  onExportScheduleCsv,
  onOpenSchedule,
  onClear,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  isDirty,
  guideActive = false,
  hasTemplateGuide = false,
  onToggleGuide,
  onAiConvert,
  viewportMode = 'split',
  onSelectViewportPreset,
  userProfile = null,
  syncStatus = 'local',
  savedProjectsCount = 0,
  onOpenProjects,
  onOpenAuth,
  onShareCurrentProject,
  isSharedView = false,
  onForkSharedProject,
  theme = 'dark',
  onToggleTheme,
}) {
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHomeConfirm, setShowHomeConfirm] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const displayName = projectName || 'Untitled Project';
  const [nameValue, setNameValue] = useState(displayName);
  const nameInputRef = useRef(null);
  const exportMenuRef = useRef(null);
  const moreMenuRef = useRef(null);

  useEffect(() => {
    if (!exportMenuOpen && !moreMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setExportMenuOpen(false);
      }
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen, moreMenuOpen]);

  function startEditingName() {
    setNameValue(displayName);
    setEditingName(true);
  }

  function handleHomeClick() {
    if (isDirty) {
      setShowHomeConfirm(true);
    } else {
      onGoHome?.();
    }
  }

  function commitName() {
    setEditingName(false);
    const trimmed = nameValue.trim() || 'Untitled Project';
    setNameValue(trimmed);
    onProjectNameChange?.(trimmed);
  }

  return (
    <>
      <header className="header">
        {/* Left: Brand + Home + Project Title + History */}
        <div className="hdr-left">
          <button
            type="button"
            className="hdr-home-btn"
            onClick={handleHomeClick}
            title="Return to Home Showcase"
            aria-label="Return to Home"
          >
            <BrandMark size={26} />
            <span className="hdr-brand-title">Envisioner</span>
          </button>

          <span className="hdr-slash" aria-hidden="true">/</span>

          <div className="hdr-project-wrap">
            {editingName ? (
              <input
                ref={nameInputRef}
                className="hdr-name-input"
                value={nameValue}
                onChange={(e) => setNameValue(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitName();
                  if (e.key === 'Escape') {
                    setEditingName(false);
                    setNameValue(projectName || 'Untitled Project');
                  }
                }}
                aria-label="Project name"
                autoFocus
              />
            ) : (
              <button
                type="button"
                className="hdr-name-btn"
                onClick={startEditingName}
                title="Click to rename project"
              >
                <span>{displayName}</span>
                {isDirty && <span className="hdr-dirty-dot" title="Unsaved changes" />}
                <Edit3 size={11} className="hdr-name-edit-icon" aria-hidden="true" />
              </button>
            )}
          </div>

          {onOpenProjects && (
            <span
              className={`hdr-sync-pill is-${userProfile ? syncStatus : 'local'}`}
              title={
                userProfile
                  ? syncStatus === 'saving'
                    ? 'Saving changes to Supabase cloud...'
                    : syncStatus === 'error'
                    ? 'Cloud sync failed — local draft preserved'
                    : 'Automatically backed up to your cloud account'
                  : 'Auto-saved in this browser — sign in to sync across devices'
              }
            >
              {syncStatus === 'saving' ? (
                <Loader2 size={11} className="spin" aria-hidden="true" />
              ) : userProfile && syncStatus === 'error' ? (
                <CloudOff size={11} aria-hidden="true" />
              ) : (
                <Cloud size={11} aria-hidden="true" />
              )}
              <span className="hdr-sync-label">
                {userProfile
                  ? syncStatus === 'saving'
                    ? 'Syncing'
                    : syncStatus === 'error'
                    ? 'Retry'
                    : 'Cloud'
                  : 'Local'}
              </span>
            </span>
          )}

          <div className="hdr-sep" />

          <div className="hdr-action-group" aria-label="History actions">
            <button
              type="button"
              className="btn btn-icon btn-xs"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-xs"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
            >
              <Redo2 size={14} />
            </button>
          </div>
        </div>

        {/* Center: Viewport Split Switcher */}
        {onSelectViewportPreset && (
          <div className="hdr-centre">
            <div className="vp-preset-bar" role="tablist" aria-label="Viewport Layout">
              {[
                { id: '2d', label: '2D Plan', shortLabel: '2D', title: '2D Drafting View Only' },
                { id: 'split', label: 'Split', shortLabel: 'Split', title: 'Split View (2D + 3D)' },
                { id: '3d', label: '3D View', shortLabel: '3D', title: '3D Spatial View Only' },
              ].map((item) => {
                const active = viewportMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`vp-preset-btn ${active ? 'vp-preset-active' : ''}`}
                    onClick={() => onSelectViewportPreset(item.id)}
                    title={item.title}
                  >
                    <span className="vp-label-full">{item.label}</span>
                    <span className="vp-label-short">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Right: AI Import, File I/O, Utility, Export GLB */}
        <div className="hdr-right">
          {onAiConvert && (
            <>
              <button
                type="button"
                className="btn btn-ai btn-sm"
                onClick={onAiConvert}
                title="Import a 2D floor plan image and convert to 3D"
                aria-label="AI Floor Plan Converter"
              >
                <ScanLine size={13} aria-hidden="true" />
                <span className="hdr-ai-label">AI Import</span>
              </button>
              <div className="hdr-sep hdr-desktop-only" />
            </>
          )}

          <div className="hdr-action-group hdr-desktop-only">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onLoadProject}
              title="Load Project (.json)"
            >
              <Upload size={13} aria-hidden="true" />
              <span className="hdr-btn-label">Open</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onSaveProject}
              title="Save Project (.json · Ctrl+S)"
            >
              <Download size={13} aria-hidden="true" />
              <span className="hdr-btn-label">Save</span>
            </button>
          </div>

          <div className="hdr-sep hdr-desktop-only" />

          <div className="hdr-action-group">
            <div className="hdr-desktop-only">
              {onToggleTheme && <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />}
            </div>
            {isSharedView ? (
              <>
                <span className="hdr-shared-pill" title="Read-only client share preview">VIEW ONLY</span>
                {onForkSharedProject && (
                  <button
                    type="button"
                    className="btn btn-accent-soft btn-sm hdr-desktop-only"
                    onClick={onForkSharedProject}
                    title="Copy this shared design into your editable workspace"
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>Make Editable Copy</span>
                  </button>
                )}
              </>
            ) : (
              <div className="hdr-action-group hdr-desktop-only">
                {onShareCurrentProject && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onShareCurrentProject}
                    title="Share read-only public client link"
                  >
                    <Share2 size={13} aria-hidden="true" />
                    <span className="hdr-btn-label">Share</span>
                  </button>
                )}
                {onOpenProjects && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onOpenProjects}
                    title="Open Saved Cloud & Local Projects"
                  >
                    <FolderOpen size={13} aria-hidden="true" />
                    <span className="hdr-btn-label">Projects</span>
                    {savedProjectsCount > 0 && (
                      <span className="hdr-count-pill">{savedProjectsCount}</span>
                    )}
                  </button>
                )}
              </div>
            )}
            {onOpenSchedule && (
              <button
                type="button"
                className="btn btn-secondary btn-sm hdr-desktop-only"
                onClick={onOpenSchedule}
                title="Room Area & Material Quantity Schedule"
              >
                <ClipboardList size={13} aria-hidden="true" />
                <span className="hdr-btn-label">Schedule</span>
              </button>
            )}
            {onToggleGuide && hasTemplateGuide && (
              <button
                type="button"
                className={`btn btn-sm hdr-desktop-only ${guideActive ? 'btn-accent-soft' : 'btn-secondary'}`}
                onClick={onToggleGuide}
                title={guideActive ? 'Close Blueprint Guide' : 'Open Blueprint Guide'}
                aria-pressed={guideActive}
              >
                <BookOpen size={13} aria-hidden="true" />
                <span className="hdr-btn-label">Guide</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-icon btn-xs hdr-clear-btn hdr-desktop-only"
              onClick={onClear}
              title="Clear entire design"
              aria-label="Clear entire design"
            >
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-xs hdr-desktop-only"
              onClick={() => setShowShortcuts(true)}
              title="Keyboard shortcuts"
              aria-label="Keyboard shortcuts"
            >
              <HelpCircle size={14} />
            </button>

            {/* Mobile Overflow Actions Menu */}
            <div className="hdr-more-wrap hdr-mobile-only" ref={moreMenuRef}>
              <button
                type="button"
                className="btn btn-icon btn-xs"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                aria-label="More Studio Actions"
                title="More actions"
              >
                <MoreHorizontal size={15} />
              </button>

              {moreMenuOpen && (
                <div className="hdr-export-menu hdr-more-menu" role="menu" aria-label="Studio actions">
                  {onOpenProjects && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onOpenProjects(); }}
                    >
                      <FolderOpen size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Saved Projects {savedProjectsCount > 0 ? `(${savedProjectsCount})` : ''}</span>
                        <small>Cloud &amp; browser project library</small>
                      </div>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setMoreMenuOpen(false); onLoadProject?.(); }}
                  >
                    <Upload size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>Open File (.JSON)</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setMoreMenuOpen(false); onSaveProject?.(); }}
                  >
                    <Download size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>Save Backup (.JSON)</span>
                    </div>
                  </button>
                  {onOpenSchedule && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onOpenSchedule(); }}
                    >
                      <ClipboardList size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Area &amp; Cost Schedule</span>
                      </div>
                    </button>
                  )}
                  {!isSharedView && onShareCurrentProject && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onShareCurrentProject(); }}
                    >
                      <Share2 size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Share Client Link</span>
                      </div>
                    </button>
                  )}
                  {isSharedView && onForkSharedProject && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onForkSharedProject(); }}
                    >
                      <Copy size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Make Editable Copy</span>
                      </div>
                    </button>
                  )}
                  {onToggleGuide && hasTemplateGuide && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onToggleGuide(); }}
                    >
                      <BookOpen size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>{guideActive ? 'Hide Guide' : 'Blueprint Guide'}</span>
                      </div>
                    </button>
                  )}
                  {onToggleTheme && (
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setMoreMenuOpen(false); onToggleTheme(); }}
                    >
                      <Sun size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Switch to {theme === 'light' ? 'Dark' : 'Light'} Theme</span>
                      </div>
                    </button>
                  )}
                  <div className="hdr-export-sep" aria-hidden="true" />
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setMoreMenuOpen(false); onClear?.(); }}
                  >
                    <Trash2 size={14} style={{ color: 'var(--danger-ink)' }} aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span style={{ color: 'var(--danger-ink)' }}>Clear Design</span>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {onOpenAuth && (
              userProfile ? (
                <button
                  type="button"
                  className="hdr-account-btn"
                  onClick={onOpenProjects}
                  title={`Signed in as ${userProfile.email || userProfile.name} — view saved projects`}
                  aria-label="Account and saved projects"
                >
                  {userProfile.avatarUrl ? (
                    <img src={userProfile.avatarUrl} alt="" className="hdr-account-avatar" />
                  ) : (
                    <span className="hdr-account-initials">{userProfile.initials}</span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onOpenAuth}
                  title="Sign in with Google or Email to sync projects"
                >
                  <LogIn size={13} aria-hidden="true" />
                  <span className="hdr-btn-label">Sign In</span>
                </button>
              )
            )}
          </div>

          <div className="hdr-export-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className="btn btn-accent btn-sm hdr-export-btn"
              onClick={() => setExportMenuOpen((prev) => !prev)}
              aria-expanded={exportMenuOpen}
              aria-haspopup="menu"
              title="Export 3D model, 2D blueprint sheet, viewport PNG, or CSV schedule"
            >
              <Download size={13} aria-hidden="true" />
              <span>Export</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>

            {exportMenuOpen && (
              <div className="hdr-export-menu" role="menu" aria-label="Export deliverables">
                <button
                  type="button"
                  role="menuitem"
                  className="hdr-export-item"
                  onClick={() => { setExportMenuOpen(false); onExportGlb?.(); }}
                >
                  <Box size={14} className="hdr-export-item-icon" aria-hidden="true" />
                  <div className="hdr-export-item-text">
                    <span>3D Model (.GLB)</span>
                    <small>Multi-floor GLTF 2.0 binary scene</small>
                  </div>
                </button>

                {onExportUsdz && (
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setExportMenuOpen(false); onExportUsdz({ quickLook: false }); }}
                  >
                    <Smartphone size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>Apple AR Scene (.USDZ)</span>
                      <small>True-scale iOS AR Quick Look package</small>
                    </div>
                  </button>
                )}

                {onExportBlueprintSvg && (
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setExportMenuOpen(false); onExportBlueprintSvg(); }}
                  >
                    <FileType size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>2D Blueprint (.SVG)</span>
                      <small>Vector sheet with scale &amp; dimensions</small>
                    </div>
                  </button>
                )}

                {onExportBlueprintPng && (
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    onClick={() => { setExportMenuOpen(false); onExportBlueprintPng(); }}
                  >
                    <ImageIcon size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>2D Blueprint (.PNG)</span>
                      <small>High-DPI printable plan image</small>
                    </div>
                  </button>
                )}

                {onExport3dSnapshot && (
                  <button
                    type="button"
                    role="menuitem"
                    className="hdr-export-item"
                    disabled={viewportMode === '2d'}
                    onClick={() => { setExportMenuOpen(false); onExport3dSnapshot(); }}
                    title={viewportMode === '2d' ? 'Switch to Split or 3D view to capture 3D render' : undefined}
                  >
                    <Camera size={14} className="hdr-export-item-icon" aria-hidden="true" />
                    <div className="hdr-export-item-text">
                      <span>3D Snapshot (.PNG)</span>
                      <small>{viewportMode === '2d' ? 'Switch to Split or 3D view first' : 'Current 3D viewport camera render'}</small>
                    </div>
                  </button>
                )}

                {onExportScheduleCsv && (
                  <>
                    <div className="hdr-export-sep" aria-hidden="true" />
                    <button
                      type="button"
                      role="menuitem"
                      className="hdr-export-item"
                      onClick={() => { setExportMenuOpen(false); onExportScheduleCsv(); }}
                    >
                      <FileSpreadsheet size={14} className="hdr-export-item-icon" aria-hidden="true" />
                      <div className="hdr-export-item-text">
                        <span>Area &amp; Quantity Takeoff (.CSV)</span>
                        <small>Rooms, net wall areas, openings &amp; furniture</small>
                      </div>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
      {showHomeConfirm && (
        <ConfirmDialog
          message="You have unsaved edits in your active project. Save as JSON before leaving if you want to keep these changes."
          onConfirm={() => {
            setShowHomeConfirm(false);
            onGoHome?.();
          }}
          onCancel={() => setShowHomeConfirm(false)}
        />
      )}
    </>
  );
}
