import React from 'react';
import { Code2, Copy, Check, X } from 'lucide-react';

/**
 * DebugDrawer — Docked bottom Scene JSON inspector drawer.
 * Triggered cleanly from the bottom StatusBar telemetry strip.
 */
export default function DebugPanel({ data, isOpen = false, onClose }) {
  const [copied, setCopied] = React.useState(false);

  if (!isOpen) return null;

  function handleCopy() {
    try {
      navigator.clipboard?.writeText(JSON.stringify(data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <section className="debug-drawer" aria-label="Scene JSON Inspector">
      <div className="debug-drawer-header">
        <div className="debug-drawer-title">
          <Code2 size={13} style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <span>Scene Data Model (Live JSON)</span>
        </div>
        <div className="debug-drawer-actions">
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={handleCopy}
            title="Copy Scene JSON"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            className="btn btn-icon btn-xs"
            onClick={onClose}
            aria-label="Close Scene JSON Inspector"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="debug-drawer-body">
        <div className="debug-content">
          <pre>{JSON.stringify(data, null, 2)}</pre>
        </div>
      </div>
    </section>
  );
}
