import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Cloud, LogIn, Mail, UserPlus, X } from 'lucide-react';
import {
  isSupabaseConfigured,
  sendPasswordResetEmail,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  updateUserPassword,
} from '../utils/supabaseClient';

function GoogleLogoSvg() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

/**
 * AuthModal — Google OAuth & Email/Password sign-in for cloud project persistence.
 */
export default function AuthModal({ onClose, onSuccess, initialMode = 'signin' }) {
  const configured = isSupabaseConfigured();
  const [tab, setTab] = useState(initialMode); // 'signin' | 'signup' | 'reset' | 'update_password'
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    setTab(initialMode || 'signin');
    setErrorMsg('');
    setInfoMsg('');
  }, [initialMode]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleGoogle() {
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    const { error } = await signInWithGoogle();
    if (error) {
      setBusy(false);
      setErrorMsg(error.message || 'Could not start Google Sign-In.');
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    if (tab === 'update_password') {
      if (password.length < 6) {
        setErrorMsg('New password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match.');
        return;
      }
      setBusy(true);
      try {
        const { data, error } = await updateUserPassword(password);
        if (error) {
          setErrorMsg(error.message || 'Could not update password.');
        } else {
          onSuccess?.(data?.user);
          onClose?.();
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (tab === 'reset') {
      if (!email.trim()) {
        setErrorMsg('Enter your registered email address to receive a password reset link.');
        return;
      }
      setBusy(true);
      try {
        const { error } = await sendPasswordResetEmail(email);
        if (error) {
          setErrorMsg(error.message || 'Could not send reset email.');
        } else {
          setInfoMsg('Reset link sent! Check your email inbox to set a new password.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!email.trim() || password.length < 6) {
      setErrorMsg('Enter a valid email address and a password of at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (tab === 'signin') {
        const { data, error } = await signInWithEmail(email, password);
        if (error) {
          setErrorMsg(error.message || 'Sign in failed.');
        } else if (data?.user) {
          onSuccess?.(data.user);
          onClose?.();
        }
      } else {
        const { data, error } = await signUpWithEmail(email, password, fullName);
        if (error) {
          setErrorMsg(error.message || 'Account creation failed.');
        } else if (data?.session) {
          onSuccess?.(data.user);
          onClose?.();
        } else {
          setInfoMsg('Account created! Check your email inbox to confirm your address, then sign in.');
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hdr-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="hdr-modal auth-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <Cloud size={18} style={{ color: 'var(--accent-primary)' }} />
          <div style={{ flex: 1 }}>
            <h3 id="auth-modal-title">
              {tab === 'update_password' ? 'Create New Password' : 'Sign In to Envisioner Cloud'}
            </h3>
            <div className="schedule-subtitle">
              {tab === 'update_password'
                ? 'Choose a new password for your Envisioner Cloud account'
                : 'Save & resume your projects automatically across sessions'}
            </div>
          </div>
          <button type="button" className="hdr-modal-close" onClick={onClose} aria-label="Close sign in">
            <X size={15} />
          </button>
        </div>

        {!configured && (
          <div className="status-badge status-warning" style={{ marginBottom: '12px' }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>
              Supabase keys are not configured in <code>.env.local</code> yet. See <code>docs/SUPABASE_SETUP.md</code> to connect Google Sign-In &amp; Cloud Sync. Local browser auto-save remains active.
            </span>
          </div>
        )}

        {tab !== 'update_password' && (
          <>
            <button
              type="button"
              className="auth-google-btn"
              onClick={handleGoogle}
              disabled={!configured || busy}
            >
              <GoogleLogoSvg />
              <span>Continue with Google</span>
            </button>

            <div className="auth-divider" aria-hidden="true">
              <span>or with email</span>
            </div>

            <div className="auth-tab-row" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signin'}
                className={`seg-pill-btn ${tab === 'signin' ? 'active' : ''}`}
                onClick={() => { setTab('signin'); setErrorMsg(''); setInfoMsg(''); }}
              >
                <LogIn size={12} aria-hidden="true" />
                <span>Sign In</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signup'}
                className={`seg-pill-btn ${tab === 'signup' ? 'active' : ''}`}
                onClick={() => { setTab('signup'); setErrorMsg(''); setInfoMsg(''); }}
              >
                <UserPlus size={12} aria-hidden="true" />
                <span>Create Account</span>
              </button>
            </div>
          </>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {tab === 'signup' && (
            <div className="form-group">
              <label className="form-label" htmlFor="auth-fullname">Full Name</label>
              <input
                id="auth-fullname"
                type="text"
                className="auth-input"
                placeholder="Alex Morgan"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={!configured || busy}
                autoComplete="name"
              />
            </div>
          )}

          {tab !== 'update_password' && (
            <div className="form-group">
              <label className="form-label" htmlFor="auth-email">Email Address</label>
              <input
                id="auth-email"
                type="email"
                required
                className="auth-input"
                placeholder="architect@studio.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={!configured || busy}
                autoComplete="email"
              />
            </div>
          )}

          {tab !== 'reset' && (
            <div className="form-group">
              <div className="form-label-row">
                <label className="form-label" htmlFor="auth-password">
                  {tab === 'update_password' ? 'New Password' : 'Password'}
                </label>
                {tab === 'signin' && (
                  <button
                    type="button"
                    className="auth-forgot-link"
                    onClick={() => { setTab('reset'); setErrorMsg(''); setInfoMsg(''); }}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                className="auth-input"
                placeholder="Minimum 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={!configured || busy}
                autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
              />
            </div>
          )}

          {tab === 'update_password' && (
            <div className="form-group">
              <label className="form-label" htmlFor="auth-confirm-password">Confirm New Password</label>
              <input
                id="auth-confirm-password"
                type="password"
                required
                minLength={6}
                className="auth-input"
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={!configured || busy}
                autoComplete="new-password"
              />
            </div>
          )}

          {errorMsg && (
            <div className="auth-alert auth-alert--error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="auth-alert auth-alert--success" role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-accent auth-submit-btn"
            disabled={!configured || busy}
          >
            <Mail size={14} aria-hidden="true" />
            <span>
              {busy
                ? 'Please wait...'
                : tab === 'signin'
                ? 'Sign In'
                : tab === 'signup'
                ? 'Create Account'
                : tab === 'update_password'
                ? 'Save New Password'
                : 'Send Reset Link'}
            </span>
          </button>

          {tab === 'reset' && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              style={{ alignSelf: 'center', marginTop: '4px' }}
              onClick={() => { setTab('signin'); setErrorMsg(''); setInfoMsg(''); }}
            >
              Back to Sign In
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
