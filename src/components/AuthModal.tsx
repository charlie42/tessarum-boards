import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';

export type AuthMode = 'signin' | 'signup' | 'forgot';

const TITLES: Record<AuthMode, string> = {
  signin: 'Sign in',
  signup: 'Create account',
  forgot: 'Reset password'
};

interface AuthModalProps {
  initialMode?: AuthMode;
  onClose: () => void;
}

export function AuthModal({ initialMode = 'signin', onClose }: AuthModalProps) {
  const { googleEnabled, passwordResetEnabled, refreshState, showToast } = useApp();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [resetSent, setResetSent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function switchMode(next: AuthMode) {
    setError(null);
    setResetSent(false);
    setMode(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await api.requestPasswordReset(email.trim(), `${window.location.origin}/boards/reset-password`);
        setResetSent(true);
        return;
      }
      if (mode === 'signup') {
        await api.signUpEmail(email.trim(), password, name.trim() || email.split('@')[0]);
      } else {
        await api.signInEmail(email.trim(), password);
      }
      await refreshState();
      showToast(mode === 'signup' ? 'Account created. Your saves are synced.' : 'Signed in. Your saves are synced.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal__head">
          <h2 id="auth-modal-title" className="modal__title">
            {TITLES[mode]}
          </h2>
          <button className="header__icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {mode === 'forgot' ? (
          <div className="modal__stack">
            {resetSent ? (
              <p className="muted" role="status" style={{ margin: 0, fontSize: 14 }}>
                If an account exists for that email, we sent a reset link. Check your inbox.
              </p>
            ) : (
              <>
                <p className="muted" style={{ margin: '0 0 4px', fontSize: 14 }}>
                  Enter the email you signed up with and we will send you a link to choose a new password.
                </p>
                <form className="modal__stack" onSubmit={submit}>
                  <label className="sr-only" htmlFor="auth-reset-email">
                    Email
                  </label>
                  <input
                    id="auth-reset-email"
                    className="field"
                    type="email"
                    placeholder="Email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                    autoFocus
                  />
                  {error && (
                    <p className="modal__error" role="alert">
                      {error}
                    </p>
                  )}
                  <button className="btn" type="submit" disabled={busy}>
                    {busy ? 'Please wait...' : 'Send reset link'}
                  </button>
                </form>
              </>
            )}
            <p className="auth-modal__foot">
              <button className="text-link" type="button" onClick={() => switchMode('signin')}>
                Back to sign in
              </button>
            </p>
          </div>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
              Keep your saved paintings and boards across devices, and claim a public profile. Everything you saved as a
              guest is kept automatically.
            </p>

            <div className="modal__stack">
              {googleEnabled && (
                <>
                  <button
                    className="btn btn--ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => void api.signInGoogle()}
                  >
                    Continue with Google
                  </button>
                  <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--fg-faint)' }}>or</div>
                </>
              )}

              <form className="modal__stack" onSubmit={submit}>
                {mode === 'signup' && (
                  <>
                    <label className="sr-only" htmlFor="auth-name">
                      Name
                    </label>
                    <input
                      id="auth-name"
                      className="field"
                      type="text"
                      placeholder="Name"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      autoComplete="name"
                      required
                    />
                  </>
                )}
                <label className="sr-only" htmlFor="auth-email">
                  Email
                </label>
                <input
                  id="auth-email"
                  className="field"
                  type="email"
                  placeholder="Email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />
                <label className="sr-only" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  className="field"
                  type="password"
                  placeholder="Password (8+ characters)"
                  minLength={8}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                />
                {error && <p className="modal__error">{error}</p>}
                <button className="btn" type="submit" disabled={busy}>
                  {busy ? 'Please wait...' : mode === 'signin' ? 'Sign in' : 'Create account'}
                </button>
              </form>

              <div className="auth-modal__foot">
                {mode === 'signin' ? (
                  <>
                    <span>
                      New here?{' '}
                      <button className="text-link" type="button" onClick={() => switchMode('signup')}>
                        Create an account
                      </button>
                    </span>
                    {passwordResetEnabled && (
                      <button className="text-link" type="button" onClick={() => switchMode('forgot')}>
                        Forgot password?
                      </button>
                    )}
                  </>
                ) : (
                  <span>
                    Already have an account?{' '}
                    <button className="text-link" type="button" onClick={() => switchMode('signin')}>
                      Sign in
                    </button>
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
