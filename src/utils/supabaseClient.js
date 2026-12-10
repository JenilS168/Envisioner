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
 */
export async function signUpWithEmail(email, password, fullName = '') {
  const client = getSupabaseClient();
  if (!client) {
    return { data: null, error: new Error('Supabase is not configured yet.') };
  }
  const emailRedirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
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
 * Signs out the active user session.
 */
export async function signOutUser() {
  const client = getSupabaseClient();
  if (!client) return { error: null };
  return client.auth.signOut();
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
