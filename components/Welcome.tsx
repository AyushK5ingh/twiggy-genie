'use client';

import { useState } from 'react';
import { api, type Profile } from './api';
import { fieldsFrom, ProfileFields, toBody } from './ProfileFields';

export function Welcome({ onReady }: { onReady: (u: Profile) => void }) {
  const [mode, setMode] = useState<'start' | 'login' | 'signup'>('start');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState(fieldsFrom());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = async (path: string, data?: unknown) => {
    setBusy(true); setError('');
    try { onReady((await api<{ user: Profile }>(path, 'POST', data ?? {})).user); } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <main className="welcome">
      <section className="pitch">
        <span className="brand">Twiggy <b>Genie</b></span>
        <h1>Say what you feel like eating.</h1>
        <p className="sample">“Something spicy under ₹300 in 30 minutes, no peanuts, I’m vegetarian.”</p>
        <p>Genie finds it, checks it against your diet and allergies, and waits for your yes before ordering.</p>
      </section>
      <section className="card entry">
        {mode === 'start' ? (
          <>
            <button className="primary" disabled={busy} onClick={() => go('/api/auth/demo')}>{busy ? 'Setting up…' : 'Try it as a guest'}</button>
            <p className="hint">Starts a private demo account: vegetarian, peanut allergy, Bengaluru.</p>
            <button className="quiet" onClick={() => setMode('signup')}>Create an account</button>
            <button className="quiet" onClick={() => setMode('login')}>Log in</button>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); go(`/api/auth/${mode}`, mode === 'login' ? { email, password } : { email, password, ...toBody(fields) }); }}>
            <h2>{mode === 'login' ? 'Log in' : 'Create an account'}</h2>
            <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
            <label>Password<input type="password" required minLength={mode === 'signup' ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
            {mode === 'signup' && <ProfileFields value={fields} onChange={setFields} />}
            <button className="primary" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
            <button type="button" className="quiet" onClick={() => { setMode('start'); setError(''); }}>Back</button>
          </form>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </main>
  );
}
