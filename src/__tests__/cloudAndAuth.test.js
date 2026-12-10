/**
 * cloudAndAuth.test.js — Unit tests for Supabase config checks, user profile
 * normalization, local multi-project persistence, cloud CRUD payload hydration,
 * and cross-login draft promotion safety.
 */

import { describe, it, expect } from 'vitest';
import {
  buildEmailConfirmRedirectUrl,
  captureAuthRedirectContext,
  clearPendingBrowserVerification,
  createVerificationSessionId,
  formatUserProfile,
  hasMatchingBrowserVerification,
  isSupabaseConfigured,
  normalizeSupabaseUrl,
  registerPendingBrowserVerification,
} from '../utils/supabaseClient';
import {
  LOCAL_PROJECTS_STORAGE_KEY,
  ensureProjectKey,
  buildProjectRecord,
  hydrateProjectRecord,
  readLocalProjects,
  upsertLocalProject,
  renameLocalProject,
  deleteLocalProject,
  fetchCloudProjects,
  upsertCloudProject,
  deleteCloudProject,
} from '../utils/cloudProjects';

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
  };
}

function makeSampleDesign() {
  return {
    floors: [
      {
        id: 'floor-0',
        label: 'Ground Floor',
        walls: [
          { id: 'w1', start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, height: 3, thickness: 0.2 },
          { id: 'w2', start: { x: 5, y: 0 }, end: { x: 5, y: 4 }, height: 3, thickness: 0.2 },
          { id: 'w3', start: { x: 5, y: 4 }, end: { x: 0, y: 4 }, height: 3, thickness: 0.2 },
          { id: 'w4', start: { x: 0, y: 4 }, end: { x: 0, y: 0 }, height: 3, thickness: 0.2 },
        ],
        doors: [],
        windows: [],
        rooms: [],
        materials: {},
        furniture: [],
        stairs: [],
      },
    ],
  };
}

describe('supabaseClient.js', () => {
  it('strips accidentally pasted /rest/v1 or /auth/v1 suffixes from Supabase URLs', () => {
    expect(normalizeSupabaseUrl('https://abcxyz.supabase.co/rest/v1/')).toBe('https://abcxyz.supabase.co');
    expect(normalizeSupabaseUrl('https://abcxyz.supabase.co/rest/v1')).toBe('https://abcxyz.supabase.co');
    expect(normalizeSupabaseUrl('https://abcxyz.supabase.co/auth/v1/')).toBe('https://abcxyz.supabase.co');
    expect(normalizeSupabaseUrl('https://abcxyz.supabase.co/')).toBe('https://abcxyz.supabase.co');
  });

  it('validates env config safely and rejects placeholder keys', () => {
    expect(isSupabaseConfigured({})).toBe(false);
    expect(
      isSupabaseConfigured({
        VITE_SUPABASE_URL: 'https://your-project-id.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'abc',
      })
    ).toBe(false);
    expect(
      isSupabaseConfigured({
        VITE_SUPABASE_URL: 'https://abcxyz.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.realkey',
      })
    ).toBe(true);
  });

  it('extracts normalized display name, initials, and avatar from Google or Email users', () => {
    const googleProfile = formatUserProfile({
      id: 'u1',
      email: 'alex@gmail.com',
      app_metadata: { provider: 'google' },
      user_metadata: { full_name: 'Alex Morgan', avatar_url: 'https://example.com/a.jpg' },
    });
    expect(googleProfile.name).toBe('Alex Morgan');
    expect(googleProfile.initials).toBe('AM');
    expect(googleProfile.provider).toBe('google');

    const emailProfile = formatUserProfile({
      id: 'u2',
      email: 'architect@studio.io',
      user_metadata: {},
    });
    expect(emailProfile.name).toBe('architect');
    expect(emailProfile.initials).toBe('A');
  });

  it('creates unique verification IDs and builds confirm_session redirect URLs cleanly', () => {
    const id1 = createVerificationSessionId();
    const id2 = createVerificationSessionId();
    expect(id1.length).toBeGreaterThanOrEqual(12);
    expect(id1).not.toBe(id2);

    expect(buildEmailConfirmRedirectUrl(id1, 'https://envisioner-nine.vercel.app/')).toBe(
      `https://envisioner-nine.vercel.app/?confirm_session=${encodeURIComponent(id1)}`
    );
    expect(buildEmailConfirmRedirectUrl('', 'https://envisioner-nine.vercel.app/')).toBe(
      'https://envisioner-nine.vercel.app'
    );
  });

  it('distinguishes cross-device signup confirmations from Google OAuth, password recovery, and expired links', () => {
    const mobileSignup = captureAuthRedirectContext(
      '?confirm_session=sess-abc-123',
      '#access_token=jwt123&type=signup'
    );
    expect(mobileSignup.confirmSession).toBe('sess-abc-123');
    expect(mobileSignup.callbackType).toBe('signup');
    expect(mobileSignup.isSignupConfirmation).toBe(true);
    expect(mobileSignup.errorDescription).toBe('');

    const fallbackSignup = captureAuthRedirectContext('', '#access_token=jwt123&type=signup');
    expect(fallbackSignup.isSignupConfirmation).toBe(true);

    const googleOauth = captureAuthRedirectContext('', '#access_token=jwt123&token_type=bearer');
    expect(googleOauth.isSignupConfirmation).toBe(false);

    const recovery = captureAuthRedirectContext('', '#access_token=jwt123&type=recovery');
    expect(recovery.callbackType).toBe('recovery');
    expect(recovery.isSignupConfirmation).toBe(false);

    const expired = captureAuthRedirectContext(
      '',
      '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    expect(expired.errorDescription).toContain('invalid or has expired');
    expect(expired.isSignupConfirmation).toBe(false);
  });

  it('distinguishes same-browser confirmation tabs from separate devices without storing secrets', () => {
    const laptopStorage = makeMemoryStorage();
    const mobileStorage = makeMemoryStorage();

    registerPendingBrowserVerification('tok-123', laptopStorage);
    expect(hasMatchingBrowserVerification('tok-123', laptopStorage)).toBe(true);
    expect(hasMatchingBrowserVerification('tok-123', mobileStorage)).toBe(false);
    expect(hasMatchingBrowserVerification('other-tok', laptopStorage)).toBe(false);

    clearPendingBrowserVerification('tok-123', laptopStorage);
    expect(hasMatchingBrowserVerification('tok-123', laptopStorage)).toBe(false);
  });
});

describe('cloudProjects.js', () => {
  it('builds summarized project records and hydrates them back cleanly', () => {
    const design = makeSampleDesign();
    const record = buildProjectRecord({
      design,
      projectMeta: { projectId: 'proj-fixed-1' },
      projectName: 'Corner Office Loft',
      activeFloorId: 'floor-0',
    });

    expect(record.projectKey).toBe('proj-fixed-1');
    expect(record.floorCount).toBe(1);
    expect(record.wallCount).toBe(4);
    expect(record.roomCount).toBe(1);
    expect(record.totalAreaSqm).toBeCloseTo(20.0, 2);

    const hydrated = hydrateProjectRecord(record);
    expect(hydrated.projectName).toBe('Corner Office Loft');
    expect(hydrated.activeFloorId).toBe('floor-0');
    expect(hydrated.projectMeta.projectId).toBe('proj-fixed-1');
    expect(hydrated.design.floors[0].walls.length).toBe(4);
  });

  it('persists, renames, updates without duplicates, and deletes projects in Local Library', () => {
    const storage = makeMemoryStorage();
    const design = makeSampleDesign();
    const key1 = ensureProjectKey({});
    const key2 = ensureProjectKey({});

    upsertLocalProject({ design, projectMeta: { projectId: key1 }, projectName: 'Draft One', activeFloorId: 'floor-0' }, storage);
    upsertLocalProject({ design, projectMeta: { projectId: key2 }, projectName: 'Draft Two', activeFloorId: 'floor-0' }, storage);
    // Upsert Draft One again — should update in place, keeping count = 2
    upsertLocalProject({ design, projectMeta: { projectId: key1 }, projectName: 'Draft One Updated', activeFloorId: 'floor-0' }, storage);

    const list = readLocalProjects(storage);
    expect(list.length).toBe(2);
    expect(list.find((p) => p.projectKey === key1)?.projectName).toBe('Draft One Updated');

    const renamed = renameLocalProject(key2, 'Garden Annex', storage);
    expect(renamed.find((p) => p.projectKey === key2)?.projectName).toBe('Garden Annex');

    const afterDel = deleteLocalProject(key1, storage);
    expect(afterDel.length).toBe(1);
    expect(storage.getItem(LOCAL_PROJECTS_STORAGE_KEY)).toBeTruthy();
  });

  it('performs Supabase query/upsert/delete calls with clean row mapping', async () => {
    const calls = [];
    const mockRow = {
      id: 'row-uuid-1',
      project_key: 'p-123',
      project_name: 'Hillside Villa',
      active_floor_id: 'floor-0',
      floor_count: 1,
      wall_count: 4,
      room_count: 1,
      total_area_sqm: 20,
      updated_at: '2026-12-07T10:00:00Z',
      project_data: buildProjectRecord({ design: makeSampleDesign(), projectMeta: { projectId: 'p-123' }, projectName: 'Hillside Villa' }).projectData,
    };

    const mockSupabase = {
      from(table) {
        calls.push({ op: 'from', table });
        return {
          select() {
            return {
              eq() {
                return {
                  order: async () => ({ data: [mockRow], error: null }),
                };
              },
            };
          },
          upsert(payload) {
            calls.push({ op: 'upsert', payload });
            return {
              select() {
                return {
                  single: async () => ({ data: mockRow, error: null }),
                };
              },
            };
          },
          delete() {
            calls.push({ op: 'delete' });
            return {
              eq() {
                return {
                  eq: async () => ({ error: null }),
                };
              },
            };
          },
        };
      },
    };

    const fetched = await fetchCloudProjects(mockSupabase, 'user-abc');
    expect(fetched.error).toBeNull();
    expect(fetched.projects.length).toBe(1);
    expect(fetched.projects[0].source).toBe('cloud');
    expect(fetched.projects[0].projectKey).toBe('p-123');

    const up = await upsertCloudProject(mockSupabase, 'user-abc', {
      design: makeSampleDesign(),
      projectMeta: { projectId: 'p-123' },
      projectName: 'Hillside Villa',
      activeFloorId: 'floor-0',
    });
    expect(up.error).toBeNull();
    expect(up.project.projectName).toBe('Hillside Villa');

    const del = await deleteCloudProject(mockSupabase, 'user-abc', 'p-123');
    expect(del.error).toBeNull();
    expect(calls.some((c) => c.op === 'upsert')).toBe(true);
    expect(calls.some((c) => c.op === 'delete')).toBe(true);
  });
});
