'use client';

import { useEffect, useRef, useState } from 'react';
import { api, type Profile } from './api';
import { fieldsFrom, ProfileFields, toBody } from './ProfileFields';

export function ProfileDialog({ user, onClose, onSaved, onLogout }: { user: Profile; onClose: () => void; onSaved: (u: Profile) => void; onLogout: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState(fieldsFrom(user));
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);

  const attempt = (work: () => Promise<void>) => { setError(''); work().catch((e) => setError(e.message)); };

  return (
    <dialog ref={ref} onClose={onClose} className="card">
      <form onSubmit={(e) => { e.preventDefault(); attempt(async () => onSaved((await api<{ user: Profile }>('/api/me', 'PUT', toBody(fields))).user)); }}>
        <h2>Your profile</h2>
        <ProfileFields value={fields} onChange={setFields} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Save</button>
        <button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button>
      </form>
      <section className="connect">
        <h3>Order from Claude or Cursor</h3>
        <p className="hint">Add <code>{typeof location === 'undefined' ? '' : location.origin}/mcp</code> as a remote MCP server with this token. Anyone with the token can order as you, so keep it private.</p>
        {token ? (
          <><code className="token">{token}</code>
            <button type="button" className="quiet" onClick={() => navigator.clipboard.writeText(token).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy token'}</button></>
        ) : <button type="button" className="quiet" onClick={() => attempt(async () => setToken((await api<{ token: string }>('/api/token', 'POST')).token))}>Create a token</button>}
      </section>
      <button type="button" className="quiet" onClick={onLogout}>Log out</button>
    </dialog>
  );
}
