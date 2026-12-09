/**
 * autosave.js — LocalStorage draft persistence and crash recovery.
 *
 * Uses the canonical v1 project schema via project.js so recovered drafts
 * pass through normaliseProject() before entering Studio state.
 */

import { designToProject, normaliseProject, projectToDesign } from './project.js';

export const AUTOSAVE_STORAGE_KEY = 'envisioner-autosave-v1';

/**
 * Returns true if the design has any user-authored architectural elements.
 */
export function designHasContent(design) {
  const floors = design?.floors;
  if (!Array.isArray(floors)) return false;
  return floors.some(
    (f) =>
      (f.walls?.length || 0) > 0 ||
      (f.doors?.length || 0) > 0 ||
      (f.windows?.length || 0) > 0 ||
      (f.furniture?.length || 0) > 0 ||
      (f.stairs?.length || 0) > 0
  );
}

/**
 * Packages current Studio state into a serializable autosave envelope.
 */
export function serializeAutosave({ design, projectMeta = {}, projectName = 'Untitled Project', activeFloorId = 'floor-0' }) {
  const savedAt = new Date().toISOString();
  const project = designToProject(design, { ...projectMeta, projectName });
  return {
    version: 1,
    savedAt,
    activeFloorId,
    project,
  };
}

/**
 * Saves the current draft to storage when available. Returns true if saved.
 */
export function saveAutosave(payload, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !designHasContent(payload?.design)) return false;
  try {
    const envelope = serializeAutosave(payload);
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears any stored draft from storage.
 */
export function clearAutosave(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

/**
 * Reads and validates an autosaved draft.
 * Returns null if no draft exists, it has no content, or validation fails.
 */
export function readAutosave(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.project) return null;

    const { project } = normaliseProject(parsed.project);
    const design = projectToDesign(project);
    if (!designHasContent(design)) return null;

    const floors = design.floors || [];
    const activeFloorId =
      floors.some((f) => f.id === parsed.activeFloorId) ? parsed.activeFloorId : (floors[0]?.id || 'floor-0');

    const wallCount = floors.reduce((sum, f) => sum + (f.walls?.length || 0), 0);
    const doorCount = floors.reduce((sum, f) => sum + (f.doors?.length || 0), 0);
    const windowCount = floors.reduce((sum, f) => sum + (f.windows?.length || 0), 0);
    const itemCount = floors.reduce((sum, f) => sum + (f.furniture?.length || 0) + (f.stairs?.length || 0), 0);

    return {
      savedAt: parsed.savedAt || project.metadata?.updatedAt || null,
      activeFloorId,
      project,
      design,
      projectName: project.projectName || 'Untitled Project',
      projectMeta: {
        projectId: project.projectId,
        projectName: project.projectName,
        units: project.units,
        settings: project.settings,
        createdAt: project.metadata?.createdAt,
      },
      summary: {
        floorCount: floors.length,
        wallCount,
        doorCount,
        windowCount,
        itemCount,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Formats an ISO timestamp into a short relative label ("Just now", "5m ago", etc.).
 */
export function formatRelativeTime(isoString, nowMs = Date.now()) {
  if (!isoString) return 'Recently';
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return 'Recently';
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString();
}
