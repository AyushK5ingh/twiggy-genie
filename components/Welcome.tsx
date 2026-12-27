'use client';

import { useState } from 'react';
import { api, type Profile } from './api';
import { fieldsFrom, ProfileFields, toBody } from './ProfileFields';
import { Mark, Route } from './Route';

/** One real order from the demo menu, played once. */
function Demo() {
  return (
    <figure className="demo" aria-label="Example: Genie turns a sentence into a safe order">
      <div className="bubble ask">Kuch teekha chahiye, ₹300 ke andar. No peanuts.</div>
      <p className="did"><span className="dot ok" />Searched 20 restaurants</p>
      <p className="did"><span className="dot ok" />Left out every dish with peanuts</p>
      <div className="slip">
        <header><b>Sweet Corner 85</b><span>23 min</span></header>
        <ul className="lines"><li><Mark type="veg" /><span className="name">1 × Mysore Masala Dosa</span><span>₹272</span></li></ul>
        <p className="hint">Place this order?</p>
      </div>
      <div className="bubble ask yes-said">Haan</div>
      <div className="slip track"><Route status="OUT_FOR_DELIVERY" /></div>
    </figure>
  );
}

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
        <p>Genie finds it, checks it against your diet, allergies and budget, and orders only after your yes. Friends can add their dishes from a link.</p>
      </section>
      <section className="card entry">
        {mode === 'start' ? (
          <>
            <button className="primary" disabled={busy} onClick={() => go('/api/auth/demo')}>{busy ? 'Setting up…' : 'Try it as a guest'}</button>
            <p className="hint">Starts a private demo account: vegetarian, peanut allergy, Bengaluru. The restaurants are made up, and nothing is charged or delivered.</p>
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
      <Demo />
      <p className="more"><a href="/evals">Run the evals</a><a href="https://github.com/AyushK5ingh/twiggy-genie">Source code</a></p>
    </main>
  );
}
