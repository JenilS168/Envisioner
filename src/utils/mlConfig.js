/**
 * mlConfig.js — Central configuration for the local or hosted ML backend.
 *
 * Reads `VITE_ML_API_URL` at build/runtime when configured so online
 * deployments can connect to a hosted inference container, while preserving
 * `http://127.0.0.1:7437` as the default for local development.
 */

export function normalizeMlBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/\/(health|convert)\/?$/i, '')
    .replace(/\/+$/, '');
}

export function resolveMlBaseUrl(customEnv = null) {
  const env = customEnv || (typeof import.meta !== 'undefined' && import.meta.env) || {};
  const configured = normalizeMlBaseUrl(env.VITE_ML_API_URL);
  return configured || 'http://127.0.0.1:7437';
}

export const ML_SERVICE_BASE = resolveMlBaseUrl();

export const ML_IS_REMOTE = !(
  ML_SERVICE_BASE.includes('127.0.0.1') || ML_SERVICE_BASE.includes('localhost')
);

/** Endpoints */
export const ML_ENDPOINTS = {
  health:  `${ML_SERVICE_BASE}/health`,
  convert: `${ML_SERVICE_BASE}/convert`,
};

/** Provider identifiers — used in diagData.provider and UI labels. */
export const PROVIDERS = {
  BASIC:    'Basic / Experimental',
  LOCAL_ML: 'Local ML (hg_furukawa_original)',
};
