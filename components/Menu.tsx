'use client';

import type { CartMenu } from '@/lib/menu';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { rupees, type ApiError } from './api';
import { fitsLine, hiddenNote, MenuList } from './MenuList';
import { Mark } from './Route';
import type { Basket } from './useCart';

export type Place = { restaurant_id: string; name: string };

/** Everything this user may add from one restaurant. It only changes the cart: the order is still shown by Genie, and needs a yes there. */
export function Menu({ place, basket, friends, onClose, onDone, onLoggedOut }: { place: Place; basket: Basket; friends: number; onClose: () => void; onDone: (byKey: boolean) => Promise<void>; onLoggedOut: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null); // it has the focus first, so that the keyboard can scroll
  const [menu, setMenu] = useState<CartMenu | null>(null);
  const [failed, setFailed] = useState<ApiError | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { cart, items, count, change, loadMenu, error, clearError } = basket;
  // Closing it by hand gives the focus back to the button that opened it.
  useLayoutEffect(() => { const dialog = ref.current!; dialog.showModal(); list.current!.focus(); return () => dialog.close(); }, []);
  useEffect(() => { clearError(); return clearError; }, [clearError]);

  const load = useCallback(() => { setFailed(null); loadMenu(place.restaurant_id).then(setMenu).catch(setFailed); }, [loadMenu, place.restaurant_id]);
  // A dish that was just refused, or a new friend with an allergy, means that this list is out of date.
  const refused = error && error.status !== 0 && error.status !== 401 ? error : null;
  useEffect(load, [load, refused, friends]);

  const fresh = menu?.dishes.filter((d) => count(d.dish_id) && !items.some((i) => i.dish_id === d.dish_id)) ?? []; // added a moment ago, not saved yet
  const number = [...items, ...fresh].reduce((n, d) => n + count(d.dish_id), 0);
  const total = items.reduce((s, i) => s + i.line_total, 0) + fresh.reduce((s, d) => s + d.price * count(d.dish_id), 0);
  const budget = menu?.budget;
  const over = budget && total > budget.amount ? total - budget.amount : 0;
  /** A friend with an allergy may have joined after these were added. */
  const gone = menu ? items.filter((i) => !menu.dishes.some((d) => d.dish_id === i.dish_id)) : [];
  const problem = (e: ApiError) => <>{e.status === 401 ? 'You’ve been logged out.' : e.code === 'DIFFERENT_RESTAURANT' ? `Your cart now has dishes from ${cart?.restaurant?.name ?? 'another restaurant'}, so this is its menu.` : e.message}
    {e.status === 401 && <> <button className="link" onClick={onLoggedOut}>Log in</button></>}</>;

  return (
    <dialog ref={ref} className="sheet" aria-labelledby="menu-of" onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <header>
        <div><h1 id="menu-of">{menu?.restaurant.name ?? place.name}</h1><p className="hint">{menu ? <>{menu.restaurant.cuisine} · <span className="unseen">rated </span><i aria-hidden="true">★</i> {menu.restaurant.rating.toFixed(1)}</> : failed ? 'The menu didn’t open' : 'Opening the menu…'}</p></div>
        <button className="round" onClick={onClose} aria-label="Close the menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
      </header>
      <div ref={list} tabIndex={-1} className="body" aria-busy={!menu && !failed}>
        {(menu || !failed) && <p className="hint">{!menu ? 'Checking which dishes fit you…' : <>{fitsLine(menu.checked)}{menu.checked.friends && ' Your friends’ allergies count too.'} {hiddenNote(menu.hidden)}</>}</p>}
        {gone.length > 0 && <section className="misfit" role="alert"><b>In your cart, but no longer fits</b>{cart?.warnings.filter((w) => gone.some((i) => w.includes(i.name))).map((w) => <p key={w}>{w}</p>)}
          <ul>{gone.map((i) => <li key={i.dish_id}><Mark type={i.veg_type} /><span>{i.quantity} × {i.name}</span><button className="quiet" onClick={() => change(i.dish_id, -1)} aria-label={`One less ${i.name}`}>{i.quantity > 1 ? 'One less' : 'Remove'}</button></li>)}</ul></section>}
        {menu ? menu.dishes.length ? <MenuList dishes={menu.dishes} count={count} onChange={change} stopped={Boolean(menu.stopped)} /> : <p>No dish here fits right now.</p>
          : failed ? <div className="stack"><p className="error" role="alert">{problem(failed)}</p>{failed.status !== 401 && failed.status !== 409 && <button className="quiet" onClick={load}>Try again</button>}</div>
          : <div className="menu wait" aria-hidden="true"><section><header />{[4, 3, 4].map((n, i) => <div key={i} className="dish"><span className="tile" /><h3>&nbsp;</h3><ul>{Array.from({ length: n }, (_, k) => <li key={k} />)}</ul></div>)}</section></div>}
      </div>
      {/* Right above the bar, where it is seen however far the list has moved. */}
      {error && !(menu?.stopped && ['RESTAURANT_CLOSED', 'OUT_OF_AREA'].includes(error.code)) ? <p className="error" role="alert">{problem(error)}</p> : menu?.stopped && <p className="notice" role="alert">{menu.stopped}</p>}
      <footer>
        <p><b>{number ? `${number} item${number === 1 ? '' : 's'} · ${rupees(total)}` : 'Nothing in your cart'}</b>
          <small className={over ? 'over' : undefined} role="status">{over ? `${rupees(over)} over ${budget!.name}` : number && budget ? `Within ${budget.name}` : number && cart?.eta_minutes ? `About ${cart.eta_minutes} min` : 'Nothing is ordered yet'}</small></p>
        <button className="primary" aria-disabled={leaving || undefined} onClick={async (e) => { if (leaving) return; if (!number) return onClose(); setLeaving(true); await onDone(e.detail === 0); setLeaving(false); }}>{leaving ? 'Saving…' : number ? 'Show my order' : 'Close'}</button>
      </footer>
    </dialog>
  );
}
