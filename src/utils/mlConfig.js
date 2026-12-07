/**
 * mlConfig.js — Central configuration for the local ML backend.
 *
 * Import this wherever the backend URL is needed so it is never scattered
 * across components.
 */

/** Base URL for the local Python ML service. */
export const ML_SERVICE_BASE = 'http://127.0.0.1:7437';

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

