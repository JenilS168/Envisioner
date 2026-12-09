import React, { useEffect } from 'react';
import { AlertTriangle, Info, Trash2, X } from 'lucide-react';

/**
 * StudioDialog — In-app architectural modal replacing native browser confirm/alert.
 */
export default function StudioDialog({
  open,
  mode = 'confirm', // 'confirm' | 'alert'
  tone = 'warning', // 'warning' | 'danger' | 'info'
  title = 'Confirm Action',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        (mode === 'alert' ? onConfirm : onCancel)?.();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mode, onConfirm, onCancel]);

  if (!open) return null;

  const Icon = tone === 'danger' ? Trash2 : tone === 'info' ? Info : AlertTriangle;

  return (
    <div
      className="hdr-modal-backdrop"
      onClick={() => (mode === 'alert' ? onConfirm : onCancel)?.()}
      role="presentation"
    >
      <div
        className="hdr-modal hdr-confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <span className={`studio-dialog-icon studio-dialog-icon--${tone}`}>
            <Icon size={16} aria-hidden="true" />
          </span>
          <h3 id="studio-dialog-title">{title}</h3>
          <button
            type="button"
            className="hdr-modal-close"
            onClick={() => (mode === 'alert' ? onConfirm : onCancel)?.()}
            aria-label="Close dialog"
          >
            <X size={15} />
          </button>
        </div>

        <p className="hdr-confirm-msg">{message}</p>

        <div className="hdr-confirm-actions">
          {mode === 'confirm' && (
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger-solid' : 'btn-accent'}`}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
