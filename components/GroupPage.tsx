'use client';

import { useCallback, useEffect, useState } from 'react';
import { portions, split } from '@/lib/split';
import { api, rupees } from './api';
import { ALLERGENS, DIETS } from './ProfileFields';
import { Mark, Route } from './Route';

type View = {
  host: string; open: boolean; me: { id: string; name: string } | null; friends: string[]; restaurant: string | null; hidden: number;
  items: { dish_id: string; name: string; quantity: number; veg_type: string; unit_price: number; added_by: { member_id: string; name: string; quantity: number }[] }[];
  order: { status: string; minutes_left: number; restaurant: string } | null;
  menu: { dish_id: string; name: string; price: number; veg_type: string; spice_level: number }[];
};

/** What a friend sees after opening a group link. No account needed. */
export function GroupPage({ code }: { code: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [diet, setDiet] = useState('veg');
  const [avoid, setAvoid] = useState<string[]>([]);
  const base = `/api/group/${encodeURIComponent(code)}`;

  const load = useCallback(() => api<View>(base).then((v) => { setView(v); setOffline(''); }).catch((e) => setOffline(e.message)), [base]);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 4000); return () => clearInterval(t); }, [load]);
  const act = async (path: string, data: unknown) => {
    setBusy(true); setError('');
    try { setView(await api<View>(base + path, 'POST', data)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const who = (i: View['items'][number]) => portions(i, view!.host);
  // The same portions as the share below, so a dish the host lowered never shows as mine and costs me nothing.
  const mine = (dish: string) => view?.items.filter((i) => i.dish_id === dish).flatMap(who).find((p) => p.id === view.me?.id)?.quantity ?? 0;
  const share = view?.me && <p><b>Your share: {rupees(split(view.items, view.host).find((s) => s.id === view.me!.id)?.amount ?? 0)}</b></p>;

  return (
    <div className="group">
      <header className="top"><a className="brand" href="/">Twiggy <b>Genie</b></a></header>
      <main>
        {!view ? <p className="hint">{offline || 'Opening the group order…'}</p> : view.order ? (
          <section className="card stack">
            <h1>{view.host === 'Your friend' ? 'Your order is in' : `${view.host} placed the order`}</h1>
            <p>{view.order.restaurant}{view.order.status === 'DELIVERED' ? ' has delivered your food. Enjoy!' : view.order.status === 'CANCELLED' ? ': this order was cancelled.' : `, about ${view.order.minutes_left} minutes away.`}</p>
            {view.order.status !== 'CANCELLED' && <><Route status={view.order.status} />{share}</>}
          </section>
        ) : !view.open ? <section className="card stack"><h1>This group order is closed</h1><p>Ask {view.host === 'Your friend' ? 'your friend' : view.host} for a new link.</p></section> : !view.me ? (
          <form className="card" onSubmit={(e) => { e.preventDefault(); act('/join', { name, diet, allergens: avoid }); }}>
            <h1>{view.host} is ordering{view.restaurant ? ` from ${view.restaurant}` : ' food'}</h1>
            <p className="hint">Join and add what you’d like. Your allergies will apply to the whole order. Other friends can’t see them.</p>
            <label>Your name<input required maxLength={24} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label>
            <fieldset><legend>Diet</legend><div className="choices">{DIETS.map(([v, l]) => <label key={v} className="choice"><input type="radio" name="diet" checked={diet === v} onChange={() => setDiet(v)} /><span>{l}</span></label>)}</div></fieldset>
            <fieldset><legend>Allergies</legend><div className="choices">{ALLERGENS.map(([v, l]) => <label key={v} className="choice"><input type="checkbox" checked={avoid.includes(v)} onChange={(e) => setAvoid(e.target.checked ? [...avoid, v] : avoid.filter((a) => a !== v))} /><span>{l}</span></label>)}</div></fieldset>
            <button className="primary" disabled={busy}>{busy ? 'Joining…' : 'Join the order'}</button>
          </form>
        ) : (
          <>
            <section className="stack">
              <h1>{view.restaurant ?? 'Almost ready'}</h1>
              <p className="hint">{view.restaurant ? `Hi ${view.me.name}. Every dish here fits your diet and everyone’s allergies.${view.hidden ? ` ${view.hidden} dishes are hidden because they don’t.` : ''}` : `${view.host} hasn’t chosen a restaurant yet. This page updates by itself.`}</p>
            </section>
            <ul className="lines menu">
              {view.menu.map((d) => (
                <li key={d.dish_id}><Mark type={d.veg_type} /><span className="name">{d.name}<small>{rupees(d.price)}{d.spice_level >= 3 ? ' · spicy' : ''}</small></span>
                  {mine(d.dish_id) > 0 ? (
                    <span className="stepper"><button disabled={busy} onClick={() => act('/items', { dish_id: d.dish_id, change: -1 })} aria-label={`One less ${d.name}`}>−</button><span aria-live="polite">{mine(d.dish_id)}</span><button disabled={busy} onClick={() => act('/items', { dish_id: d.dish_id, change: 1 })} aria-label={`One more ${d.name}`}>+</button></span>
                  ) : <button className="quiet" disabled={busy} onClick={() => act('/items', { dish_id: d.dish_id, change: 1 })} aria-label={`Add ${d.name}`}>Add</button>}</li>
              ))}
            </ul>
            {view.items.length > 0 && (
              <section className="card stack shared">
                <h2>The order so far</h2>
                <ul className="lines">{view.items.map((i) => <li key={i.dish_id}><Mark type={i.veg_type} /><span className="name">{i.quantity} × {i.name}<small>{rupees(i.unit_price * i.quantity)} · {who(i).map((p) => p.name).join(', ')}</small></span></li>)}</ul>
                <div className="row total"><b>Total</b><b>{rupees(view.items.reduce((s, i) => s + i.unit_price * i.quantity, 0))}</b></div>
                {share}
                <p className="hint">{view.host} will review and place the order.</p>
              </section>
            )}
          </>
        )}
        {view && error && <p className="error" role="alert">{error}</p>}
      </main>
    </div>
  );
}
