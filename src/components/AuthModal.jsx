import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Cloud, LogIn, Mail, RefreshCw, ShieldCheck, UserPlus, X } from 'lucide-react';
import {
  clearPendingBrowserVerification,
  createVerificationSessionId,
  getExistingSessionUser,
  isSupabaseConfigured,
  registerPendingBrowserVerification,
  resendSignupConfirmation,
  sendPasswordResetEmail,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeEmailConfirmed,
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
 * AuthModal — Google OAuth, Email/Password sign-in, and cross-device email confirmation.
 */
export default function AuthModal({
  onClose,
  onSuccess,
  onSignedOutLocal,
  confirmedEmail = '',
  isSameBrowserConfirm = false,
  initialMode = 'signin',
}) {
  const configured = isSupabaseConfigured();
  // 'signin' | 'signup' | 'reset' | 'update_password' | 'verify_pending' | 'email_confirmed'
  const [tab, setTab] = useState(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // In-memory credentials held solely while awaiting cross-device email verification
  const [pendingVerify, setPendingVerify] = useState(null);
  const [verifyHint, setVerifyHint] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const pendingVerifyRef = useRef(null);
  const attemptInFlightRef = useRef(false);
  const verifiedDoneRef = useRef(false);

  const clearPendingVerification = useCallback(() => {
    if (pendingVerifyRef.current?.verifyId) {
      clearPendingBrowserVerification(pendingVerifyRef.current.verifyId);
    }
    pendingVerifyRef.current = null;
    verifiedDoneRef.current = false;
    setPendingVerify(null);
    setVerifyHint('');
  }, []);

  const handleClose = useCallback(() => {
    clearPendingVerification();
    setPassword('');
    setConfirmPassword('');
    onClose?.();
  }, [clearPendingVerification, onClose]);

  useEffect(() => {
    setTab(initialMode || 'signin');
    setErrorMsg('');
    setInfoMsg('');
    if (initialMode !== 'verify_pending') {
      clearPendingVerification();
    }
  }, [initialMode, clearPendingVerification]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleClose]);

  // Clear in-memory pending credentials cleanly on unmount
  useEffect(() => () => {
    if (pendingVerifyRef.current?.verifyId) {
      clearPendingBrowserVerification(pendingVerifyRef.current.verifyId);
    }
    pendingVerifyRef.current = null;
  }, []);

  // Resend button cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const attemptVerifiedSignIn = useCallback(async (source = 'poll') => {
    const pending = pendingVerifyRef.current;
    if (!pending || attemptInFlightRef.current || verifiedDoneRef.current) {
      return { status: 'skip' };
    }
    attemptInFlightRef.current = true;
    if (source === 'manual') {
      setBusy(true);
      setErrorMsg('');
    }
    try {
      // Fast path when another tab in this same browser already received the session
      const existingUser = await getExistingSessionUser();
      if (existingUser) {
        verifiedDoneRef.current = true;
        clearPendingVerification();
        setPassword('');
        onSuccess?.(existingUser);
        onClose?.();
        return { status: 'signed_in' };
      }

      const { data, error } = await signInWithEmail(pending.email, pending.password);
      if (data?.user && data?.session) {
        verifiedDoneRef.current = true;
        clearPendingVerification();
        setPassword('');
        onSuccess?.(data.user);
        onClose?.();
        return { status: 'signed_in' };
      }
      const msg = String(error?.message || '');
      if (/invalid login credentials/i.test(msg)) {
        clearPendingVerification();
        setTab('signin');
        setErrorMsg('An account with this email already exists. Please sign in with your password.');
        return { status: 'invalid_credentials' };
      }
      if (error?.status === 429 || /rate limit|too many/i.test(msg)) {
        setVerifyHint('Waiting paused briefly due to rate limits — click "I\'ve Confirmed" after opening your email link.');
        return { status: 'rate_limited' };
      }
      if (source === 'manual') {
        setVerifyHint('Not confirmed yet — tap the link in your email inbox, then try again.');
      }
      return { status: 'waiting' };
    } finally {
      attemptInFlightRef.current = false;
      if (source === 'manual') setBusy(false);
    }
  }, [clearPendingVerification, onClose, onSuccess]);

  // Cross-device confirmation: Realtime broadcast + tab focus + gentle fallback poll
  useEffect(() => {
    if (tab !== 'verify_pending' || !pendingVerify?.verifyId) return undefined;

    let active = true;
    let pollCount = 0;
    let paused = false;

    const triggerCheck = async (source) => {
      if (!active || paused) return;
      const res = await attemptVerifiedSignIn(source);
      if (res.status === 'rate_limited' || res.status === 'signed_in' || res.status === 'invalid_credentials') {
        paused = true;
      }
    };

    const unsubscribeRealtime = subscribeEmailConfirmed(pendingVerify.verifyId, () => {
      triggerCheck('realtime');
    });

    const onFocus = () => { triggerCheck('focus'); };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') triggerCheck('focus');
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisChange);

    const timer = setInterval(() => {
      pollCount += 1;
      if (pollCount > 36) {
        clearInterval(timer);
        if (active) {
          setVerifyHint('Auto-check timed out — once you confirm on your phone, click "I\'ve Confirmed — Sign In Now".');
        }
        return;
      }
      triggerCheck('poll');
    }, 5000);

    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisChange);
      unsubscribeRealtime();
    };
  }, [tab, pendingVerify, attemptVerifiedSignIn]);

  function beginPendingVerification(trimmedEmail, rawPassword, verifyId) {
    registerPendingBrowserVerification(verifyId);
    const nextPending = { email: trimmedEmail, password: rawPassword, verifyId };
    pendingVerifyRef.current = nextPending;
    verifiedDoneRef.current = false;
    setPendingVerify(nextPending);
    setVerifyHint('');
    setResendCooldown(30);
    setTab('verify_pending');
  }

  async function handleResendEmail() {
    if (!pendingVerify || resendCooldown > 0 || busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const { error } = await resendSignupConfirmation(pendingVerify.email, pendingVerify.verifyId);
      if (error) {
        setErrorMsg(error.message || 'Could not resend confirmation email.');
      } else {
        setResendCooldown(30);
        setVerifyHint('Fresh confirmation email sent! Open the link on any device.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleMobileSignOutLocal() {
    setBusy(true);
    try {
      await signOutUser({ scope: 'local' });
      onSignedOutLocal?.();
      handleClose();
    } finally {
      setBusy(false);
    }
  }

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
        const cleanEmail = email.trim();
        const verifyId = createVerificationSessionId();
        const { data, error } = await signUpWithEmail(cleanEmail, password, fullName, verifyId);
        if (error) {
          setErrorMsg(error.message || 'Account creation failed.');
        } else if (data?.session) {
          setPassword('');
          onSuccess?.(data.user);
          onClose?.();
        } else if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          // Existing account: check whether unconfirmed or already confirmed
          const check = await signInWithEmail(cleanEmail, password);
          if (check.data?.user && check.data?.session) {
            setPassword('');
            onSuccess?.(check.data.user);
            onClose?.();
          } else if (/not confirmed|confirm/i.test(String(check.error?.message || ''))) {
            // Supabase omits automatic email delivery for existing unconfirmed rows on signUp;
            // explicitly resend with the active confirm_session link and surface any SMTP error.
            const { error: resendErr } = await resendSignupConfirmation(cleanEmail, verifyId);
            if (resendErr) {
              setErrorMsg(resendErr.message || 'Could not send confirmation email.');
            } else {
              beginPendingVerification(cleanEmail, password, verifyId);
            }
          } else {
            setTab('signin');
            setErrorMsg('An account with this email already exists. Please sign in or reset your password.');
          }
        } else {
          beginPendingVerification(cleanEmail, password, verifyId);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const isStandaloneFlow =
    tab === 'update_password' || tab === 'verify_pending' || tab === 'email_confirmed';

  const headerTitle =
    tab === 'update_password'
      ? 'Create New Password'
      : tab === 'verify_pending'
      ? 'Confirm Your Email'
      : tab === 'email_confirmed'
      ? 'Email Address Confirmed'
      : 'Sign In to Envisioner Cloud';

  const headerSubtitle =
    tab === 'update_password'
      ? 'Choose a new password for your Envisioner Cloud account'
      : tab === 'verify_pending'
      ? 'Open the link on your phone or laptop — we will sign you in here automatically'
      : tab === 'email_confirmed'
      ? 'Your Envisioner Cloud email address has been verified'
      : 'Save & resume your projects automatically across sessions';

  return (
    <div className="hdr-modal-backdrop" onClick={handleClose} role="presentation">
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
            <h3 id="auth-modal-title">{headerTitle}</h3>
            <div className="schedule-subtitle">{headerSubtitle}</div>
          </div>
          <button type="button" className="hdr-modal-close" onClick={handleClose} aria-label="Close sign in">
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

        {tab === 'verify_pending' && pendingVerify && (
          <div className="auth-verify-card">
            <div className="auth-alert auth-alert--success" role="status">
              <Mail size={15} style={{ flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
              <span>
                Confirmation link sent to <strong>{pendingVerify.email}</strong>. Open it on any device (including your mobile phone) — keep this window open and it will log you in automatically.
              </span>
            </div>

            <div className="auth-verify-status">
              <span className="auth-verify-dot" aria-hidden="true" />
              <span>{verifyHint || 'Waiting for email confirmation...'}</span>
            </div>

            {errorMsg && (
              <div className="auth-alert auth-alert--error" role="alert">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              className="btn btn-accent auth-submit-btn"
              onClick={() => attemptVerifiedSignIn('manual')}
              disabled={busy}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{busy ? 'Checking...' : "I've Confirmed — Sign In Now"}</span>
            </button>

            <div className="auth-verify-actions">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={handleResendEmail}
                disabled={busy || resendCooldown > 0}
              >
                <RefreshCw size={12} aria-hidden="true" />
                <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Email'}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  clearPendingVerification();
                  setErrorMsg('');
                  setTab('signup');
                }}
              >
                Use another email
              </button>
            </div>
          </div>
        )}

        {tab === 'email_confirmed' && (
          <div className="auth-verify-card">
            <div className="auth-alert auth-alert--success" role="status">
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
              <span>
                {confirmedEmail
                  ? <><strong>{confirmedEmail}</strong> is now verified!</>
                  : 'Your email address is now verified!'}
                {isSameBrowserConfirm
                  ? ' Your original Envisioner tab is now signed in — you can close this tab now.'
                  : ' If you started signing up on your laptop or another tab, that window is signing in automatically — you can safely close this page now.'}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-accent auth-submit-btn"
              onClick={handleClose}
              disabled={busy}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{isSameBrowserConfirm ? 'Continue in This Tab' : 'Continue to Envisioner on This Device'}</span>
            </button>

            {isSameBrowserConfirm ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => {
                  window.close();
                  handleClose();
                }}
              >
                <span>Close This Tab</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={handleMobileSignOutLocal}
                disabled={busy}
              >
                <span>Done — Sign Out This Device Only</span>
              </button>
            )}
          </div>
        )}

        {!isStandaloneFlow && (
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

        {tab !== 'verify_pending' && tab !== 'email_confirmed' && (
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
        )}
      </div>
    </div>
  );
}
