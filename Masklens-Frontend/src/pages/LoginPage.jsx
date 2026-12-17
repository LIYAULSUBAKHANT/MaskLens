import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { MaskLensLogo, EyeIcon, EyeOffIcon, ArrowLeftIcon, ShieldIcon } from '../components/Icons';

export default function LoginPage() {
  const { signInWithPassword, isAuthenticated, sessionExpiredNotice } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login'); // 'login' | 'forgot'
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/overview', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMsg('Enter your username or bank email and password.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    const result = await signInWithPassword({
      identifier: identifier.trim(),
      password,
    });
    setSubmitting(false);

    if (!result.ok) {
      setErrorMsg(result.error || 'Authentication failed. Check your credentials.');
      return;
    }

    const rolesText = Array.isArray(result.user?.roles) && result.user.roles.length > 0
      ? result.user.roles.join(', ')
      : 'Authenticated';
    showToast(`Signed in as ${result.user.username} (${rolesText})`);
    navigate('/overview', { replace: true });
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#F1F4F8',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px',
      }}
    >
      <div
        className="bx"
        style={{
          width: '100%',
          maxWidth: 420,
          padding: '32px 32px 28px',
          boxShadow: '0 8px 28px rgba(15, 27, 51, 0.06)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 22 }}>
          <MaskLensLogo size={36} />
          <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.4px' }}>MaskLens</span>
        </div>

        {mode === 'login' && (
          <form onSubmit={handleLoginSubmit}>
            <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.4px' }}>
              Sign in to MaskLens
            </h1>
            <div style={{ fontSize: 13.5, color: '#5F6B7E', marginBottom: 22 }}>
              Sign in with your MaskLens backend account credentials
            </div>

            {sessionExpiredNotice && !errorMsg && (
              <div className="ml-banner-amber" style={{ marginBottom: 16, padding: '10px 12px' }}>
                <span>Your session expired or was revoked. Please sign in again.</span>
              </div>
            )}

            {errorMsg && (
              <div className="ml-banner-red" style={{ marginBottom: 16, padding: '10px 12px' }}>
                <span>{errorMsg}</span>
              </div>
            )}

            <div style={{ marginBottom: 14 }}>
              <label className="fl" htmlFor="login-email">
                Username or bank email
              </label>
              <input
                id="login-email"
                className="in"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="username or name@bank.com"
                disabled={submitting}
              />
            </div>

            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label className="fl" htmlFor="login-pass" style={{ marginBottom: 0 }}>
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setResetSent(false);
                    setErrorMsg('');
                    setMode('forgot');
                  }}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: '#2457D6',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-pass"
                  className="in"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  style={{ paddingRight: 42 }}
                  disabled={submitting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 0,
                    background: 'transparent',
                    color: '#5F6B7E',
                    cursor: 'pointer',
                    display: 'inline-flex',
                  }}
                >
                  {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn pri"
              style={{ width: '100%', height: 42 }}
              disabled={submitting}
            >
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>

            <div
              style={{
                marginTop: 16,
                padding: '10px 12px',
                borderRadius: 8,
                background: '#F8FAFC',
                border: '1px solid #E3E8EF',
                fontSize: 12,
                color: '#5F6B7E',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <ShieldIcon size={15} style={{ flex: 'none', color: '#0B1F4B' }} />
              <span>
                Identity, RBAC roles, and token refresh are enforced by the MaskLens backend gateway.
              </span>
            </div>
          </form>
        )}

        {mode === 'forgot' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!resetEmail.trim() || !resetEmail.includes('@')) {
                setErrorMsg('Enter a valid bank email address.');
                return;
              }
              setErrorMsg('');
              setResetSent(true);
              showToast('Password resets are handled by your Security Administrator.');
            }}
          >
            <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.4px' }}>
              Account recovery
            </h1>
            <div style={{ fontSize: 13.5, color: '#5F6B7E', marginBottom: 20, lineHeight: 1.5 }}>
              Self-service password reset is disabled for BFSI security. Contact your Security Administrator or IAM desk.
            </div>

            {errorMsg && (
              <div className="ml-banner-red" style={{ marginBottom: 14, padding: '10px 12px' }}>
                <span>{errorMsg}</span>
              </div>
            )}

            {resetSent && (
              <div className="ml-banner-green" style={{ marginBottom: 16 }}>
                <span>Recovery request noted for <b>{resetEmail}</b>. Contact IT Security Desk (ext. 4400).</span>
              </div>
            )}

            <div style={{ marginBottom: 18 }}>
              <label className="fl" htmlFor="reset-email">
                Bank email
              </label>
              <input
                id="reset-email"
                className="in"
                type="email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="name@bank.com"
              />
            </div>

            <button type="submit" className="btn pri" style={{ width: '100%', height: 42, marginBottom: 14 }}>
              Submit recovery note
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setMode('login');
              }}
              style={{
                width: '100%',
                border: 0,
                background: 'transparent',
                color: '#2457D6',
                fontWeight: 600,
                fontSize: 13.5,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <ArrowLeftIcon size={15} />
              <span>Back to sign in</span>
            </button>
          </form>
        )}
      </div>

      <div style={{ marginTop: 22, fontSize: 12.5, color: '#5F6B7E', display: 'flex', gap: 12 }}>
        <span>© 2026 MaskLens</span>
        <span>|</span>
        <button
          type="button"
          onClick={() => showToast('First National Bank Privacy Standard v2.4')}
          style={{ border: 0, background: 'transparent', color: '#5F6B7E', cursor: 'pointer', padding: 0, fontSize: 12.5 }}
        >
          Privacy
        </button>
        <span>|</span>
        <button
          type="button"
          onClick={() => showToast('Bank Internal Security Policy applies')}
          style={{ border: 0, background: 'transparent', color: '#5F6B7E', cursor: 'pointer', padding: 0, fontSize: 12.5 }}
        >
          Terms
        </button>
        <span>|</span>
        <button
          type="button"
          onClick={() => showToast('IT Security Desk: ext. 4400')}
          style={{ border: 0, background: 'transparent', color: '#5F6B7E', cursor: 'pointer', padding: 0, fontSize: 12.5 }}
        >
          Help
        </button>
      </div>
    </div>
  );
}
