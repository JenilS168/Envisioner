/**
 * supabaseClient.js — Lazy, resilient Supabase Auth & Database client.
 *
 * When VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are absent, Envisioner
 * seamlessly remains functional in Local Workspace mode without throwing.
 */

import { createClient } from '@supabase/supabase-js';

let cachedClient = null;
let cachedConfigKey = null;

/**
 * Parses Supabase auth redirect details from query/hash BEFORE GoTrue clears `location.hash`.
 */
export function captureAuthRedirectContext(search = '', hash = '') {
  const searchParams = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const hashParams = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const confirmSession = String(searchParams.get('confirm_session') || '').trim();
  const callbackType = String(hashParams.get('type') || searchParams.get('type') || '').trim().toLowerCase();
  const errorDescription = String(
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    hashParams.get('error') ||
    searchParams.get('error') ||
    ''
  ).trim();
  const hasAuthPayload = Boolean(
    hashParams.get('access_token') ||
    searchParams.get('code') ||
    searchParams.get('token_hash') ||
    errorDescription
  );

  return {
    confirmSession,
    callbackType,
    hasAuthPayload,
    errorDescription,
    isSignupConfirmation: Boolean(
      confirmSession || (hasAuthPayload && (callbackType === 'signup' || callbackType === 'email'))
    ),
  };
}

let initialAuthRedirect =
  typeof window !== 'undefined'
    ? captureAuthRedirectContext(window.location.search, window.location.hash)
    : captureAuthRedirectContext('', '');

/** Returns the captured initial Supabase redirect context from page load. */
export function getInitialAuthRedirectContext() {
  return initialAuthRedirect;
}

/** Clears the captured initial redirect context after handling it once. */
export function clearInitialAuthRedirectContext() {
  initialAuthRedirect = captureAuthRedirectContext('', '');
}

/** Generates a random, unguessable verification session token for cross-device signup sync. */
export function createVerificationSessionId() {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Builds the email confirmation redirect URL embedding an optional `confirm_session` token. */
export function buildEmailConfirmRedirectUrl(verifyId = '', originOverride = null) {
  const origin =
    originOverride ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  if (!origin) return undefined;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanId = String(verifyId || '').trim();
  return cleanId ? `${cleanOrigin}/?confirm_session=${encodeURIComponent(cleanId)}` : cleanOrigin;
}

/**
 * Normalizes a Supabase Project URL, stripping accidentally pasted API path
 * suffixes such as `/rest/v1` or `/auth/v1` and trailing slashes.
 */
export function normalizeSupabaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname
      .replace(/\/(rest|auth|storage|realtime|functions)\/v1\/?$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function readEnvConfig(customEnv = null) {
  const env = customEnv || (typeof import.meta !== 'undefined' && import.meta.env) || {};
  const url = normalizeSupabaseUrl(env.VITE_SUPABASE_URL);
  const anonKey = String(env.VITE_SUPABASE_ANON_KEY || '').trim();
  return { url, anonKey };
}

/**
 * Returns true if valid non-placeholder Supabase credentials are configured.
 */
export function isSupabaseConfigured(customEnv = null) {
  const { url, anonKey } = readEnvConfig(customEnv);
  if (!url || !anonKey) return false;
  if (url.includes('your-project-id') || anonKey.includes('your-supabase-anon')) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

/**
 * Returns the shared Supabase client instance, or null if not configured.
 */
export function getSupabaseClient(customEnv = null) {
  if (!isSupabaseConfigured(customEnv)) return null;
  const { url, anonKey } = readEnvConfig(customEnv);
  const key = `${url}::${anonKey}`;
  if (cachedClient && cachedConfigKey === key) return cachedClient;

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedConfigKey = key;
  return cachedClient;
}

/**
 * Initiates Google OAuth sign-in redirecting back to the current origin.
 */
export async function signInWithGoogle() {
  const client = getSupabaseClient();
  if (!client) {
    return { error: new Error('Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local.') };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  return client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });
}

/**
 * Signs in an existing user using email + password.
 */
export async function signInWithEmail(email, password) {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  return client.auth.signInWithPassword({ email: email.trim(), password });
}

/**
 * Registers a new user account using email + password + display name.
 * Optional `verifyId` links confirmation clicks from another device back to this session.
 */
export async function signUpWithEmail(email, password, fullName = '', verifyId = '') {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  const emailRedirectTo = buildEmailConfirmRedirectUrl(verifyId);
  return client.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo,
      data: fullName.trim() ? { full_name: fullName.trim() } : {},
    },
  });
}

/**
 * Re-sends the signup email confirmation link with the active verification channel token.
 */
export async function resendSignupConfirmation(email, verifyId = '') {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  const emailRedirectTo = buildEmailConfirmRedirectUrl(verifyId);
  return client.auth.resend({
    type: 'signup',
    email: String(email || '').trim(),
    options: { emailRedirectTo },
  });
}

/**
 * Sends a zero-secret broadcast event indicating the email link was opened & confirmed.
 * Posts immediately via same-browser BroadcastChannel and across devices via Supabase Realtime.
 */
export async function broadcastEmailConfirmed(verifyId = '') {
  const cleanId = String(verifyId || '').trim();
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      const bc = new window.BroadcastChannel('envisioner-auth-confirm');
      bc.postMessage({
        type: cleanId ? 'email-confirmed' : 'email-confirmed-any',
        verifyId: cleanId,
        confirmedAt: Date.now(),
      });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }

  const client = getSupabaseClient();
  if (!cleanId || !client) return Boolean(cleanId === '');

  const channel = client.channel(`envisioner-verify:${cleanId}`);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.removeChannel(channel).catch(() => {});
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 4500);

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        try {
          const res = await channel.send({
            type: 'broadcast',
            event: 'email-confirmed',
            payload: { confirmedAt: Date.now() },
          });
          finish(res === 'ok');
        } catch {
          finish(false);
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        finish(false);
      }
    });
  });
}

/**
 * Subscribes to both same-browser (BroadcastChannel) and cross-device (Realtime)
 * email confirmation events for `verifyId`. Returns an unsubscribe cleanup callback.
 */
export function subscribeEmailConfirmed(verifyId, onConfirmed) {
  const cleanId = String(verifyId || '').trim();
  if (!cleanId || typeof onConfirmed !== 'function') return () => {};

  let bc = null;
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      bc = new window.BroadcastChannel('envisioner-auth-confirm');
      bc.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg) return;
        if (
          (msg.type === 'email-confirmed' && msg.verifyId === cleanId) ||
          msg.type === 'email-confirmed-any'
        ) {
          onConfirmed();
        }
      };
    } catch {
      bc = null;
    }
  }

  const client = getSupabaseClient();
  let channel = null;
  if (client) {
    channel = client.channel(`envisioner-verify:${cleanId}`);
    channel
      .on('broadcast', { event: 'email-confirmed' }, () => {
        onConfirmed();
      })
      .subscribe();
  }

  return () => {
    if (bc) {
      try { bc.close(); } catch { /* ignore */ }
    }
    if (client && channel) {
      client.removeChannel(channel).catch(() => {});
    }
  };
}

export const PENDING_VERIFY_STORAGE_PREFIX = 'envisioner-pending-verify:';
const PENDING_VERIFY_TTL_MS = 15 * 60 * 1000;

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Registers an active verification token ID (no secrets) in localStorage to detect same-browser tabs. */
export function registerPendingBrowserVerification(verifyId, storage = getDefaultStorage()) {
  const cleanId = String(verifyId || '').trim();
  if (!cleanId || !storage) return;
  try {
    storage.setItem(`${PENDING_VERIFY_STORAGE_PREFIX}${cleanId}`, String(Date.now()));
  } catch {
    // Ignore storage quota errors
  }
}

/** Removes a pending verification token marker from localStorage. */
export function clearPendingBrowserVerification(verifyId, storage = getDefaultStorage()) {
  const cleanId = String(verifyId || '').trim();
  if (!cleanId || !storage) return;
  try {
    storage.removeItem(`${PENDING_VERIFY_STORAGE_PREFIX}${cleanId}`);
  } catch {
    // Ignore storage failures
  }
}

/**
 * Returns true if the current browser originated this pending signup verification,
 * distinguishing another tab in the same browser from a separate device/phone.
 */
export function hasMatchingBrowserVerification(
  verifyId = '',
  storage = getDefaultStorage(),
  now = Date.now()
) {
  if (!storage) return false;
  const cleanId = String(verifyId || '').trim();
  const cutoff = now - PENDING_VERIFY_TTL_MS;
  try {
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      const toPrune = [];
      let foundAnyFresh = false;
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(PENDING_VERIFY_STORAGE_PREFIX)) continue;
        const ts = Number(storage.getItem(k));
        if (!Number.isFinite(ts) || ts < cutoff) {
          toPrune.push(k);
        } else if (!cleanId || k === `${PENDING_VERIFY_STORAGE_PREFIX}${cleanId}`) {
          foundAnyFresh = true;
        }
      }
      for (const k of toPrune) storage.removeItem(k);
      return foundAnyFresh;
    }
    if (cleanId) {
      const raw = storage.getItem(`${PENDING_VERIFY_STORAGE_PREFIX}${cleanId}`);
      const ts = Number(raw);
      return Boolean(raw && Number.isFinite(ts) && ts >= cutoff);
    }
    return false;
  } catch {
    return false;
  }
}

/** Reads the current active Supabase session user if already authenticated (e.g. via another browser tab). */
export async function getExistingSessionUser() {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data?.session?.user || null;
}

/**
 * Sends a password recovery link to the user's registered email address.
 */
export async function sendPasswordResetEmail(email) {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  return client.auth.resetPasswordForEmail(String(email || '').trim(), { redirectTo });
}

/**
 * Updates the signed-in user's password after following a recovery link.
 */
export async function updateUserPassword(newPassword) {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  return client.auth.updateUser({ password: String(newPassword || '') });
}

/**
 * Signs out the active user session (supports `{ scope: 'local' }` to clear only this browser).
 */
export async function signOutUser(options = {}) {
  const client = getSupabaseClient();
  if (!client) return { error: null };
  return options && options.scope ? client.auth.signOut(options) : client.auth.signOut();
}

/**
 * Extracts normalized display metadata for a Supabase user object.
 */
export function formatUserProfile(user) {
  if (!user) return null;
  const meta = user.user_metadata || {};
  const name =
    meta.full_name ||
    meta.name ||
    meta.user_name ||
    (user.email ? user.email.split('@')[0] : 'Architect');
  const avatarUrl = meta.avatar_url || meta.picture || null;
  const initials = String(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || 'A';

  return {
    id: user.id,
    email: user.email || '',
    name,
    avatarUrl,
    initials,
    provider: user.app_metadata?.provider || 'email',
  };
}
