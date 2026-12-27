import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';

export function AuthModal({ onClose }: { onClose: () => void }) {
  const { googleEnabled, refreshState, showToast } = useApp();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'signup') {
        await api.signUpEmail(email.trim(), password, name.trim() || email.split('@')[0]);
      } else {
        await api.signInEmail(email.trim(), password);
      }
      await refreshState();
      showToast(mode === 'signup' ? 'Account created. Your saves are synced.' : 'Signed in. Your saves are synced.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal__head">
          <h2 id="auth-modal-title" className="modal__title">
            {mode === 'signin' ? 'Sign in' : 'Create account'}
          </h2>
          <button className="header__icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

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

          <p style={{ margin: '8px 0 0', fontSize: 14, color: 'var(--fg-dim)' }}>
            {mode === 'signin' ? (
              <>
                New here?{' '}
                <button
                  className="text-link"
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('signup');
                  }}
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  className="text-link"
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('signin');
                  }}
                >
                  Sign in
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
