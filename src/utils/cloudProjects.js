/**
 * cloudProjects.js — Multi-project Cloud (Supabase) & Local Library persistence.
 *
 * Ensures every half-finished project can be continued seamlessly across browser
 * closes and logins without manual .json re-import.
 */

import { designToProject, normaliseProject, projectToDesign } from './project.js';
import { floorRoomLoops } from './geometry.js';
import { designHasContent } from './autosave.js';

export const LOCAL_PROJECTS_STORAGE_KEY = 'envisioner-local-projects-v1';

/**
 * Generates a stable project ID if one is not already present in `projectMeta`.
 */
export function ensureProjectKey(projectMeta = {}) {
  if (projectMeta?.projectId) return projectMeta.projectId;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `proj-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Summarizes floors, walls, rooms, and total m² and serializes canonical v1 schema.
 */
export function buildProjectRecord({
  design,
  projectMeta = {},
  projectName = 'Untitled Project',
  activeFloorId = 'floor-0',
}) {
  const projectKey = ensureProjectKey(projectMeta);
  const resolvedName = String(projectName || 'Untitled Project').trim() || 'Untitled Project';
  const meta = {
    ...projectMeta,
    projectId: projectKey,
    projectName: resolvedName,
  };
  const project = designToProject(design, meta);
  const floors = project.floors || [];

  let wallCount = 0;
  let roomCount = 0;
  let totalAreaSqm = 0;

  for (const floor of floors) {
    wallCount += floor.walls?.length || 0;
    const loops = floorRoomLoops(floor);
    roomCount += loops.length;
    totalAreaSqm += loops.reduce((sum, l) => sum + (l.area || 0), 0);
  }

  return {
    projectKey,
    projectName: resolvedName,
    activeFloorId: floors.some((f) => f.id === activeFloorId) ? activeFloorId : (floors[0]?.id || 'floor-0'),
    floorCount: floors.length,
    wallCount,
    roomCount,
    totalAreaSqm: Math.round(totalAreaSqm * 100) / 100,
    updatedAt: new Date().toISOString(),
    projectData: project,
  };
}

/**
 * Converts a stored project record (cloud row or local entry) back into Studio state.
 */
export function hydrateProjectRecord(entry) {
  if (!entry || !entry.projectData) {
    throw new Error('Project record has no data.');
  }
  const { project, warnings } = normaliseProject(entry.projectData);
  const design = projectToDesign(project);
  const floors = design.floors || [];
  const activeFloorId = floors.some((f) => f.id === entry.activeFloorId)
    ? entry.activeFloorId
    : (floors[0]?.id || 'floor-0');

  return {
    project,
    design,
    warnings,
    activeFloorId,
    projectName: entry.projectName || project.projectName || 'Untitled Project',
    projectMeta: {
      projectId: project.projectId || entry.projectKey,
      projectName: entry.projectName || project.projectName || 'Untitled Project',
      units: project.units,
      settings: project.settings,
      createdAt: project.metadata?.createdAt,
    },
  };
}

// ---------------------------------------------------------------------------
// Local Multi-Project Library (available offline / when signed out)
// ---------------------------------------------------------------------------

export function readLocalProjects(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(LOCAL_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && item.projectKey && item.projectData)
      .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0))
      .map((item) => ({ ...item, source: 'local' }));
  } catch {
    return [];
  }
}

export function upsertLocalProject(payload, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !designHasContent(payload?.design)) return null;
  try {
    const record = buildProjectRecord(payload);
    const existing = readLocalProjects(storage).filter((p) => p.projectKey !== record.projectKey);
    const nextList = [{ ...record, source: 'local' }, ...existing].slice(0, 30);
    storage.setItem(LOCAL_PROJECTS_STORAGE_KEY, JSON.stringify(nextList));
    return { ...record, source: 'local' };
  } catch {
    return null;
  }
}

export function deleteLocalProject(projectKey, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !projectKey) return [];
  try {
    const nextList = readLocalProjects(storage).filter((p) => p.projectKey !== projectKey);
    storage.setItem(LOCAL_PROJECTS_STORAGE_KEY, JSON.stringify(nextList));
    return nextList;
  } catch {
    return [];
  }
}

export function renameLocalProject(projectKey, newName, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || !projectKey) return [];
  const trimmed = String(newName || '').trim() || 'Untitled Project';
  try {
    const nextList = readLocalProjects(storage).map((p) => {
      if (p.projectKey !== projectKey) return p;
      return {
        ...p,
        projectName: trimmed,
        updatedAt: new Date().toISOString(),
        projectData: {
          ...p.projectData,
          projectName: trimmed,
        },
      };
    });
    storage.setItem(LOCAL_PROJECTS_STORAGE_KEY, JSON.stringify(nextList));
    return nextList;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Supabase Cloud Projects CRUD
// ---------------------------------------------------------------------------

export function generateShareSlug() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function buildShareUrl(shareSlug, origin = typeof window !== 'undefined' ? window.location.origin : '') {
  if (!shareSlug) return '';
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  return `${cleanOrigin}/?share=${encodeURIComponent(shareSlug)}`;
}

function normalizeCloudRow(row) {
  return {
    id: row.id,
    projectKey: row.project_key,
    projectName: row.project_name || 'Untitled Project',
    activeFloorId: row.active_floor_id || 'floor-0',
    floorCount: Number(row.floor_count ?? row.project_data?.floors?.length ?? 1),
    wallCount: Number(row.wall_count ?? 0),
    roomCount: Number(row.room_count ?? 0),
    totalAreaSqm: Number(row.total_area_sqm ?? 0),
    isPublic: Boolean(row.is_public),
    shareSlug: row.share_slug || null,
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
    projectData: row.project_data,
    source: 'cloud',
  };
}

export async function fetchCloudProjects(supabase, userId) {
  if (!supabase || !userId) return { projects: [], error: null };
  const { data, error } = await supabase
    .from('projects')
    .select('id, project_key, project_name, active_floor_id, floor_count, wall_count, room_count, total_area_sqm, is_public, share_slug, updated_at, created_at, project_data')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) return { projects: [], error };
  return { projects: (data || []).map(normalizeCloudRow), error: null };
}

export async function upsertCloudProject(supabase, userId, payload) {
  if (!supabase || !userId || !designHasContent(payload?.design)) {
    return { project: null, error: null };
  }
  const rec = buildProjectRecord(payload);
  const { data, error } = await supabase
    .from('projects')
    .upsert(
      {
        user_id: userId,
        project_key: rec.projectKey,
        project_name: rec.projectName,
        active_floor_id: rec.activeFloorId,
        floor_count: rec.floorCount,
        wall_count: rec.wallCount,
        room_count: rec.roomCount,
        total_area_sqm: rec.totalAreaSqm,
        project_data: rec.projectData,
      },
      { onConflict: 'user_id,project_key' }
    )
    .select('id, project_key, project_name, active_floor_id, floor_count, wall_count, room_count, total_area_sqm, is_public, share_slug, updated_at, created_at, project_data')
    .single();

  if (error) return { project: null, error };
  return { project: normalizeCloudRow(data), error: null };
}

export async function deleteCloudProject(supabase, userId, projectKey) {
  if (!supabase || !userId || !projectKey) return { error: null };
  const { error } = await supabase
    .from('projects')
    .delete()
    .eq('user_id', userId)
    .eq('project_key', projectKey);
  return { error };
}

export async function renameCloudProject(supabase, userId, projectKey, newName, existingProjectData = null) {
  if (!supabase || !userId || !projectKey) return { error: null };
  const trimmed = String(newName || '').trim() || 'Untitled Project';
  const patch = { project_name: trimmed };
  if (existingProjectData) {
    patch.project_data = { ...existingProjectData, projectName: trimmed };
  }
  const { error } = await supabase
    .from('projects')
    .update(patch)
    .eq('user_id', userId)
    .eq('project_key', projectKey);
  return { error };
}

export async function setCloudProjectShare(supabase, userId, projectKey, isPublic, existingSlug = null) {
  if (!supabase || !userId || !projectKey) {
    return { isPublic: false, shareSlug: null, error: new Error('Cloud sync required for share links.') };
  }
  const shareSlug = isPublic ? (existingSlug || generateShareSlug()) : existingSlug;
  const { data, error } = await supabase
    .from('projects')
    .update({ is_public: Boolean(isPublic), share_slug: shareSlug })
    .eq('user_id', userId)
    .eq('project_key', projectKey)
    .select('id, project_key, project_name, active_floor_id, floor_count, wall_count, room_count, total_area_sqm, is_public, share_slug, updated_at, created_at, project_data')
    .single();

  if (error) return { isPublic: false, shareSlug: null, error };
  return {
    isPublic: Boolean(data.is_public),
    shareSlug: data.share_slug || null,
    project: normalizeCloudRow(data),
    error: null,
  };
}

export async function fetchSharedProject(supabase, shareSlug) {
  const cleanSlug = String(shareSlug || '').trim();
  if (!supabase || !cleanSlug) {
    return { project: null, error: new Error('Invalid share link.') };
  }
  const { data, error } = await supabase
    .from('projects')
    .select('id, project_key, project_name, active_floor_id, floor_count, wall_count, room_count, total_area_sqm, is_public, share_slug, updated_at, created_at, project_data')
    .eq('share_slug', cleanSlug)
    .eq('is_public', true)
    .single();

  if (error || !data) {
    return { project: null, error: error || new Error('Shared project not found or link revoked.') };
  }
  return { project: normalizeCloudRow(data), error: null };
}
