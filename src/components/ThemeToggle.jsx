import React from 'react';
import { Moon, Sun } from 'lucide-react';

/**
 * ThemeToggle — Clean segmented switch between Carbon Jade (Night) and Atelier Vellum (Day).
 */
export default function ThemeToggle({ theme = 'dark', onToggle, compact = false }) {
  const isLight = theme === 'light';
  const nextLabel = isLight ? 'Carbon Jade (Night)' : 'Atelier Vellum (Day)';

  return (
    <button
      type="button"
      className={`theme-toggle-btn ${compact ? 'theme-toggle-btn--compact' : ''}`}
      onClick={onToggle}
      title={`Switch to ${nextLabel} (Alt+T)`}
      aria-label={`Switch to ${nextLabel}`}
      aria-pressed={isLight}
    >
      <span className={`theme-toggle-icon ${isLight ? 'is-day' : 'is-night'}`}>
        {isLight ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />}
      </span>
      {!compact && (
        <span className="theme-toggle-label">
          {isLight ? 'Vellum Day' : 'Carbon Night'}
        </span>
      )}
    </button>
  );
}
