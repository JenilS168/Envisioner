import React, { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import Header from './components/Header';
import Toolbar from './components/Toolbar';
import FloorBar from './components/FloorBar';
import Sidebar from './components/Sidebar';
import Canvas2D from './components/Canvas2D';
import DebugPanel from './components/DebugPanel';
import LandingPage from './components/LandingPage';
import StatusBar from './components/StatusBar';
import TemplateGuideDrawer from './components/TemplateGuideDrawer';
import StudioDialog from './components/StudioDialog';

const View3D = lazy(() => import('./components/View3D'));
const AiConvertModal = lazy(() => import('./components/AiConvertModal'));
const ScheduleModal = lazy(() => import('./components/ScheduleModal'));
const AuthModal = lazy(() => import('./components/AuthModal'));
const ProjectsModal = lazy(() => import('./components/ProjectsModal'));
import useHistory from './hooks/useHistory';
import { findClosedLoops, floorRoomLoops, pointInPolygon } from './utils/geometry';
import { furnitureCornersAt } from './utils/furniture';
import {
  DEFAULT_MATERIALS,
  makeEmptyFloor,
  migrateToFloors,
  updateFloorInDesign,
  getFloorBaseY,
  defaultFloorLabel,
} from './utils/floors';
import { computeFloorValidations } from './utils/validation';
import {
  normaliseProject,
  designToProject,
  projectToDesign,
  saveProjectToFile,
  loadProjectFromFile,
} from './utils/project';
import { readAutosave, saveAutosave, clearAutosave, designHasContent } from './utils/autosave';
import {
  broadcastEmailConfirmed,
  clearInitialAuthRedirectContext,
  formatUserProfile,
  getInitialAuthRedirectContext,
  getSupabaseClient,
  hasMatchingBrowserVerification,
  signOutUser,
} from './utils/supabaseClient';
import {
  ensureProjectKey,
  hydrateProjectRecord,
  readLocalProjects,
  upsertLocalProject,
  deleteLocalProject,
  renameLocalProject,
  fetchCloudProjects,
  upsertCloudProject,
  deleteCloudProject,
  renameCloudProject,
  setCloudProjectShare,
  fetchSharedProject,
  buildShareUrl,
} from './utils/cloudProjects';
import { buildBlueprintSvg, downloadDataUrl, downloadTextFile, exportSvgAsPng } from './utils/blueprintExport';
import { computeProjectSchedule, scheduleToCsv } from './utils/schedule';
import './index.css';

// ---------------------------------------------------------------------------
// Initial design — a single Ground Floor with empty content.
// ---------------------------------------------------------------------------
const INITIAL_DESIGN = migrateToFloors(null); // { floors: [{ id:'floor-0', label:'Ground Floor', ... }] }

// ---------------------------------------------------------------------------
// App — root component.
//
// State layout:
//   useHistory manages `design = { floors: [{ id, label, walls, doors, windows,
//                                             rooms, materials, furniture }] }`.
//   `activeFloorId` and `showAllFloors` are plain useState — not undoable.
//   All mutations write into the active floor via updateFloorInDesign().
//
// Undo/redo pattern for continuous interactions (drag, slider, color picker):
//   1. onXxxStart  — save `design` into snapRef (the "before" snapshot)
//   2. onXxxLive   — call setStateOnly(newDesign) — no history entry
//   3. onXxxCommit — call pushState(newDesign, snapshot) — single undo entry
//
// Discrete actions (add, delete, place, toggle, R-key, dropdown) call
// pushState(newDesign) directly — unchanged.
// ---------------------------------------------------------------------------
function App() {
  // ---- History-managed design state ----
  const {
    state: design,
    pushState,
    setStateOnly,
    undo,
    redo,
    canUndo,
    canRedo,
    reset,
  } = useHistory(INITIAL_DESIGN);

  // ---- View routing ----
  const [currentView, setCurrentView]        = useState('home'); // 'home' | 'studio'

  // ---- Compact / Mobile viewport detection (dynamic UI layout) ----
  const [isCompactViewport, setIsCompactViewport] = useState(() => (
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 820px)')?.matches)
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mql = window.matchMedia('(max-width: 820px)');
    const onChange = (e) => {
      setIsCompactViewport(Boolean(e.matches));
      if (e.matches) {
        setSidebarOpen(false);
        setViewportMode((prev) => (prev === 'split' ? '3d' : prev));
      }
    };
    setIsCompactViewport(Boolean(mql.matches));
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  // ---- UI state (not part of the design model) ----
  const [activeFloorId, setActiveFloorId]   = useState('floor-0');
  const [showAllFloors, setShowAllFloors]    = useState(false);
  const [mode, setMode]                      = useState('wall');
  const [selectedId, setSelectedId]          = useState(null);
  const [sidebarOpen, setSidebarOpen]        = useState(() => !(
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 820px)')?.matches)
  ));
  const [selectedDoorStyle, setSelectedDoorStyle] = useState('single');
  const [selectedWindowStyle, setSelectedWindowStyle] = useState('casement');
  const [selectedFurnitureType, setSelectedFurnitureType] = useState('bed');
  const [selectedStairType, setSelectedStairType] = useState('straight');
  const [snapRotation, setSnapRotation]      = useState(true);
  const [hintDismissed, setHintDismissed]    = useState(false);
  const [isSharedView, setIsSharedView]      = useState(false);
  const clipboardRef                         = useRef(null);

  // ---- Viewport layout state ----
  const [viewportMode, setViewportMode]       = useState(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(max-width: 820px)')?.matches ? '2d' : 'split'
  )); // '2d' | 'split' | '3d'
  const [splitPct, setSplitPct]               = useState(50);      // 15% - 85%
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [walkMode, setWalkMode]               = useState(false);
  const splitContainerRef                     = useRef(null);

  // ---- Template guide state ----
  const [activeTemplateGuide, setActiveTemplateGuide] = useState(null); // last loaded catalog entry
  const [isGuideOpen, setIsGuideOpen] = useState(false);                // drawer visibility
  // ---- 2D canvas auto-center trigger & precision HUD state ----
  const [canvas2dCenterTrigger, setCanvas2dCenterTrigger] = useState(0);
  const [gridStep, setGridStep] = useState(0.5);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [autosaveDraft, setAutosaveDraft] = useState(() => readAutosave());
  const view3dSnapshotRef = useRef(null);

  // ---- Theme state ('dark' = Carbon Jade Night, 'light' = Atelier Vellum Day) ----
  const [theme, setTheme] = useState(() => {
    try {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'light' || attr === 'dark') return attr;
      const saved = localStorage.getItem('envisioner-theme');
      return saved === 'light' || saved === 'dark' ? saved : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('envisioner-theme', theme);
    } catch {
      // Ignore storage failures
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#EBEAE4' : '#0D0F10');
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      return next;
    });
  }, []);

  // ---- AI Convert, Schedule, Auth, Projects, Debug Inspector, Toast & Dialog state ----
  const [showAiModal, setShowAiModal]             = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showAuthModal, setShowAuthModal]         = useState(false);
  const [authModalMode, setAuthModalMode]         = useState('signin');
  const [confirmIsSameBrowser, setConfirmIsSameBrowser] = useState(false);
  const showAuthModalRef                          = useRef(false);
  const authModalModeRef                          = useRef('signin');
  useEffect(() => {
    showAuthModalRef.current = showAuthModal;
    authModalModeRef.current = authModalMode;
  }, [showAuthModal, authModalMode]);
  const initialAuthRedirectRef                    = useRef(getInitialAuthRedirectContext());
  const handledSignupRedirectRef                  = useRef(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [debugOpen, setDebugOpen]                 = useState(false);
  const [toast, setToast]             = useState(null); // { message, tone }
  const toastTimerRef                 = useRef(null);
  const [dialogState, setDialogState] = useState(null);

  const showToast = useCallback((message, tone = 'info', durationMs = 3600) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  // ---- Project-level metadata (not part of the undoable design model) ----
  const [projectMeta, setProjectMeta]        = useState(() => ({ projectId: ensureProjectKey({}) }));
  const [projectName, setProjectName]        = useState('Untitled Project');

  // ---- Supabase Auth & Unified Cloud/Local Projects Library ----
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [authUser, setAuthUser]               = useState(null);
  const [cloudProjects, setCloudProjects]     = useState([]);
  const [localProjects, setLocalProjects]     = useState(() => readLocalProjects());
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [syncStatus, setSyncStatus]           = useState('local'); // 'local' | 'saving' | 'synced' | 'error'
  const userProfile = useMemo(() => formatUserProfile(authUser), [authUser]);

  const savedProjects = useMemo(() => {
    const merged = [];
    const seenKeys = new Set();
    if (authUser) {
      for (const cp of cloudProjects) {
        if (cp?.projectKey && !seenKeys.has(cp.projectKey)) {
          seenKeys.add(cp.projectKey);
          merged.push(cp);
        }
      }
    }
    for (const lp of localProjects) {
      if (lp?.projectKey && !seenKeys.has(lp.projectKey)) {
        seenKeys.add(lp.projectKey);
        merged.push(lp);
      }
    }
    return merged.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }, [authUser, cloudProjects, localProjects]);

  // ---- Dirty tracking: has the design been modified since last save? ----
  const savedDesignRef = useRef(null);
  const isDirty = savedDesignRef.current !== null && savedDesignRef.current !== design;

  // ---- Interaction snapshots — saved at drag/interaction START ----
  const snapRef = useRef(null);

  // ---- Viewport split drag handlers ----
  const handleSplitMouseDown = useCallback((e) => {
    e.preventDefault();
    setIsDraggingSplit(true);
  }, []);

  useEffect(() => {
    if (!isDraggingSplit) return;

    const handleMouseMove = (e) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(15, Math.min(85, rawPct));
      setSplitPct(clamped);
    };

    const handleMouseUp = () => {
      setIsDraggingSplit(false);
      window.dispatchEvent(new Event('resize'));
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingSplit]);

  const handleSelectViewportPreset = useCallback((targetMode) => {
    setViewportMode(targetMode);
    if (targetMode === '2d') {
      setWalkMode(false);
    }
    if (targetMode === 'split') {
      setSplitPct(50);
    }
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 50);
  }, []);

  // ---- Migration effect: wrap old flat saves into floors format ----
  useEffect(() => {
    if (design && !Array.isArray(design.floors)) {
      // Legacy flat design detected — migrate it.
      const migrated = migrateToFloors(design);
      pushState(migrated);
      setActiveFloorId(migrated.floors[0].id);
    }
  }, []); // run once on mount only

  // ---- Legacy roof migration (within any floor) ----
  // If an old design had a global `roof` key on a floor, migrate it to `rooms`.
  useEffect(() => {
    if (!design || !Array.isArray(design.floors)) return;
    const needsMigration = design.floors.some((f) => f.roof !== undefined);
    if (!needsMigration) return;
    const newFloors = design.floors.map((f) => {
      if (f.roof === undefined) return f;
      const loops = findClosedLoops(f.walls || []);
      const migratedRooms = loops.map((loop) => ({ id: loop.id, roof: { ...f.roof } }));
      const { roof: _removed, ...rest } = f;
      return { ...rest, rooms: migratedRooms };
    });
    pushState({ ...design, floors: newFloors });
  }, [design, pushState]);

  // ---- Keep activeFloorId valid: if the active floor was deleted, fall back ----
  useEffect(() => {
    if (!design || !Array.isArray(design.floors)) return;
    const exists = design.floors.some((f) => f.id === activeFloorId);
    if (!exists && design.floors.length > 0) {
      setActiveFloorId(design.floors[0].id);
    }
  }, [design, activeFloorId]);

  // ---- Active floor — the floor currently being edited ----
  const activeFloor = useMemo(() => {
    if (!design || !Array.isArray(design.floors)) return null;
    return design.floors.find((f) => f.id === activeFloorId) || design.floors[0] || null;
  }, [design, activeFloorId]);

  // ---- Convenience: active floor's arrays ----
  const walls     = activeFloor?.walls     || [];
  const doors     = activeFloor?.doors     || [];
  const windows   = activeFloor?.windows   || [];
  const rooms     = activeFloor?.rooms     || [];
  const furniture = activeFloor?.furniture || [];
  const stairs    = activeFloor?.stairs    || [];

  // Compute closed loops from the active floor's walls
  const closedLoops = useMemo(() => floorRoomLoops(activeFloor), [activeFloor]);

  // ---- Below-floor data: the floor directly beneath the active one ----
  const activeFloorIndex = useMemo(
    () => (design?.floors || []).findIndex((f) => f.id === activeFloorId),
    [design, activeFloorId]
  );
  const belowFloor = useMemo(
    () => (activeFloorIndex > 0 ? (design?.floors || [])[activeFloorIndex - 1] : null),
    [design, activeFloorIndex]
  );
  const belowFloorWalls = belowFloor?.walls || [];
  const belowFloorLoops = useMemo(
    () => (belowFloor ? floorRoomLoops(belowFloor) : []),
    [belowFloor]
  );

  // Materials for the active floor (per-floor, with defaults filled in)
  const materials = useMemo(
    () => ({ ...DEFAULT_MATERIALS, ...(activeFloor?.materials || {}) }),
    [activeFloor?.materials]
  );

  // ---- Helper: build updated design with a patch applied to the active floor ----
  const withActiveFloor = useCallback(
    (patch) => updateFloorInDesign(design, activeFloorId, patch),
    [design, activeFloorId]
  );

  // -----------------------------------------------------------------------
  // FLOOR management handlers (undoable add/delete)
  // -----------------------------------------------------------------------

  /** Add a new empty floor above the current highest. */
  const handleAddFloor = useCallback(() => {
    const floors = design.floors || [];

    // ---- Gate: block if the current top floor has any pitched (non-flat) roof ----
    const topFloor = floors[floors.length - 1];
    if (topFloor) {
      const topLoops = floorRoomLoops(topFloor);
      const topRooms = topFloor.rooms || [];
      const pitchedRoom = topLoops.reduce((found, loop) => {
        if (found) return found;
        const room = topRooms.find((r) => r.id === loop.id);
        if (room?.roof?.enabled && room.roof.type !== 'flat') return room;
        return null;
      }, null);
      if (pitchedRoom) {
        const roofType = pitchedRoom.roof.type || 'pitched';
        setDialogState({
          mode: 'alert',
          tone: 'warning',
          title: 'Cannot Stack Above Pitched Roof',
          message:
            `"${topFloor.label}" has a ${roofType} roof that would collide with the new floor. Remove the roof or switch it to Flat Slab before adding a level above.`,
          confirmLabel: 'Understood',
          onConfirm: () => setDialogState(null),
        });
        return;
      }
    }


    const newIndex = floors.length;
    const label = defaultFloorLabel(newIndex);
    const newFloor = makeEmptyFloor(label);
    const newDesign = { ...design, floors: [...floors, newFloor] };
    pushState(newDesign);
    setActiveFloorId(newFloor.id);
  }, [design, pushState]);

  /** Delete a floor by id (must not be the last remaining floor). */
  const handleDeleteFloor = useCallback((floorId) => {
    const floors = design.floors || [];
    if (floors.length <= 1) return; // prevent deleting last floor
    const newFloors = floors.filter((f) => f.id !== floorId).map(f => {
      // Remove any stairs on this floor that went to the deleted floor
      if (f.stairs) {
        return { ...f, stairs: f.stairs.filter(s => s.toFloorId !== floorId) };
      }
      return f;
    });
    pushState({ ...design, floors: newFloors });
    // activeFloorId is updated by the useEffect above
  }, [design, pushState]);

  /** Confirm deleting the active floor via in-app StudioDialog. */
  const requestDeleteFloor = useCallback((floorId) => {
    const floors = design.floors || [];
    if (floors.length <= 1) return;
    const floor = floors.find((f) => f.id === floorId);
    const label = floor?.label || 'this floor';
    setDialogState({
      mode: 'confirm',
      tone: 'danger',
      title: `Delete "${label}"?`,
      message: `All walls, openings, furniture, and roofs on ${label} will be removed. You can undo this change with Ctrl+Z.`,
      confirmLabel: 'Delete Floor',
      cancelLabel: 'Cancel',
      onConfirm: () => {
        setDialogState(null);
        handleDeleteFloor(floorId);
        showToast(`Deleted level "${label}"`, 'info');
      },
      onCancel: () => setDialogState(null),
    });
  }, [design, handleDeleteFloor, showToast]);

  // -----------------------------------------------------------------------
  // DISCRETE handlers — each calls pushState once, no snapshot needed.
  // (All now scoped to the active floor via withActiveFloor())
  // -----------------------------------------------------------------------

  /** Add a newly drawn wall — stamps per-wall material from current global defaults */
  const handleAddWall = useCallback((wallData) => {
    const newWall = {
      ...wallData,
      id: `wall-${Date.now()}`,
      material: {
        color: materials.wallColor,
        preset: materials.wallPreset,
      },
    };
    pushState(withActiveFloor({ walls: [...walls, newWall] }));
  }, [withActiveFloor, walls, materials, pushState]);

  /** Add a door onto a wall */
  const handleAddDoor = useCallback((doorData) => {
    const newDoor = { ...doorData, id: `door-${Date.now()}`, isOpen: doorData.isOpen ?? false };
    pushState(withActiveFloor({ doors: [...doors, newDoor] }));
  }, [withActiveFloor, doors, pushState]);

  /** Add a window onto a wall */
  const handleAddWindow = useCallback((windowData) => {
    const newWindow = { ...windowData, id: `window-${Date.now()}`, isOpen: windowData.isOpen ?? false };
    pushState(withActiveFloor({ windows: [...windows, newWindow] }));
  }, [withActiveFloor, windows, pushState]);

  /** Update room zone name (stored in floor.rooms metadata) */
  const handleUpdateRoomName = useCallback((roomId, name) => {
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => (r.id === roomId ? { ...r, name } : r))
      : [...rooms, { id: roomId, name }];
    pushState(withActiveFloor({ rooms: newRooms }));
  }, [withActiveFloor, rooms, pushState]);

  /** Update door style or dimensions (live=true during range drag, false on commit) */
  const handleUpdateDoorProps = useCallback((doorId, patch, isLive = false) => {
    if (isLive && !snapRef.current) snapRef.current = design;
    const nextDesign = withActiveFloor({
      doors: doors.map((d) => (d.id === doorId ? { ...d, ...patch } : d)),
    });
    if (isLive) {
      setStateOnly(nextDesign);
    } else {
      const snap = snapRef.current;
      snapRef.current = null;
      pushState(nextDesign, snap);
    }
  }, [design, withActiveFloor, doors, setStateOnly, pushState]);

  /** Update window style or dimensions (live=true during range drag, false on commit) */
  const handleUpdateWindowProps = useCallback((windowId, patch, isLive = false) => {
    if (isLive && !snapRef.current) snapRef.current = design;
    const nextDesign = withActiveFloor({
      windows: windows.map((w) => (w.id === windowId ? { ...w, ...patch } : w)),
    });
    if (isLive) {
      setStateOnly(nextDesign);
    } else {
      const snap = snapRef.current;
      snapRef.current = null;
      pushState(nextDesign, snap);
    }
  }, [design, withActiveFloor, windows, setStateOnly, pushState]);

  /** Update roof settings for a specific room (toggle, type change — discrete) */
  const handleUpdateRoomRoof = useCallback((roomId, roofData) => {
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => (r.id === roomId ? { ...r, roof: roofData } : r))
      : [...rooms, { id: roomId, roof: roofData }];
    pushState(withActiveFloor({ rooms: newRooms }));
  }, [withActiveFloor, rooms, pushState]);

  /** Apply a material patch to ALL walls AND update the active floor's global default */
  const handleApplyWallMaterialToAll = useCallback((patch) => {
    pushState(withActiveFloor({
      materials: { ...materials, ...patch },
      walls: walls.map((w) => ({ ...w, material: { ...(w.material || {}), ...patch } })),
    }));
  }, [withActiveFloor, walls, materials, pushState]);

  /** Apply roof material patch to ALL rooms AND update global defaults */
  const handleApplyRoofMaterialToAll = useCallback((patch) => {
    pushState(withActiveFloor({
      materials: { ...materials, ...patch },
      rooms: rooms.map((r) => ({ ...r, roof: { ...(r.roof || {}), ...patch } })),
    }));
  }, [withActiveFloor, rooms, materials, pushState]);

  /** Place a new furniture item */
  const handleAddFurniture = useCallback((data) => {
    const item = { scale: 1.0, rotation: 0, ...data, id: `furn-${Date.now()}` };
    pushState(withActiveFloor({ furniture: [...furniture, item] }));
  }, [withActiveFloor, furniture, pushState]);

  /** Place a new stair */
  const handleAddStair = useCallback((data) => {
    const floors = design.floors || [];
    const activeIndex = floors.findIndex(f => f.id === activeFloorId);
    if (activeIndex >= floors.length - 1) return; // Topmost check
    const toFloorId = floors[activeIndex + 1].id;
    const item = { ...data, id: `stair-${Date.now()}`, fromFloorId: activeFloorId, toFloorId };
    pushState(withActiveFloor({ stairs: [...stairs, item] }));
  }, [design, activeFloorId, withActiveFloor, stairs, pushState]);

  /** Toggle a door open / closed across any stacked floor */
  const handleToggleDoor = useCallback((doorId, targetFloorId = null) => {
    const targetId = targetFloorId || activeFloorId;
    pushState({
      ...design,
      floors: (design.floors || []).map((f) => {
        if (f.id !== targetId && !(f.doors || []).some((d) => d.id === doorId)) return f;
        return {
          ...f,
          doors: (f.doors || []).map((d) => (d.id === doorId ? { ...d, isOpen: !d.isOpen } : d)),
        };
      }),
    });
  }, [design, activeFloorId, pushState]);

  /** Toggle a window open / closed across any stacked floor */
  const handleToggleWindow = useCallback((windowId, targetFloorId = null) => {
    const targetId = targetFloorId || activeFloorId;
    pushState({
      ...design,
      floors: (design.floors || []).map((f) => {
        if (f.id !== targetId && !(f.windows || []).some((w) => w.id === windowId)) return f;
        return {
          ...f,
          windows: (f.windows || []).map((w) => (w.id === windowId ? { ...w, isOpen: !w.isOpen } : w)),
        };
      }),
    });
  }, [design, activeFloorId, pushState]);

  /** Flip door hinge jamb left <-> right */
  const handleFlipDoorHinge = useCallback((doorId) => {
    pushState(withActiveFloor({
      doors: doors.map((d) =>
        d.id === doorId ? { ...d, hingeSide: d.hingeSide === 'right' ? 'left' : 'right' } : d
      ),
    }));
  }, [withActiveFloor, doors, pushState]);

  /** Flip door swing direction standard <-> reversed */
  const handleFlipDoorSwing = useCallback((doorId) => {
    pushState(withActiveFloor({
      doors: doors.map((d) =>
        d.id === doorId ? { ...d, swingDir: d.swingDir === -1 ? 1 : -1 } : d
      ),
    }));
  }, [withActiveFloor, doors, pushState]);

  /** Rotate a furniture item by 15° clockwise — keyboard shortcut (R key). */
  const handleRotateFurniture = useCallback((id) => {
    pushState(withActiveFloor({
      furniture: furniture.map((f) =>
        f.id === id ? { ...f, rotation: (((f.rotation ?? 0) + 15) % 360 + 360) % 360 } : f
      ),
    }));
  }, [withActiveFloor, furniture, pushState]);

  /** Rotate a stair by 15° clockwise — keyboard shortcut (R key). */
  const handleRotateStair = useCallback((id) => {
    pushState(withActiveFloor({
      stairs: stairs.map((s) =>
        s.id === id ? { ...s, rotation: (((s.rotation ?? 0) + 15) % 360 + 360) % 360 } : s
      ),
    }));
  }, [withActiveFloor, stairs, pushState]);

  /** Delete whatever is currently selected */
  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;

    if (walls.some((w) => w.id === selectedId)) {
      const newWalls = walls.filter((w) => w.id !== selectedId);
      const survivingLoopIds = new Set(findClosedLoops(newWalls).map((l) => l.id));
      pushState(withActiveFloor({
        walls: newWalls,
        doors: doors.filter((d) => d.wallId !== selectedId),
        windows: windows.filter((w) => w.wallId !== selectedId),
        furniture: furniture.filter((f) => survivingLoopIds.has(f.roomId)),
      }));
      setSelectedId(null);
      return;
    }
    if (doors.some((d) => d.id === selectedId)) {
      pushState(withActiveFloor({ doors: doors.filter((d) => d.id !== selectedId) }));
      setSelectedId(null);
      return;
    }
    if (windows.some((w) => w.id === selectedId)) {
      pushState(withActiveFloor({ windows: windows.filter((w) => w.id !== selectedId) }));
      setSelectedId(null);
      return;
    }
    if (furniture.some((f) => f.id === selectedId)) {
      pushState(withActiveFloor({ furniture: furniture.filter((f) => f.id !== selectedId) }));
      setSelectedId(null);
      return;
    }
    if (stairs.some((s) => s.id === selectedId)) {
      pushState(withActiveFloor({ stairs: stairs.filter((s) => s.id !== selectedId) }));
      setSelectedId(null);
      return;
    }
  }, [selectedId, withActiveFloor, walls, doors, windows, furniture, stairs, pushState]);

  /** Build a cloned copy of an architectural element cleanly offset inside valid bounds */
  const buildClonedElement = useCallback((kind, data) => {
    const uid = `${kind}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    if (kind === 'furniture') {
      const loop = closedLoops.find((l) => l.id === data.roomId);
      let nx = data.x + 0.5;
      let ny = data.y + 0.5;
      if (loop) {
        const tryOffsets = [[0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5], [0, 0]];
        let placed = false;
        for (const [ox, oy] of tryOffsets) {
          const corners = furnitureCornersAt(data.x + ox, data.y + oy, data.rotation ?? 0, data.scale ?? 1, data.type);
          if (corners.every((c) => pointInPolygon(c, loop.points))) {
            nx = data.x + ox;
            ny = data.y + oy;
            placed = true;
            break;
          }
        }
        if (!placed && loop.bounds) {
          nx = loop.bounds.centerX;
          ny = loop.bounds.centerY;
        }
      }
      return { ...data, id: uid, x: nx, y: ny };
    }
    if (kind === 'stair') {
      return { ...data, id: uid, x: data.x + 0.6, y: data.y + 0.6 };
    }
    if (kind === 'wall') {
      return {
        ...data,
        id: uid,
        start: { x: data.start.x + 0.6, y: data.start.y + 0.6 },
        end: { x: data.end.x + 0.6, y: data.end.y + 0.6 },
        material: data.material ? { ...data.material } : undefined,
      };
    }
    if (kind === 'door' || kind === 'window') {
      const hostWall = walls.find((w) => w.id === data.wallId);
      let pos = data.position ?? 0.5;
      if (hostWall) {
        const wLen = Math.hypot(hostWall.end.x - hostWall.start.x, hostWall.end.y - hostWall.start.y) || 1;
        const step = ((data.width ?? 0.9) + 0.15) / wLen;
        const halfW = ((data.width ?? 0.9) / 2) / wLen;
        pos = pos + step <= 1 - halfW ? pos + step : Math.max(halfW, pos - step);
      }
      return { ...data, id: uid, position: pos };
    }
    return null;
  }, [closedLoops, walls]);

  const handleCopySelected = useCallback(() => {
    if (!selectedId) return;
    const f = furniture.find((x) => x.id === selectedId);
    if (f) { clipboardRef.current = { kind: 'furniture', data: f }; showToast('Copied fixture (Ctrl+V to paste)', 'info', 1800); return; }
    const s = stairs.find((x) => x.id === selectedId);
    if (s) { clipboardRef.current = { kind: 'stair', data: s }; showToast('Copied staircase (Ctrl+V to paste)', 'info', 1800); return; }
    const w = walls.find((x) => x.id === selectedId);
    if (w) { clipboardRef.current = { kind: 'wall', data: w }; showToast('Copied wall segment (Ctrl+V to paste)', 'info', 1800); return; }
    const d = doors.find((x) => x.id === selectedId);
    if (d) { clipboardRef.current = { kind: 'door', data: d }; showToast('Copied door (Ctrl+V to paste)', 'info', 1800); return; }
    const win = windows.find((x) => x.id === selectedId);
    if (win) { clipboardRef.current = { kind: 'window', data: win }; showToast('Copied window (Ctrl+V to paste)', 'info', 1800); return; }
  }, [selectedId, furniture, stairs, walls, doors, windows, showToast]);

  const pasteEntry = useCallback((entry) => {
    if (!entry) return;
    const cloned = buildClonedElement(entry.kind, entry.data);
    if (!cloned) return;
    if (entry.kind === 'furniture') pushState(withActiveFloor({ furniture: [...furniture, cloned] }));
    else if (entry.kind === 'stair') pushState(withActiveFloor({ stairs: [...stairs, cloned] }));
    else if (entry.kind === 'wall') pushState(withActiveFloor({ walls: [...walls, cloned] }));
    else if (entry.kind === 'door') pushState(withActiveFloor({ doors: [...doors, cloned] }));
    else if (entry.kind === 'window') pushState(withActiveFloor({ windows: [...windows, cloned] }));
    setSelectedId(cloned.id);
    clipboardRef.current = { kind: entry.kind, data: cloned };
  }, [buildClonedElement, withActiveFloor, furniture, stairs, walls, doors, windows, pushState]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedId) return;
    const f = furniture.find((x) => x.id === selectedId);
    if (f) { pasteEntry({ kind: 'furniture', data: f }); return; }
    const s = stairs.find((x) => x.id === selectedId);
    if (s) { pasteEntry({ kind: 'stair', data: s }); return; }
    const w = walls.find((x) => x.id === selectedId);
    if (w) { pasteEntry({ kind: 'wall', data: w }); return; }
    const d = doors.find((x) => x.id === selectedId);
    if (d) { pasteEntry({ kind: 'door', data: d }); return; }
    const win = windows.find((x) => x.id === selectedId);
    if (win) { pasteEntry({ kind: 'window', data: win }); return; }
  }, [selectedId, furniture, stairs, walls, doors, windows, pasteEntry]);

  /** Clear the entire design and history */
  const handleClear = useCallback(() => {
    setDialogState({
      mode: 'confirm',
      tone: 'danger',
      title: 'Clear Entire Project?',
      message: 'This resets all floors, walls, openings, and undo history back to a blank ground floor.',
      confirmLabel: 'Clear Everything',
      cancelLabel: 'Keep Design',
      onConfirm: () => {
        setDialogState(null);
        reset(INITIAL_DESIGN);
        setActiveFloorId('floor-0');
        setSelectedId(null);
        setMode('wall');
        setShowAllFloors(false);
        setProjectMeta({ projectId: ensureProjectKey({}) });
        setProjectName('Untitled Project');
        savedDesignRef.current = null;
        clearAutosave();
        setAutosaveDraft(null);
        setHintDismissed(false);
        setIsGuideOpen(false);
        showToast('Workspace reset to blank floor', 'info');
      },
      onCancel: () => setDialogState(null),
    });
  }, [reset, showToast]);

  /** Navigate back to the landing page */
  const handleGoHome = useCallback(() => {
    setWalkMode(false);
    setAutosaveDraft(readAutosave());
    setLocalProjects(readLocalProjects());
    setCurrentView('home');
    setSelectedId(null);
    setMode('wall');
    setIsGuideOpen(false);
  }, []);

  // ---- Supabase auth state listener + initial project sync ----
  useEffect(() => {
    if (!supabase) return undefined;
    let mounted = true;

    const cleanAuthRedirectUrl = () => {
      if (typeof window === 'undefined') return;
      const sp = new URLSearchParams(window.location.search);
      const authParams = ['code', 'confirm_session', 'type', 'token_hash', 'error', 'error_description'];
      const hadAuthParam = authParams.some((k) => sp.has(k));
      if (hadAuthParam || window.location.hash.includes('access_token=') || window.location.hash.includes('error=')) {
        for (const k of authParams) sp.delete(k);
        const cleanQs = sp.toString();
        const cleanUrl = `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ''}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    };

    const completeSignupConfirmationRedirect = () => {
      if (!mounted || handledSignupRedirectRef.current) return;
      handledSignupRedirectRef.current = true;
      const ctx = initialAuthRedirectRef.current;
      const sameBrowser = hasMatchingBrowserVerification(ctx.confirmSession);
      cleanAuthRedirectUrl();
      clearInitialAuthRedirectContext();
      initialAuthRedirectRef.current = getInitialAuthRedirectContext();
      broadcastEmailConfirmed(ctx.confirmSession || '');
      setConfirmIsSameBrowser(sameBrowser);
      setAuthModalMode('email_confirmed');
      setShowAuthModal(true);
    };

    if (initialAuthRedirectRef.current.errorDescription) {
      const errMsg = initialAuthRedirectRef.current.errorDescription;
      cleanAuthRedirectUrl();
      clearInitialAuthRedirectContext();
      initialAuthRedirectRef.current = getInitialAuthRedirectContext();
      showToast(errMsg, 'error', 6000);
    }

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const sessionUser = data?.session?.user || null;
      setAuthUser(sessionUser);
      if (sessionUser && initialAuthRedirectRef.current.isSignupConfirmation) {
        completeSignupConfirmationRedirect();
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      setAuthUser(session?.user || null);
      if (event === 'PASSWORD_RECOVERY') {
        cleanAuthRedirectUrl();
        setAuthModalMode('update_password');
        setShowAuthModal(true);
      } else if (event === 'SIGNED_IN') {
        if (initialAuthRedirectRef.current.isSignupConfirmation && session?.user) {
          completeSignupConfirmationRedirect();
        } else {
          cleanAuthRedirectUrl();
          if (
            showAuthModalRef.current &&
            authModalModeRef.current !== 'update_password' &&
            authModalModeRef.current !== 'email_confirmed'
          ) {
            setShowAuthModal(false);
            setAuthModalMode('signin');
            showToast('Signed in! Your work syncs automatically to the cloud.', 'success');
          }
        }
      }
    });
    return () => {
      mounted = false;
      subscription?.subscription?.unsubscribe();
    };
  }, [supabase, showToast]);

  // Ref for accessing latest active Studio design inside auth-login sync effect cleanly
  const latestWorkRef = useRef({ design, projectMeta, projectName, activeFloorId });
  latestWorkRef.current = { design, projectMeta, projectName, activeFloorId };

  useEffect(() => {
    if (!supabase || !authUser?.id) {
      setCloudProjects([]);
      setSyncStatus('local');
      return undefined;
    }

    let cancelled = false;
    setProjectsLoading(true);
    fetchCloudProjects(supabase, authUser.id).then(async ({ projects, error }) => {
      if (cancelled) return;
      if (error) {
        setProjectsLoading(false);
        setSyncStatus('error');
        return;
      }

      let nextCloud = projects;
      const existingKeys = new Set(projects.map((p) => p.projectKey));
      const { design: curDesign, projectMeta: curMeta, projectName: curName, activeFloorId: curFloor } =
        latestWorkRef.current;

      // Sync active work started before login so half-done progress is preserved in cloud
      if (designHasContent(curDesign)) {
        const up = await upsertCloudProject(supabase, authUser.id, {
          design: curDesign,
          projectMeta: curMeta,
          projectName: curName,
          activeFloorId: curFloor,
        });
        if (!cancelled && up.project) {
          nextCloud = [up.project, ...nextCloud.filter((p) => p.projectKey !== up.project.projectKey)];
          existingKeys.add(up.project.projectKey);
        }
      }

      // Promote any guest local-only projects created before sign-in
      const locals = readLocalProjects();
      for (const lp of locals) {
        if (lp?.projectKey && !existingKeys.has(lp.projectKey) && lp.projectData) {
          try {
            const hydrated = hydrateProjectRecord(lp);
            const up = await upsertCloudProject(supabase, authUser.id, hydrated);
            if (!cancelled && up.project) {
              nextCloud = [up.project, ...nextCloud.filter((p) => p.projectKey !== up.project.projectKey)];
              existingKeys.add(up.project.projectKey);
            }
          } catch {
            // Skip malformed local entry
          }
        }
      }

      if (!cancelled) {
        setCloudProjects(nextCloud);
        setProjectsLoading(false);
        setSyncStatus('synced');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [supabase, authUser?.id]);

  /** Open public read-only `?share=<slug>` URL on initial load if present */
  useEffect(() => {
    if (!supabase || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shareSlug = params.get('share');
    if (!shareSlug) return;
    fetchSharedProject(supabase, shareSlug).then(({ project, error }) => {
      if (error || !project) {
        showToast('Shared blueprint link could not be found or is no longer public.', 'error');
        return;
      }
      try {
        const hydrated = hydrateProjectRecord(project);
        reset(hydrated.design);
        setActiveFloorId(hydrated.activeFloorId);
        setProjectName(hydrated.projectName);
        setProjectMeta(hydrated.projectMeta);
        setMode('select');
        setIsSharedView(true);
        savedDesignRef.current = hydrated.design;
        setCanvas2dCenterTrigger((n) => n + 1);
        setCurrentView('studio');
        showToast(`Viewing shared read-only project "${hydrated.projectName}"`, 'info', 4200);
      } catch {
        showToast('Shared project data could not be loaded.', 'error');
      }
    });
  }, [supabase, reset, showToast]);

  /** Debounced local + cloud multi-project auto-save while editing in Studio */
  useEffect(() => {
    if (isSharedView || currentView !== 'studio' || !designHasContent(design)) return undefined;

    if (authUser && supabase) setSyncStatus('saving');

    const flushSave = async () => {
      const payload = { design, projectMeta, projectName, activeFloorId };
      saveAutosave(payload);
      const localEntry = upsertLocalProject(payload);
      if (localEntry) setLocalProjects(readLocalProjects());

      if (authUser?.id && supabase) {
        const { project: synced, error } = await upsertCloudProject(supabase, authUser.id, payload);
        if (error) {
          setSyncStatus('error');
        } else if (synced) {
          setSyncStatus('synced');
          setCloudProjects((prev) => [synced, ...prev.filter((p) => p.projectKey !== synced.projectKey)]);
        }
      }
    };

    const timer = setTimeout(flushSave, 1100);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(timer);
        flushSave();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isSharedView, currentView, design, projectMeta, projectName, activeFloorId, authUser, supabase]);

  /** Resume any saved Cloud or Local project back into Studio */
  const handleOpenSavedProject = useCallback((entry) => {
    try {
      const hydrated = hydrateProjectRecord(entry);
      reset(hydrated.design);
      setActiveFloorId(hydrated.activeFloorId);
      setSelectedId(null);
      setMode('wall');
      setWalkMode(false);
      setShowAllFloors(false);
      setIsGuideOpen(false);
      setActiveTemplateGuide(null);
      setProjectName(hydrated.projectName);
      setProjectMeta(hydrated.projectMeta);
      savedDesignRef.current = hydrated.design;
      setCanvas2dCenterTrigger((n) => n + 1);
      if (isCompactViewport) setViewportMode('3d');
      setCurrentView('studio');
      showToast(`Opened "${hydrated.projectName}"`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not open saved project', 'error');
    }
  }, [reset, showToast, isCompactViewport]);

  const handleNewBlankProject = useCallback(() => {
    reset(INITIAL_DESIGN);
    setActiveFloorId('floor-0');
    setSelectedId(null);
    setMode('wall');
    setWalkMode(false);
    setShowAllFloors(false);
    setIsGuideOpen(false);
    setActiveTemplateGuide(null);
    setProjectMeta({ projectId: ensureProjectKey({}) });
    setProjectName('Untitled Project');
    savedDesignRef.current = null;
    setCurrentView('studio');
  }, [reset]);

  const handleSaveCurrentToLibrary = useCallback(async () => {
    if (!designHasContent(design)) {
      showToast('Draw walls or add elements before saving to library', 'info');
      return;
    }
    const payload = { design, projectMeta, projectName, activeFloorId };
    saveAutosave(payload);
    upsertLocalProject(payload);
    setLocalProjects(readLocalProjects());

    if (authUser?.id && supabase) {
      setSyncStatus('saving');
      const { project: synced, error } = await upsertCloudProject(supabase, authUser.id, payload);
      if (error) {
        setSyncStatus('error');
        showToast('Saved locally; cloud sync failed', 'error');
      } else if (synced) {
        setSyncStatus('synced');
        setCloudProjects((prev) => [synced, ...prev.filter((p) => p.projectKey !== synced.projectKey)]);
        savedDesignRef.current = design;
        showToast(`Saved "${synced.projectName}" to Cloud`, 'success');
      }
    } else {
      savedDesignRef.current = design;
      showToast(`Saved "${projectName}" to Local Library`, 'success');
    }
  }, [design, projectMeta, projectName, activeFloorId, authUser, supabase, showToast]);

  const handleRenameSavedProject = useCallback(async (proj, newName) => {
    setLocalProjects(renameLocalProject(proj.projectKey, newName));
    if (proj.projectKey === projectMeta.projectId) {
      setProjectName(newName);
      setProjectMeta((prev) => ({ ...prev, projectName: newName }));
    }
    if (authUser?.id && supabase && proj.source === 'cloud') {
      const { error } = await renameCloudProject(supabase, authUser.id, proj.projectKey, newName, proj.projectData);
      if (!error) {
        setCloudProjects((prev) =>
          prev.map((p) => (p.projectKey === proj.projectKey ? { ...p, projectName: newName } : p))
        );
      }
    }
    showToast(`Renamed to "${newName}"`, 'info', 2200);
  }, [projectMeta.projectId, authUser, supabase, showToast]);

  const handleDuplicateSavedProject = useCallback(async (proj) => {
    try {
      const hydrated = hydrateProjectRecord(proj);
      const copyKey = ensureProjectKey({});
      const copyName = `${hydrated.projectName} (Copy)`;
      const copyPayload = {
        design: hydrated.design,
        projectMeta: { ...hydrated.projectMeta, projectId: copyKey, projectName: copyName },
        projectName: copyName,
        activeFloorId: hydrated.activeFloorId,
      };
      upsertLocalProject(copyPayload);
      setLocalProjects(readLocalProjects());
      if (authUser?.id && supabase) {
        const { project: synced } = await upsertCloudProject(supabase, authUser.id, copyPayload);
        if (synced) setCloudProjects((prev) => [synced, ...prev]);
      }
      showToast(`Duplicated "${copyName}"`, 'success');
    } catch {
      showToast('Failed to duplicate project', 'error');
    }
  }, [authUser, supabase, showToast]);

  const handleDeleteSavedProject = useCallback(async (proj) => {
    setLocalProjects(deleteLocalProject(proj.projectKey));
    if (authUser?.id && supabase && proj.source === 'cloud') {
      await deleteCloudProject(supabase, authUser.id, proj.projectKey);
      setCloudProjects((prev) => prev.filter((p) => p.projectKey !== proj.projectKey));
    }
    showToast(`Deleted "${proj.projectName}"`, 'info');
  }, [authUser, supabase, showToast]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    setAuthUser(null);
    setCloudProjects([]);
    setSyncStatus('local');
    showToast('Signed out cleanly (local drafts kept on this browser)', 'info');
  }, [showToast]);

  /** Fork a read-only `?share=` project into the user's own editable workspace */
  const handleForkSharedProject = useCallback(() => {
    const newKey = ensureProjectKey({});
    const copyName = `${projectName} (Copy)`;
    setIsSharedView(false);
    setProjectName(copyName);
    setProjectMeta((prev) => ({ ...prev, projectId: newKey, projectName: copyName }));
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    showToast(`Created editable copy "${copyName}"`, 'success');
  }, [projectName, showToast]);

  /** Publish/copy or revoke public read-only `?share=<slug>` URL for a cloud project */
  const handleToggleShareProject = useCallback(async (proj) => {
    if (!authUser?.id || !supabase) {
      showToast('Sign in to Supabase Cloud to create share links', 'info');
      setShowAuthModal(true);
      return;
    }
    const copyToClipboard = async (url) => {
      try {
        await navigator.clipboard?.writeText(url);
        showToast('Public client link copied to clipboard!', 'success');
      } catch {
        setDialogState({
          mode: 'alert',
          tone: 'info',
          title: 'Client Share Link Ready',
          message: url,
          confirmLabel: 'Done',
          onConfirm: () => setDialogState(null),
        });
      }
    };

    if (proj.isPublic && proj.shareSlug) {
      const url = buildShareUrl(proj.shareSlug);
      setDialogState({
        mode: 'confirm',
        tone: 'info',
        title: `Sharing "${proj.projectName}"`,
        message: `Public read-only URL:\n${url}\n\nClick "Disable Public Link" to revoke external access.`,
        confirmLabel: 'Disable Public Link',
        cancelLabel: 'Copy & Keep Active',
        onConfirm: async () => {
          setDialogState(null);
          const { project: updated, error } = await setCloudProjectShare(supabase, authUser.id, proj.projectKey, false, proj.shareSlug);
          if (!error && updated) {
            setCloudProjects((prev) => prev.map((p) => (p.projectKey === updated.projectKey ? updated : p)));
            showToast('Public share link disabled', 'info');
          }
        },
        onCancel: () => {
          setDialogState(null);
          copyToClipboard(url);
        },
      });
      return;
    }

    const { shareSlug, project: updated, error } = await setCloudProjectShare(
      supabase, authUser.id, proj.projectKey, true, proj.shareSlug
    );
    if (error || !shareSlug) {
      showToast('Could not generate public share link (check supabase schema update).', 'error');
      return;
    }
    if (updated) {
      setCloudProjects((prev) => prev.map((p) => (p.projectKey === updated.projectKey ? updated : p)));
    }
    await copyToClipboard(buildShareUrl(shareSlug));
  }, [authUser, supabase, showToast]);

  const handleShareCurrentProject = useCallback(async () => {
    if (!authUser?.id || !supabase) {
      showToast('Sign in with Google or Email to publish a client share link', 'info');
      setShowAuthModal(true);
      return;
    }
    if (!designHasContent(design)) {
      showToast('Draw a layout first before creating a share link', 'info');
      return;
    }
    const existingCloud = cloudProjects.find((p) => p.projectKey === projectMeta.projectId);
    let targetProj = existingCloud;
    if (!targetProj) {
      const { project: synced, error } = await upsertCloudProject(supabase, authUser.id, {
        design, projectMeta, projectName, activeFloorId,
      });
      if (error || !synced) {
        showToast('Could not upload project before sharing', 'error');
        return;
      }
      targetProj = synced;
      setCloudProjects((prev) => [synced, ...prev.filter((p) => p.projectKey !== synced.projectKey)]);
    }
    await handleToggleShareProject(targetProj);
  }, [authUser, supabase, design, cloudProjects, projectMeta, projectName, activeFloorId, handleToggleShareProject, showToast]);

  /** Resume locally auto-saved draft from LandingPage */
  const handleResumeDraft = useCallback(() => {
    const draft = readAutosave() || autosaveDraft;
    if (!draft) {
      setAutosaveDraft(null);
      return;
    }
    reset(draft.design);
    setActiveFloorId(draft.activeFloorId || draft.design.floors?.[0]?.id || 'floor-0');
    setSelectedId(null);
    setMode('wall');
    setShowAllFloors(false);
    setIsGuideOpen(false);
    setActiveTemplateGuide(null);
    setProjectName(draft.projectName || 'Untitled Project');
    setProjectMeta(draft.projectMeta || {});
    savedDesignRef.current = null;
    setCanvas2dCenterTrigger((n) => n + 1);
    setCurrentView('studio');
    showToast(`Resumed auto-saved draft "${draft.projectName}"`, 'success');
  }, [autosaveDraft, reset, showToast]);

  const handleDiscardDraft = useCallback(() => {
    clearAutosave();
    setAutosaveDraft(null);
    showToast('Cleared local auto-save draft', 'info', 2200);
  }, [showToast]);

  /** Load a starter template from the landing page (or directly from TEMPLATE_CATALOG). */
  const handleLoadTemplate = useCallback((tpl) => {
    // tpl must have: { project: schemaV1Object, activeFloorId, title, ... }
    // Run through normaliseProject to validate + fill defaults, then extract design.
    let loadedDesign;
    try {
      const raw = tpl.project || tpl.design; // support both shapes for compatibility
      const { project } = normaliseProject(raw);
      loadedDesign = projectToDesign(project);
    } catch (err) {
      setDialogState({
        mode: 'alert',
        tone: 'danger',
        title: 'Template Load Error',
        message: `Failed to load template "${tpl.title}": ${err.message}`,
        confirmLabel: 'OK',
        onConfirm: () => setDialogState(null),
      });
      return;
    }

    reset(loadedDesign);
    const firstFloorId = loadedDesign.floors[0]?.id || 'floor-0';
    setActiveFloorId(tpl.activeFloorId || firstFloorId);
    setSelectedId(null);
    setMode('wall');
    setShowAllFloors(false);
    setProjectMeta({ projectId: ensureProjectKey({}) });
    setProjectName(tpl.title);
    savedDesignRef.current = null;
    setHintDismissed(false);
    setActiveTemplateGuide(tpl);   // remember which template
    setIsGuideOpen(!isCompactViewport); // don't obscure small phone canvas automatically
    if (isCompactViewport) setViewportMode('3d');
    setCanvas2dCenterTrigger((n) => n + 1); // auto-fit 2D canvas
    setCurrentView('studio');
  }, [reset, isCompactViewport]);

  /** Close the template guide drawer */
  const handleCloseGuide = useCallback(() => {
    setIsGuideOpen(false);
  }, []);

  /** Toggle the template guide drawer (for Header button — re-opens last guide) */
  const handleToggleGuide = useCallback(() => {
    setIsGuideOpen((prev) => !prev);
  }, []);

  /**
   * Called by AiConvertModal when the user confirms & generates a 3D project.
   * Replaces the current design atomically as ONE undoable history entry.
   */
  const handleAiGenerateProject = useCallback(({ design: newDesign, projectName: newName }) => {
    // Normalise through the project pipeline to fill in any missing fields
    let loadedDesign;
    try {
      const rawProject = {
        schemaVersion: 1,
        projectId:     `ai-${Date.now()}`,
        projectName:   newName || 'AI Floor Plan',
        units:         'meters',
        floors:        newDesign.floors || [],
        settings:      {},
        metadata:      { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      };
      const { project } = normaliseProject(rawProject);
      loadedDesign = projectToDesign(project);
    } catch {
      // If normalisation fails, use the design as-is
      loadedDesign = newDesign;
    }

    // Atomic push — the entire AI conversion is ONE undo entry
    pushState(loadedDesign);

    // Update metadata
    const pName = newName || 'AI Floor Plan';
    setProjectName(pName);
    setProjectMeta({ projectId: ensureProjectKey({}), projectName: pName });
    setActiveFloorId(loadedDesign.floors?.[0]?.id || 'floor-0');
    setSelectedId(null);
    setMode('wall');
    setIsGuideOpen(false);
    setShowAllFloors(false);
    setCanvas2dCenterTrigger((n) => n + 1); // auto-fit 2D canvas

    // Close modal and navigate to studio
    setShowAiModal(false);
    if (isCompactViewport) setViewportMode('3d');
    setCurrentView('studio');

    // Show success toast
    showToast('3D structure generated from 2D floor plan', 'success', 4000);
  }, [pushState, showToast, isCompactViewport]);

  /** Update the project name */
  const handleProjectNameChange = useCallback((name) => {
    setProjectName(name);
    setProjectMeta((prev) => ({ ...prev, projectName: name }));
  }, []);

  // -----------------------------------------------------------------------
  // SAVE / LOAD — project file I/O
  // -----------------------------------------------------------------------

  /** Save the current design as a versioned .json project file. */
  const handleSaveProject = useCallback(() => {
    const meta = { ...projectMeta, projectName };
    const project = designToProject(design, meta);
    saveProjectToFile(project);
    savedDesignRef.current = design; // mark clean
    showToast(`Saved "${projectName}.envisioner.json"`, 'success');
  }, [design, projectMeta, projectName, showToast]);

  /**
   * Export the current design as a binary GLB file.
   * Does NOT modify design state, call pushState, setStateOnly, or reset.
   */
  const handleExportGlb = useCallback(async () => {
    try {
      const { exportGlb } = await import('./utils/exportGlb');
      await exportGlb(design, projectMeta);
      showToast('Exported GLTF 2.0 (.glb) 3D scene', 'success');
    } catch (err) {
      setDialogState({
        mode: 'alert',
        tone: 'danger',
        title: 'GLB Export Failed',
        message: err.message || 'Unable to serialize 3D scene to GLB.',
        confirmLabel: 'Close',
        onConfirm: () => setDialogState(null),
      });
    }
  }, [design, projectMeta, showToast]);

  /**
   * Export the current design as an Apple AR Quick Look (.usdz) archive.
   */
  const handleExportUsdz = useCallback(async (opts = {}) => {
    try {
      const { exportUsdz } = await import('./utils/exportUsdz');
      const res = await exportUsdz(design, projectMeta, opts);
      showToast(`Exported AR scene "${res.filename}"`, 'success');
    } catch (err) {
      setDialogState({
        mode: 'alert',
        tone: 'danger',
        title: 'USDZ Export Failed',
        message: err.message || 'Unable to serialize 3D scene to USDZ.',
        confirmLabel: 'Close',
        onConfirm: () => setDialogState(null),
      });
    }
  }, [design, projectMeta, showToast]);

  const getExportBaseSlug = useCallback(() => {
    const slug = (projectName || 'untitled-project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return slug || 'envisioner-project';
  }, [projectName]);

  const handleExportBlueprintSvg = useCallback(() => {
    if (!activeFloor) return;
    const svg = buildBlueprintSvg(activeFloor, { projectName, theme });
    const levelSlug = (activeFloor.label || 'floor').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const filename = `${getExportBaseSlug()}-${levelSlug}.svg`;
    downloadTextFile(svg, filename, 'image/svg+xml;charset=utf-8');
    showToast(`Exported 2D vector sheet "${filename}"`, 'success');
  }, [activeFloor, projectName, theme, getExportBaseSlug, showToast]);

  const handleExportBlueprintPng = useCallback(() => {
    if (!activeFloor) return;
    const svg = buildBlueprintSvg(activeFloor, { projectName, theme });
    const levelSlug = (activeFloor.label || 'floor').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const filename = `${getExportBaseSlug()}-${levelSlug}.png`;
    exportSvgAsPng(svg, filename)
      .then(() => showToast(`Exported 2D blueprint "${filename}"`, 'success'))
      .catch((err) => showToast(err.message || 'PNG blueprint export failed', 'error'));
  }, [activeFloor, projectName, theme, getExportBaseSlug, showToast]);

  const handleExport3dSnapshot = useCallback(() => {
    if (viewportMode === '2d' || !view3dSnapshotRef.current) {
      showToast('Switch to Split or 3D view to capture a 3D snapshot', 'info');
      return;
    }
    const dataUrl = view3dSnapshotRef.current();
    if (!dataUrl) {
      showToast('3D viewport snapshot unavailable', 'error');
      return;
    }
    const filename = `${getExportBaseSlug()}-3d-view.png`;
    downloadDataUrl(dataUrl, filename);
    showToast(`Saved 3D snapshot "${filename}"`, 'success');
  }, [viewportMode, getExportBaseSlug, showToast]);

  const handleExportScheduleCsv = useCallback((precomputedSchedule = null) => {
    const schedule = precomputedSchedule && precomputedSchedule.floors
      ? precomputedSchedule
      : computeProjectSchedule(design);
    const csv = scheduleToCsv(schedule, projectName);
    const filename = `${getExportBaseSlug()}-schedule.csv`;
    downloadTextFile(csv, filename, 'text/csv;charset=utf-8');
    showToast(`Exported quantity schedule "${filename}"`, 'success');
  }, [design, projectName, getExportBaseSlug, showToast]);

  /** Apply a loaded normalised project to Studio state cleanly. */
  const applyLoadedProject = useCallback((project, warnings) => {
    const loadedDesign = projectToDesign(project);
    reset(loadedDesign);

    setActiveFloorId(project.floors[0]?.id || 'floor-0');
    setSelectedId(null);
    setMode('wall');
    setShowAllFloors(false);
    setIsGuideOpen(false);
    setProjectName(project.projectName || 'Untitled Project');
    setProjectMeta({
      projectId: project.projectId,
      projectName: project.projectName,
      units: project.units,
      settings: project.settings,
      createdAt: project.metadata?.createdAt,
    });
    savedDesignRef.current = loadedDesign;
    setCanvas2dCenterTrigger((n) => n + 1);
    setCurrentView('studio');

    if (warnings.length > 0) {
      setDialogState({
        mode: 'alert',
        tone: 'info',
        title: `Loaded with ${warnings.length} Notice(s)`,
        message: warnings.map((w, i) => `${i + 1}. ${w}`).join('\n'),
        confirmLabel: 'Continue',
        onConfirm: () => setDialogState(null),
      });
    } else {
      showToast(`Loaded "${project.projectName || 'Untitled Project'}"`, 'success');
    }
  }, [reset, showToast]);

  /** Load a .json project file, replacing the current design atomically. */
  const handleLoadProject = useCallback(() => {
    loadProjectFromFile()
      .then(({ project, warnings }) => {
        const name = project.projectName || 'Untitled Project';
        const hasExistingWork = (design?.floors || []).some(
          (f) => (f.walls?.length || 0) > 0 || (f.furniture?.length || 0) > 0 || (f.stairs?.length || 0) > 0
        );

        if (!hasExistingWork) {
          applyLoadedProject(project, warnings);
          return;
        }

        setDialogState({
          mode: 'confirm',
          tone: 'warning',
          title: `Open "${name}"?`,
          message: 'Loading this project replaces your current workspace and resets undo/redo history.',
          confirmLabel: 'Load Project',
          cancelLabel: 'Cancel',
          onConfirm: () => {
            setDialogState(null);
            applyLoadedProject(project, warnings);
          },
          onCancel: () => setDialogState(null),
        });
      })
      .catch((err) => {
        if (err.message !== 'File selection cancelled.') {
          setDialogState({
            mode: 'alert',
            tone: 'danger',
            title: 'Invalid Project File',
            message: err.message,
            confirmLabel: 'Close',
            onConfirm: () => setDialogState(null),
          });
        }
      });
  }, [design, applyLoadedProject]);

  /** Select (or deselect) a wall, door, window, room, or furniture */
  const handleSelect = useCallback((id) => { setSelectedId(id); }, []);

  /** Activate a furniture type and switch to furniture-placement mode */
  const handleSelectFurnitureType = useCallback((type) => {
    setSelectedFurnitureType(type);
    setMode('furniture');
  }, []);

  /** Activate a stair type and switch to stair-placement mode */
  const handleSelectStairType = useCallback((type) => {
    setSelectedStairType(type);
    setMode('stairs');
  }, []);

  // -----------------------------------------------------------------------
  // CONTINUOUS handlers — three phases: start / live / commit
  // -----------------------------------------------------------------------

  // ----- Furniture: move -----

  const handleFurnMoveStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleMoveFurniture = useCallback((id, x, y) => {
    setStateOnly(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, x, y } : f),
    }));
  }, [withActiveFloor, furniture, setStateOnly]);

  const handleCommitMoveFurniture = useCallback((id, x, y) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, x, y } : f),
    }), snap);
  }, [withActiveFloor, furniture, pushState]);

  // ----- Furniture: rotate (drag handle) -----

  const handleFurnRotateStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleSetFurnitureRotation = useCallback((id, degrees) => {
    const normalized = ((degrees % 360) + 360) % 360;
    setStateOnly(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, rotation: normalized } : f),
    }));
  }, [withActiveFloor, furniture, setStateOnly]);

  const handleCommitFurnitureRotation = useCallback((id, degrees) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const normalized = ((degrees % 360) + 360) % 360;
    pushState(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, rotation: normalized } : f),
    }), snap);
  }, [withActiveFloor, furniture, pushState]);

  // ----- Furniture: scale slider -----

  const handleFurnScaleStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateFurnitureScale = useCallback((id, scale) => {
    const clamped = Math.max(0.8, Math.min(1.5, parseFloat(scale) || 1.0));
    setStateOnly(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, scale: clamped } : f),
    }));
  }, [withActiveFloor, furniture, setStateOnly]);

  const handleCommitFurnitureScale = useCallback((id, scale) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const clamped = Math.max(0.8, Math.min(1.5, parseFloat(scale) || 1.0));
    pushState(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, scale: clamped } : f),
    }), snap);
  }, [withActiveFloor, furniture, pushState]);

  // ----- Furniture: color picker -----

  const handleFurnColorStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateFurnitureColor = useCallback((id, color) => {
    setStateOnly(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, color } : f),
    }));
  }, [withActiveFloor, furniture, setStateOnly]);

  const handleCommitFurnitureColor = useCallback((id, color) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      furniture: furniture.map((f) => f.id === id ? { ...f, color } : f),
    }), snap);
  }, [withActiveFloor, furniture, pushState]);

  // ----- Stairs: move -----

  const handleStairMoveStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleMoveStair = useCallback((id, x, y) => {
    setStateOnly(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, x, y } : s),
    }));
  }, [withActiveFloor, stairs, setStateOnly]);

  const handleCommitMoveStair = useCallback((id, x, y) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, x, y } : s),
    }), snap);
  }, [withActiveFloor, stairs, pushState]);

  // ----- Stairs: rotate (drag handle) -----

  const handleStairRotateStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleSetStairRotation = useCallback((id, degrees) => {
    const normalized = ((degrees % 360) + 360) % 360;
    setStateOnly(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, rotation: normalized } : s),
    }));
  }, [withActiveFloor, stairs, setStateOnly]);

  const handleCommitStairRotation = useCallback((id, degrees) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const normalized = ((degrees % 360) + 360) % 360;
    pushState(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, rotation: normalized } : s),
    }), snap);
  }, [withActiveFloor, stairs, pushState]);

  // ----- Stairs: dimensions sliders -----

  const handleStairDimStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateStairDimensions = useCallback((id, patch) => {
    setStateOnly(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, ...patch } : s),
    }));
  }, [withActiveFloor, stairs, setStateOnly]);

  const handleCommitStairDimensions = useCallback((id, patch) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, ...patch } : s),
    }), snap);
  }, [withActiveFloor, stairs, pushState]);

  // ----- Stairs: color picker -----

  const handleStairColorStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateStairColor = useCallback((id, color) => {
    setStateOnly(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, color } : s),
    }));
  }, [withActiveFloor, stairs, setStateOnly]);

  const handleCommitStairColor = useCallback((id, color) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, color } : s),
    }), snap);
  }, [withActiveFloor, stairs, pushState]);

  // ----- Stairs: turn direction (discrete) -----

  const handleStairTurnChange = useCallback((id, direction) => {
    pushState(withActiveFloor({
      stairs: stairs.map((s) => s.id === id ? { ...s, turnDirection: direction } : s),
    }));
  }, [withActiveFloor, stairs, pushState]);

  // ----- Wall: material (color picker) -----

  const handleWallMatStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateWallMaterial = useCallback((wallId, patch) => {
    setStateOnly(withActiveFloor({
      walls: walls.map((w) =>
        w.id === wallId ? { ...w, material: { ...(w.material || {}), ...patch } } : w
      ),
    }));
  }, [withActiveFloor, walls, setStateOnly]);

  const handleCommitWallMaterial = useCallback((wallId, patch) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      walls: walls.map((w) =>
        w.id === wallId ? { ...w, material: { ...(w.material || {}), ...patch } } : w
      ),
    }), snap);
  }, [withActiveFloor, walls, pushState]);

  // ----- Wall: dimensions sliders (height, thickness) -----

  const handleWallDimStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateWallDimensions = useCallback((wallId, patch) => {
    setStateOnly(withActiveFloor({
      walls: walls.map((w) => w.id === wallId ? { ...w, ...patch } : w),
    }));
  }, [withActiveFloor, walls, setStateOnly]);

  const handleCommitWallDimensions = useCallback((wallId, patch) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      walls: walls.map((w) => w.id === wallId ? { ...w, ...patch } : w),
    }), snap);
  }, [withActiveFloor, walls, pushState]);

  // ----- Roof: material (color picker) — per room -----

  const handleRoofMatStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateRoomRoofMaterial = useCallback((roomId, patch) => {
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, roof: { ...(r.roof || {}), ...patch } } : r)
      : [...rooms, { id: roomId, roof: { ...patch } }];
    setStateOnly(withActiveFloor({ rooms: newRooms }));
  }, [withActiveFloor, rooms, setStateOnly]);

  const handleCommitRoofMaterial = useCallback((roomId, patch) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, roof: { ...(r.roof || {}), ...patch } } : r)
      : [...rooms, { id: roomId, roof: { ...patch } }];
    pushState(withActiveFloor({ rooms: newRooms }), snap);
  }, [withActiveFloor, rooms, pushState]);

  // ----- Roof: height slider -----

  const handleRoofHeightStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateRoomRoofHeight = useCallback((roomId, roofData) => {
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, roof: roofData } : r)
      : [...rooms, { id: roomId, roof: roofData }];
    setStateOnly(withActiveFloor({ rooms: newRooms }));
  }, [withActiveFloor, rooms, setStateOnly]);

  const handleCommitRoofHeight = useCallback((roomId, roofData) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, roof: roofData } : r)
      : [...rooms, { id: roomId, roof: roofData }];
    pushState(withActiveFloor({ rooms: newRooms }), snap);
  }, [withActiveFloor, rooms, pushState]);

  // ----- Floor: color picker — per room -----

  const handleFloorColorStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateRoomFloor = useCallback((roomId, floorColor) => {
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, floorColor } : r)
      : [...rooms, { id: roomId, floorColor }];
    setStateOnly(withActiveFloor({ rooms: newRooms }));
  }, [withActiveFloor, rooms, setStateOnly]);

  const handleCommitRoomFloor = useCallback((roomId, floorColor) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const existingRoom = rooms.find((r) => r.id === roomId);
    const newRooms = existingRoom
      ? rooms.map((r) => r.id === roomId ? { ...r, floorColor } : r)
      : [...rooms, { id: roomId, floorColor }];
    pushState(withActiveFloor({ rooms: newRooms }), snap);
  }, [withActiveFloor, rooms, pushState]);

  // ----- Global materials: color pickers (per active floor) -----

  const handleGlobalMatStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleUpdateMaterials = useCallback((patch) => {
    setStateOnly(withActiveFloor({ materials: { ...materials, ...patch } }));
  }, [withActiveFloor, materials, setStateOnly]);

  const handleCommitMaterials = useCallback((patch) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({ materials: { ...materials, ...patch } }), snap);
  }, [withActiveFloor, materials, pushState]);

  // ----- Door: slide along wall -----

  const handleDoorMoveStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleMoveDoor = useCallback((doorId, newPosition) => {
    setStateOnly(withActiveFloor({
      doors: doors.map((d) => d.id === doorId ? { ...d, position: newPosition } : d),
    }));
  }, [withActiveFloor, doors, setStateOnly]);

  const handleCommitMoveDoor = useCallback((doorId, newPosition) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      doors: doors.map((d) => d.id === doorId ? { ...d, position: newPosition } : d),
    }), snap);
  }, [withActiveFloor, doors, pushState]);

  // ----- Window: slide along wall -----

  const handleWindowMoveStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleMoveWindow = useCallback((windowId, newPosition) => {
    setStateOnly(withActiveFloor({
      windows: windows.map((w) => w.id === windowId ? { ...w, position: newPosition } : w),
    }));
  }, [withActiveFloor, windows, setStateOnly]);

  const handleCommitMoveWindow = useCallback((windowId, newPosition) => {
    const snap = snapRef.current;
    snapRef.current = null;
    pushState(withActiveFloor({
      windows: windows.map((w) => w.id === windowId ? { ...w, position: newPosition } : w),
    }), snap);
  }, [withActiveFloor, windows, pushState]);

  // ----- Wall endpoint drag -----

  const handleEndpointStart = useCallback(() => {
    snapRef.current = design;
  }, [design]);

  const handleMoveWallEndpoint = useCallback((wallId, whichEnd, newCoords) => {
    const oldWall = walls.find((w) => w.id === wallId);
    if (!oldWall) return;
    const oldLen = Math.hypot(oldWall.end.x - oldWall.start.x, oldWall.end.y - oldWall.start.y);
    const newWall = { ...oldWall };
    if (whichEnd === 'start') newWall.start = { ...newCoords };
    else newWall.end = { ...newCoords };
    const newLen = Math.hypot(newWall.end.x - newWall.start.x, newWall.end.y - newWall.start.y);
    const scaleFactor = newLen > 0 && oldLen > 0 ? oldLen / newLen : 1;
    function rescale(item) {
      if (item.wallId !== wallId) return item;
      let newT = item.position * scaleFactor;
      const halfW = (item.width / 2) / (newLen || 1);
      newT = Math.max(halfW, Math.min(1 - halfW, newT));
      return { ...item, position: newT };
    }
    setStateOnly(withActiveFloor({
      walls: walls.map((w) => w.id === wallId ? newWall : w),
      doors: doors.map(rescale),
      windows: windows.map(rescale),
    }));
  }, [withActiveFloor, walls, doors, windows, setStateOnly]);

  const handleCommitWallEndpoint = useCallback((wallId, whichEnd, newCoords) => {
    const snap = snapRef.current;
    snapRef.current = null;
    const oldWall = walls.find((w) => w.id === wallId);
    if (!oldWall) return;
    const oldLen = Math.hypot(oldWall.end.x - oldWall.start.x, oldWall.end.y - oldWall.start.y);
    const newWall = { ...oldWall };
    if (whichEnd === 'start') newWall.start = { ...newCoords };
    else newWall.end = { ...newCoords };
    const newLen = Math.hypot(newWall.end.x - newWall.start.x, newWall.end.y - newWall.start.y);
    const scaleFactor = newLen > 0 && oldLen > 0 ? oldLen / newLen : 1;
    function rescale(item) {
      if (item.wallId !== wallId) return item;
      let newT = item.position * scaleFactor;
      const halfW = (item.width / 2) / (newLen || 1);
      newT = Math.max(halfW, Math.min(1 - halfW, newT));
      return { ...item, position: newT };
    }
    pushState(withActiveFloor({
      walls: walls.map((w) => w.id === wallId ? newWall : w),
      doors: doors.map(rescale),
      windows: windows.map(rescale),
    }), snap);
  }, [withActiveFloor, walls, doors, windows, pushState]);

  // -----------------------------------------------------------------------
  // Keyboard shortcuts
  // -----------------------------------------------------------------------
  useEffect(() => {
    function handleKeyDown(e) {
      const inInput =
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (currentView === 'studio') handleSaveProject();
        return;
      }
      if (!inInput && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'c') {
        if (currentView === 'studio') { e.preventDefault(); handleCopySelected(); }
        return;
      }
      if (!inInput && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'v') {
        if (currentView === 'studio' && clipboardRef.current) { e.preventDefault(); pasteEntry(clipboardRef.current); }
        return;
      }
      if (!inInput && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        if (currentView === 'studio') { e.preventDefault(); handleDuplicateSelected(); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault(); undo(); return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault(); redo(); return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 't') {
        if (inInput) return;
        e.preventDefault();
        setTheme((prev) => {
          const next = prev === 'light' ? 'dark' : 'light';
          showToast(
            next === 'light' ? 'Switched to Atelier Vellum (Day)' : 'Switched to Carbon Jade (Night)',
            'info',
            2200
          );
          return next;
        });
        return;
      }

      if (inInput || currentView !== 'studio' || showAiModal || showScheduleModal || dialogState) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if (e.key === 'Escape') {
        if (walkMode) {
          setWalkMode(false);
          return;
        }
        setSelectedId(null);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (walkMode) return;
        const key = e.key.toLowerCase();
        if (key === 'r') {
          if (selectedId && furniture.some((f) => f.id === selectedId)) {
            e.preventDefault();
            handleRotateFurniture(selectedId);
          } else if (selectedId && stairs.some((s) => s.id === selectedId)) {
            e.preventDefault();
            handleRotateStair(selectedId);
          }
          return;
        }
        const MODE_KEYS = { s: 'select', w: 'wall', d: 'door', n: 'window', t: 'stairs', f: 'furniture', m: 'measure' };
        if (MODE_KEYS[key]) {
          e.preventDefault();
          setMode(MODE_KEYS[key]);
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentView, walkMode, showAiModal, showScheduleModal, dialogState,
    undo, redo, handleSaveProject,
    handleCopySelected, pasteEntry, handleDuplicateSelected,
    handleDeleteSelected, handleRotateFurniture, handleRotateStair,
    selectedId, furniture, stairs, showToast,
  ]);

  // -----------------------------------------------------------------------
  // Precompute floor base Ys for 3D stacking (for View3D)
  // -----------------------------------------------------------------------
  const floors = design?.floors || [];
  const floorBaseYs = useMemo(
    () => floors.map((_, i) => getFloorBaseY(floors, i)),
    [floors]
  );
  const activeFloorHeight = useMemo(() => {
    if (activeFloorIndex >= floors.length - 1) return 3;
    return getFloorBaseY(floors, activeFloorIndex + 1) - getFloorBaseY(floors, activeFloorIndex);
  }, [floors, activeFloorIndex]);

  // -----------------------------------------------------------------------
  // Centralized Collision & Support Validation
  // -----------------------------------------------------------------------
  const { invalidStairIds, overlappingFurnIds, unsupportedWallIds } = useMemo(() => {
    return computeFloorValidations({
      activeFloorId,
      walls,
      furniture,
      stairs,
      closedLoops,
      belowFloorLoops,
      isGroundFloor: activeFloorIndex <= 0,
      allFloors: floors
    });
  }, [activeFloorId, walls, furniture, stairs, closedLoops, belowFloorLoops, activeFloorIndex, floors]);

  // -----------------------------------------------------------------------
  // Live Floor Telemetry & Render
  // -----------------------------------------------------------------------
  const hasContent = walls.length > 0 || furniture.length > 0 || stairs.length > 0;
  const totalAreaSqm = useMemo(
    () => closedLoops.reduce((sum, l) => sum + (l.area || 0), 0),
    [closedLoops]
  );
  const validationIssuesCount =
    invalidStairIds.size + overlappingFurnIds.size + unsupportedWallIds.size;
  const validationSummaryParts = [];
  if (invalidStairIds.size > 0) validationSummaryParts.push(`${invalidStairIds.size} invalid stair(s)`);
  if (overlappingFurnIds.size > 0) validationSummaryParts.push(`${overlappingFurnIds.size} overlapping item(s)`);
  if (unsupportedWallIds.size > 0) validationSummaryParts.push(`${unsupportedWallIds.size} unsupported wall(s)`);

  const floorMetrics = {
    walls: walls.length,
    rooms: closedLoops.length,
    areaSqm: totalAreaSqm,
    issueCount: validationIssuesCount,
    issueSummary: validationSummaryParts.join(' · '),
  };

  // ---- Landing page view ----
  if (currentView === 'home') {
    return (
      <>
        <LandingPage
          onLaunchStudio={() => setCurrentView('studio')}
          onLoadTemplate={handleLoadTemplate}
          onOpenAiConvert={() => {
            setCurrentView('studio');
            setShowAiModal(true);
          }}
          onLoadProject={handleLoadProject}
          autosaveDraft={autosaveDraft}
          onResumeDraft={handleResumeDraft}
          onDiscardDraft={handleDiscardDraft}
          userProfile={userProfile}
          savedProjects={savedProjects}
          onOpenProjects={() => setShowProjectsModal(true)}
          onResumeSavedProject={handleOpenSavedProject}
          onOpenAuth={() => { setAuthModalMode('signin'); setShowAuthModal(true); }}
          theme={theme}
          onToggleTheme={handleToggleTheme}
        />
        <Suspense fallback={null}>
          {showAuthModal && (
            <AuthModal
              initialMode={authModalMode}
              confirmedEmail={authUser?.email || ''}
              isSameBrowserConfirm={confirmIsSameBrowser}
              onClose={() => {
                setShowAuthModal(false);
                setAuthModalMode('signin');
                setConfirmIsSameBrowser(false);
              }}
              onSignedOutLocal={() => {
                setAuthUser(null);
                showToast('Email confirmed! Signed out of this device.', 'success');
              }}
              onSuccess={(user) => {
                setAuthUser(user);
                showToast(
                  authModalMode === 'update_password'
                    ? 'Password updated! You are signed in.'
                    : 'Signed in! Your projects sync automatically.',
                  'success'
                );
                setAuthModalMode('signin');
                setConfirmIsSameBrowser(false);
              }}
            />
          )}
          {showProjectsModal && (
            <ProjectsModal
              projects={savedProjects}
              activeProjectKey={projectMeta?.projectId || null}
              userProfile={userProfile}
              loading={projectsLoading}
              hasCurrentWork={hasContent}
              onOpenProject={handleOpenSavedProject}
              onNewProject={handleNewBlankProject}
              onSaveCurrentCopy={handleSaveCurrentToLibrary}
              onRenameProject={handleRenameSavedProject}
              onDuplicateProject={handleDuplicateSavedProject}
              onDeleteProject={handleDeleteSavedProject}
              onToggleShareProject={handleToggleShareProject}
              onOpenAuth={() => setShowAuthModal(true)}
              onSignOut={handleSignOut}
              onClose={() => setShowProjectsModal(false)}
            />
          )}
        </Suspense>
        <StudioDialog {...(dialogState || { open: false })} open={Boolean(dialogState)} />
      </>
    );
  }

  return (
    <div className="app-container">
      <Header
        projectName={projectName}
        onProjectNameChange={handleProjectNameChange}
        onGoHome={handleGoHome}
        onSaveProject={handleSaveProject}
        onLoadProject={handleLoadProject}
        onExportGlb={handleExportGlb}
        onExportUsdz={handleExportUsdz}
        onExportBlueprintSvg={handleExportBlueprintSvg}
        onExportBlueprintPng={handleExportBlueprintPng}
        onExport3dSnapshot={handleExport3dSnapshot}
        onExportScheduleCsv={() => handleExportScheduleCsv(null)}
        onOpenSchedule={() => setShowScheduleModal(true)}
        onClear={handleClear}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        isDirty={isDirty}
        hasTemplateGuide={activeTemplateGuide !== null}
        guideActive={isGuideOpen && activeTemplateGuide !== null}
        onToggleGuide={handleToggleGuide}
        onAiConvert={() => setShowAiModal(true)}
        viewportMode={viewportMode}
        onSelectViewportPreset={handleSelectViewportPreset}
        userProfile={userProfile}
        syncStatus={syncStatus}
        savedProjectsCount={savedProjects.length}
        onOpenProjects={() => setShowProjectsModal(true)}
        onOpenAuth={() => setShowAuthModal(true)}
        onShareCurrentProject={handleShareCurrentProject}
        isSharedView={isSharedView}
        onForkSharedProject={handleForkSharedProject}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <div className={`studio-workspace${isCompactViewport && viewportMode === '3d' ? ' is-mobile-3d' : ''}`}>
        {/* Left Vertical Drafting Tool Rail */}
        <Toolbar
          mode={mode}
          onModeChange={setMode}
          selectedId={selectedId}
          onDeleteSelected={handleDeleteSelected}
          onFitView={() => setCanvas2dCenterTrigger((n) => n + 1)}
        />

        {/* Center Drafting & Spatial Stage */}
        <div className="studio-center-column">
          <FloorBar
            floors={floors}
            floorBaseYs={floorBaseYs}
            activeFloorId={activeFloorId}
            showAllFloors={showAllFloors}
            onSelectFloor={setActiveFloorId}
            onAddFloor={handleAddFloor}
            onDeleteFloor={requestDeleteFloor}
            onToggleShowAll={() => setShowAllFloors((prev) => !prev)}
            metrics={floorMetrics}
          />

          <main className="main-content">
            <div
              className="viewport-split"
              ref={splitContainerRef}
              style={isCompactViewport && viewportMode === 'split' ? { flexDirection: 'column' } : undefined}
            >
              {/* LEFT — 2D canvas (always shows active floor only) */}
              <div
                className={`panel panel-left vp-pane ${viewportMode === '3d' ? 'vp-pane-hidden' : ''}`}
                style={
                  viewportMode === 'split'
                    ? isCompactViewport
                      ? { width: '100%', height: `${splitPct}%`, flex: 'none' }
                      : { width: `${splitPct}%`, flex: 'none' }
                    : viewportMode === '2d'
                    ? { width: '100%', flex: '1 1 0%' }
                    : { display: 'none' }
                }
              >
                <Canvas2D
                  walls={walls}
                  doors={doors}
                  windows={windows}
                  rooms={rooms}
                  closedLoops={closedLoops}
                  materials={materials}
                  furniture={furniture}
                  stairs={stairs}
                  selectedDoorStyle={selectedDoorStyle}
                  selectedWindowStyle={selectedWindowStyle}
                  selectedFurnitureType={selectedFurnitureType}
                  selectedStairType={selectedStairType}
                  snapRotation={snapRotation}
                  mode={mode}
                  selectedId={selectedId}
                  invalidStairIds={invalidStairIds}
                  overlappingFurnIds={overlappingFurnIds}
                  unsupportedWallIds={unsupportedWallIds}
                  belowFloorWalls={belowFloorWalls}
                  belowFloorLoops={belowFloorLoops}
                  isGroundFloor={activeFloorIndex <= 0}
                  onAddWall={handleAddWall}
                  onAddDoor={handleAddDoor}
                  onAddWindow={handleAddWindow}
                  onAddFurniture={handleAddFurniture}
                  onSelect={handleSelect}
                  onDoorMoveStart={handleDoorMoveStart}
                  onMoveDoor={handleMoveDoor}
                  onCommitMoveDoor={handleCommitMoveDoor}
                  onWindowMoveStart={handleWindowMoveStart}
                  onMoveWindow={handleMoveWindow}
                  onCommitMoveWindow={handleCommitMoveWindow}
                  onEndpointStart={handleEndpointStart}
                  onMoveWallEndpoint={handleMoveWallEndpoint}
                  onCommitWallEndpoint={handleCommitWallEndpoint}
                  onFurnMoveStart={handleFurnMoveStart}
                  onMoveFurniture={handleMoveFurniture}
                  onCommitMoveFurniture={handleCommitMoveFurniture}
                  onFurnRotateStart={handleFurnRotateStart}
                  onSetFurnitureRotation={handleSetFurnitureRotation}
                  onCommitFurnitureRotation={handleCommitFurnitureRotation}
                  onAddStair={handleAddStair}
                  onStairMoveStart={handleStairMoveStart}
                  onMoveStair={handleMoveStair}
                  onCommitMoveStair={handleCommitMoveStair}
                  onStairRotateStart={handleStairRotateStart}
                  onSetStairRotation={handleSetStairRotation}
                  onCommitStairRotation={handleCommitStairRotation}
                  onToggleDoor={handleToggleDoor}
                  centerTrigger={canvas2dCenterTrigger}
                  gridStep={gridStep}
                  onChangeGridStep={setGridStep}
                  showAnnotations={showAnnotations}
                  onToggleAnnotations={() => setShowAnnotations((v) => !v)}
                  hasContent={hasContent}
                  hintDismissed={hintDismissed}
                  onDismissHint={() => setHintDismissed(true)}
                  theme={theme}
                />
              </div>

              {/* Draggable vertical divider */}
              {viewportMode === 'split' && (
                <div
                  className={`vp-divider ${isDraggingSplit ? 'dragging' : ''}`}
                  onMouseDown={handleSplitMouseDown}
                  title="Drag horizontally to resize 2D and 3D views"
                />
              )}

              {/* RIGHT — live 3D viewport */}
              <div
                className={`panel panel-right vp-pane ${viewportMode === '2d' ? 'vp-pane-hidden' : ''}`}
                style={
                  viewportMode === 'split'
                    ? isCompactViewport
                      ? { width: '100%', height: `calc(${100 - splitPct}% - 5px)`, flex: '1 1 0%' }
                      : { width: `calc(${100 - splitPct}% - 5px)`, flex: '1 1 0%' }
                    : viewportMode === '3d'
                    ? { width: '100%', flex: '1 1 0%' }
                    : { display: 'none' }
                }
              >
                <Suspense fallback={<div className="viewport-loading-fallback">Loading 3D engine...</div>}>
                  <View3D
                    walls={walls}
                    doors={doors}
                    windows={windows}
                    rooms={rooms}
                    closedLoops={closedLoops}
                    materials={materials}
                    furniture={furniture}
                    stairs={stairs}
                    invalidStairIds={invalidStairIds}
                    overlappingFurnIds={overlappingFurnIds}
                    unsupportedWallIds={unsupportedWallIds}
                    allFloors={floors}
                    activeFloorId={activeFloorId}
                    floorBaseYs={floorBaseYs}
                    showAllFloors={showAllFloors}
                    selectedId={selectedId}
                    mode={mode}
                    snapRotation={snapRotation}
                    onSelect={handleSelect}
                    onToggleDoor={handleToggleDoor}
                    onToggleWindow={handleToggleWindow}
                    onFurnRotateStart={handleFurnRotateStart}
                    onSetFurnitureRotation={handleSetFurnitureRotation}
                    onCommitFurnitureRotation={handleCommitFurnitureRotation}
                    snapshotRef={view3dSnapshotRef}
                    onTakeSnapshot={handleExport3dSnapshot}
                    onExportUsdz={handleExportUsdz}
                    walkMode={walkMode}
                    onWalkModeChange={setWalkMode}
                    theme={theme}
                  />
                </Suspense>
              </div>

              {isDraggingSplit && <div className="vp-drag-overlay" />}
            </div>

            {isGuideOpen && activeTemplateGuide && (
              <TemplateGuideDrawer
                template={activeTemplateGuide}
                onClose={handleCloseGuide}
              />
            )}
          </main>

          <DebugPanel data={design} isOpen={debugOpen} onClose={() => setDebugOpen(false)} />

          <StatusBar
            mode={mode}
            debugOpen={debugOpen}
            onToggleDebug={() => setDebugOpen((v) => !v)}
          />
        </div>

        {/* Right Property Inspector Sidebar */}
        <Sidebar
          selectedId={selectedId}
          walls={walls}
          doors={doors}
          windows={windows}
          closedLoops={closedLoops}
          rooms={rooms}
          materials={materials}
          furniture={furniture}
          selectedDoorStyle={selectedDoorStyle}
          selectedWindowStyle={selectedWindowStyle}
          selectedFurnitureType={selectedFurnitureType}
          snapRotation={snapRotation}
          mode={mode}
          onUpdateRoomName={handleUpdateRoomName}
          onUpdateRoomRoof={handleUpdateRoomRoof}
          onApplyWallMaterialToAll={handleApplyWallMaterialToAll}
          onApplyRoofMaterialToAll={handleApplyRoofMaterialToAll}
          onSelectDoorStyle={setSelectedDoorStyle}
          onSelectWindowStyle={setSelectedWindowStyle}
          onUpdateDoorProps={handleUpdateDoorProps}
          onUpdateWindowProps={handleUpdateWindowProps}
          onSelectFurnitureType={handleSelectFurnitureType}
          selectedStairType={selectedStairType}
          onSelectStairType={handleSelectStairType}
          onToggleDoor={handleToggleDoor}
          onToggleWindow={handleToggleWindow}
          onFlipDoorHinge={handleFlipDoorHinge}
          onFlipDoorSwing={handleFlipDoorSwing}
          onWallMatStart={handleWallMatStart}
          onUpdateWallMaterial={handleUpdateWallMaterial}
          onCommitWallMaterial={handleCommitWallMaterial}
          onWallDimStart={handleWallDimStart}
          onUpdateWallDimensions={handleUpdateWallDimensions}
          onCommitWallDimensions={handleCommitWallDimensions}
          onRoofMatStart={handleRoofMatStart}
          onUpdateRoomRoofMaterial={handleUpdateRoomRoofMaterial}
          onCommitRoofMaterial={handleCommitRoofMaterial}
          onRoofHeightStart={handleRoofHeightStart}
          onUpdateRoomRoofHeight={handleUpdateRoomRoofHeight}
          onCommitRoofHeight={handleCommitRoofHeight}
          onFloorColorStart={handleFloorColorStart}
          onUpdateRoomFloor={handleUpdateRoomFloor}
          onCommitRoomFloor={handleCommitRoomFloor}
          onGlobalMatStart={handleGlobalMatStart}
          onUpdateMaterials={handleUpdateMaterials}
          onCommitMaterials={handleCommitMaterials}
          onFurnColorStart={handleFurnColorStart}
          onUpdateFurnitureColor={handleUpdateFurnitureColor}
          onCommitFurnitureColor={handleCommitFurnitureColor}
          onFurnScaleStart={handleFurnScaleStart}
          onUpdateFurnitureScale={handleUpdateFurnitureScale}
          onCommitFurnitureScale={handleCommitFurnitureScale}
          onStairColorStart={handleStairColorStart}
          onUpdateStairColor={handleUpdateStairColor}
          onCommitStairColor={handleCommitStairColor}
          onStairDimStart={handleStairDimStart}
          onUpdateStairDimensions={handleUpdateStairDimensions}
          onCommitStairDimensions={handleCommitStairDimensions}
          onStairTurnChange={handleStairTurnChange}
          activeFloorIndex={activeFloorIndex}
          totalFloors={(design?.floors || []).length}
          floorHeight={activeFloorHeight}
          stairs={stairs}
          onToggleSnapRotation={() => setSnapRotation((prev) => !prev)}
          isOpen={sidebarOpen}
          hideMobileFab={walkMode}
          onToggleOpen={() => setSidebarOpen((prev) => !prev)}
        />
      </div>

      <Suspense fallback={null}>
        {/* AI Convert Modal */}
        {showAiModal && (
          <AiConvertModal
            onClose={() => setShowAiModal(false)}
            onGenerateProject={handleAiGenerateProject}
            theme={theme}
          />
        )}

        {/* Room & Material Quantity Schedule Modal */}
        {showScheduleModal && (
          <ScheduleModal
            design={design}
            projectName={projectName}
            onExportCsv={(sched) => handleExportScheduleCsv(sched)}
            onClose={() => setShowScheduleModal(false)}
          />
        )}

        {/* Auth Sign In / Create Account Modal */}
        {showAuthModal && (
          <AuthModal
            initialMode={authModalMode}
            confirmedEmail={authUser?.email || ''}
            isSameBrowserConfirm={confirmIsSameBrowser}
            onClose={() => {
              setShowAuthModal(false);
              setAuthModalMode('signin');
              setConfirmIsSameBrowser(false);
            }}
            onSignedOutLocal={() => {
              setAuthUser(null);
              showToast('Email confirmed! Signed out of this device.', 'success');
            }}
            onSuccess={(user) => {
              setAuthUser(user);
              showToast(
                authModalMode === 'update_password'
                  ? 'Password updated! Your work syncs automatically.'
                  : 'Signed in! Your work syncs automatically to the cloud.',
                'success'
              );
              setAuthModalMode('signin');
              setConfirmIsSameBrowser(false);
            }}
          />
        )}

        {/* Saved Cloud & Local Projects Library Modal */}
        {showProjectsModal && (
          <ProjectsModal
            projects={savedProjects}
            activeProjectKey={projectMeta?.projectId || null}
            userProfile={userProfile}
            loading={projectsLoading}
            hasCurrentWork={hasContent}
            onOpenProject={handleOpenSavedProject}
            onNewProject={handleNewBlankProject}
            onSaveCurrentCopy={handleSaveCurrentToLibrary}
            onRenameProject={handleRenameSavedProject}
            onDuplicateProject={handleDuplicateSavedProject}
            onDeleteProject={handleDeleteSavedProject}
            onToggleShareProject={handleToggleShareProject}
            onOpenAuth={() => setShowAuthModal(true)}
            onSignOut={handleSignOut}
            onClose={() => setShowProjectsModal(false)}
          />
        )}
      </Suspense>

      {/* In-App Confirmation / Alert Dialog */}
      <StudioDialog {...(dialogState || { open: false })} open={Boolean(dialogState)} />

      {/* Studio Toast Notification */}
      {toast && (
        <div className={`ai-toast ai-toast--${toast.tone || 'info'}`} role="status" aria-live="polite">
          {toast.tone === 'success' && <CheckCircle2 size={15} aria-hidden="true" />}
          {toast.tone === 'error' && <AlertTriangle size={15} aria-hidden="true" />}
          {toast.tone === 'info' && <Info size={15} aria-hidden="true" />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
