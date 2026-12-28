import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const { user, passwordResetEnabled, refreshState, openAuthModal, openPasswordReset } = useApp();
  const token = params.get('token');

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const invalid = Boolean(params.get('error')) || !token || rejectedToken === token;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || busy) return;
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
      void refreshState().catch(() => {});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update your password right now.';
      if (/invalid token/i.test(message)) setRejectedToken(token);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <main className="main main--narrow">
        <section className="notice-card" role="status">
          <h1 className="modal__title">Password updated</h1>
          <p className="muted">
            {user ? 'You are signed in, and your boards are ready.' : 'Sign in with your new password to open your boards.'}
          </p>
          <div className="modal__stack">
            {user ? (
              <Link className="btn" to="/boards/saved">
                Go to My boards
              </Link>
            ) : (
              <button className="btn" type="button" onClick={openAuthModal}>
                Sign in
              </button>
            )}
            <Link className="btn btn--ghost" to="/boards">
              Back to Explore
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (invalid) {
    return (
      <main className="main main--narrow">
        <section className="notice-card">
          <h1 className="modal__title">This link has expired</h1>
          <p className="muted">
            Reset links work once and only for a short time. Your account and boards are unchanged.
            {passwordResetEnabled ? ' You can request a new link below.' : ''}
          </p>
          <div className="modal__stack">
            {passwordResetEnabled && (
              <button className="btn" type="button" onClick={openPasswordReset}>
                Request a new link
              </button>
            )}
            <button
              className={passwordResetEnabled ? 'btn btn--ghost' : 'btn'}
              type="button"
              onClick={openAuthModal}
            >
              Sign in
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="main main--narrow">
      <section className="notice-card">
        <h1 className="modal__title">Choose a new password</h1>
        <p className="muted">Use at least 8 characters.</p>
        <form className="modal__stack" onSubmit={submit}>
          <label className="sr-only" htmlFor="reset-password">
            New password
          </label>
          <input
            id="reset-password"
            className="field"
            type="password"
            placeholder="New password (8+ characters)"
            minLength={8}
            maxLength={128}
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete="new-password"
            required
            autoFocus
          />
          <label className="sr-only" htmlFor="reset-confirm">
            Confirm password
          </label>
          <input
            id="reset-confirm"
            className="field"
            type="password"
            placeholder="Confirm password"
            minLength={8}
            maxLength={128}
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
          />
          {error && (
            <p className="modal__error" role="alert">
              {error}
            </p>
          )}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Please wait...' : 'Update password'}
          </button>
        </form>
      </section>
    </main>
  );
}
