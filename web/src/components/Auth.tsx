import { useEffect, useRef, useState } from 'react';
import { api, type Session } from '../api';

export function AuthDialog({ onDone, onClose }: { onDone: (s: Session) => void; onClose: () => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError('');
    try { onDone(await api(`/auth/${mode}`, { body: Object.fromEntries(new FormData(e.currentTarget)) })); }
    catch (err: any) { setError(err.message); setBusy(false); }
  }
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{mode === 'signup' ? 'Join the stand' : 'Welcome back'}</h2>
        {mode === 'signup' && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={6} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Sign up' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}>
          {mode === 'signup' ? 'I already have an account' : 'Create a new account'}
        </button>
        <button type="button" className="link" onClick={onClose}>Keep watching as guest</button>
      </form>
    </dialog>
  );
}
