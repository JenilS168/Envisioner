import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Cloud,
  Copy,
  Edit3,
  FolderOpen,
  HardDrive,
  Link2,
  LogIn,
  LogOut,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime } from '../utils/autosave';

/**
 * ProjectsModal — Unified Cloud + Local workspace library so users can resume,
 * organize, duplicate, rename, or delete saved multi-floor projects across logins.
 */
export default function ProjectsModal({
  projects = [],
  activeProjectKey = null,
  userProfile = null,
  loading = false,
  hasCurrentWork = false,
  onOpenProject,
  onNewProject,
  onSaveCurrentCopy,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onToggleShareProject,
  onOpenAuth,
  onSignOut,
  onClose,
}) {
  const [query, setQuery] = useState('');
  const [renamingKey, setRenamingKey] = useState(null);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => (p.projectName || '').toLowerCase().includes(q));
  }, [projects, query]);

  const submitRename = (proj) => {
    const trimmed = renameText.trim();
    setRenamingKey(null);
    if (trimmed && trimmed !== proj.projectName) {
      onRenameProject?.(proj, trimmed);
    }
  };

  return (
    <div className="hdr-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="hdr-modal projects-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="projects-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <FolderOpen size={18} style={{ color: 'var(--accent-primary)' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="projects-modal-title">Saved Projects</h3>
            <div className="schedule-subtitle">
              {userProfile
                ? `Cloud synced to ${userProfile.email || userProfile.name}`
                : 'Saved locally in this browser — sign in to sync across devices'}
            </div>
          </div>

          {onNewProject && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                onNewProject();
                onClose?.();
              }}
              title="Start a blank ground floor project"
            >
              <Plus size={13} aria-hidden="true" />
              <span>New Blank</span>
            </button>
          )}

          {hasCurrentWork && onSaveCurrentCopy && (
            <button
              type="button"
              className="btn btn-accent-soft btn-sm"
              onClick={onSaveCurrentCopy}
              title="Save current studio work to library right now"
            >
              <Cloud size={13} aria-hidden="true" />
              <span>Save Now</span>
            </button>
          )}

          <button type="button" className="hdr-modal-close" onClick={onClose} aria-label="Close projects">
            <X size={15} />
          </button>
        </div>

        {/* Account Strip */}
        <div className="projects-account-strip">
          {userProfile ? (
            <>
              <div className="projects-user-meta">
                {userProfile.avatarUrl ? (
                  <img src={userProfile.avatarUrl} alt="" className="account-avatar-img" />
                ) : (
                  <span className="account-avatar-initials">{userProfile.initials}</span>
                )}
                <div>
                  <strong>{userProfile.name}</strong>
                  <span>{userProfile.email}</span>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-xs" onClick={onSignOut}>
                <LogOut size={12} aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </>
          ) : (
            <>
              <div className="projects-guest-note">
                <HardDrive size={14} aria-hidden="true" />
                <span>Guest Workspace — projects persist on this browser only</span>
              </div>
              {onOpenAuth && (
                <button
                  type="button"
                  className="btn btn-accent btn-xs"
                  onClick={() => {
                    onClose?.();
                    onOpenAuth();
                  }}
                >
                  <LogIn size={12} aria-hidden="true" />
                  <span>Google / Email Sign In</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Filter Input */}
        {projects.length > 3 && (
          <div className="projects-search-wrap">
            <Search size={13} className="projects-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="projects-search-input"
              placeholder="Filter saved projects..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter saved projects"
            />
          </div>
        )}

        {/* Projects List */}
        <div className="projects-list">
          {loading ? (
            <div className="schedule-empty">Syncing your saved projects...</div>
          ) : filtered.length === 0 ? (
            <div className="schedule-empty">
              {projects.length === 0
                ? 'No saved projects yet. Draw walls in Studio and your progress is saved automatically.'
                : 'No projects matched your search.'}
            </div>
          ) : (
            filtered.map((proj) => {
              const isCurrent = proj.projectKey === activeProjectKey;
              const isRenaming = renamingKey === proj.projectKey;
              const isDeleting = confirmDeleteKey === proj.projectKey;
              return (
                <div
                  key={`${proj.source || 'local'}-${proj.projectKey}`}
                  className={`project-row ${isCurrent ? 'is-current' : ''}`}
                >
                  <div className="project-row-main">
                    <div className="project-row-top">
                      {isRenaming ? (
                        <form
                          className="project-rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            submitRename(proj);
                          }}
                        >
                          <input
                            type="text"
                            className="auth-input project-rename-input"
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setRenamingKey(null);
                            }}
                            autoFocus
                          />
                          <button type="submit" className="btn btn-accent-soft btn-xs" title="Save name">
                            <Check size={12} />
                          </button>
                        </form>
                      ) : (
                        <>
                          <strong className="project-row-title">{proj.projectName}</strong>
                          <span className={`project-source-badge ${proj.source === 'cloud' ? 'is-cloud' : 'is-local'}`}>
                            {proj.source === 'cloud' ? 'CLOUD' : 'LOCAL'}
                          </span>
                          {proj.isPublic && proj.shareSlug && (
                            <span className="project-share-pill">SHARED</span>
                          )}
                          {isCurrent && <span className="project-active-pill">ACTIVE</span>}
                        </>
                      )}
                    </div>

                    <div className="project-row-meta">
                      <span>{proj.floorCount} {proj.floorCount === 1 ? 'level' : 'levels'}</span>
                      <span>·</span>
                      <span>{proj.wallCount} walls</span>
                      <span>·</span>
                      <span>{Number(proj.totalAreaSqm || 0).toFixed(1)} m²</span>
                      <span>·</span>
                      <span>Updated {formatRelativeTime(proj.updatedAt)}</span>
                    </div>
                  </div>

                  <div className="project-row-actions">
                    {isDeleting ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-danger-solid btn-xs"
                          onClick={() => {
                            setConfirmDeleteKey(null);
                            onDeleteProject?.(proj);
                          }}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => setConfirmDeleteKey(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-icon btn-xs"
                          onClick={() => {
                            setRenamingKey(proj.projectKey);
                            setRenameText(proj.projectName || 'Untitled Project');
                          }}
                          title="Rename project"
                          aria-label={`Rename ${proj.projectName}`}
                        >
                          <Edit3 size={13} />
                        </button>
                        {proj.source === 'cloud' && onToggleShareProject && (
                          <button
                            type="button"
                            className={`btn btn-icon btn-xs ${proj.isPublic ? 'btn-accent-soft' : ''}`}
                            onClick={() => onToggleShareProject(proj)}
                            title={proj.isPublic ? 'Copy link or manage public share access' : 'Create public read-only client link'}
                            aria-label={`Share ${proj.projectName}`}
                          >
                            {proj.isPublic ? <Link2 size={13} /> : <Share2 size={13} />}
                          </button>
                        )}
                        {onDuplicateProject && (
                          <button
                            type="button"
                            className="btn btn-icon btn-xs"
                            onClick={() => onDuplicateProject(proj)}
                            title="Duplicate project"
                            aria-label={`Duplicate ${proj.projectName}`}
                          >
                            <Copy size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-icon btn-xs hdr-clear-btn"
                          onClick={() => setConfirmDeleteKey(proj.projectKey)}
                          title="Delete project"
                          aria-label={`Delete ${proj.projectName}`}
                        >
                          <Trash2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-accent-soft btn-xs"
                          onClick={() => {
                            onOpenProject?.(proj);
                            onClose?.();
                          }}
                        >
                          <span>{isCurrent ? 'Resume' : 'Open'}</span>
                          <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
