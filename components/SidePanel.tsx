'use client';

import { useEffect, useRef, useState } from 'react';
import { portions, split } from '@/lib/split';
import { api, rupees, type Group, type Order } from './api';
import { Mark, Route } from './Route';
import type { Basket } from './useCart';

const owed = (shares: { name: string; amount: number }[]) => shares.map((s) => `${s.name} ${rupees(s.amount)}`).join(', ');

export const Plus = () => <svg className="plus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

export function Tracker({ order, onOrder }: { order: Order; onOrder: (o: Order) => void }) {
  const [error, setError] = useState('');
  const moving = !['DELIVERED', 'CANCELLED'].includes(order.status);
  return (
    <article className="order">
      <div className="row"><b>{order.restaurant.name}</b><span>{rupees(order.total)}</span></div>
      <p className="hint">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      {order.status === 'CANCELLED' ? <p>Cancelled</p> : (
        <>{order.shares && <p>{owed(order.shares)}</p>}<Route status={order.status} /></>
      )}
      {moving && <p className="hint">About {order.minutes_left} min to {order.deliver_to}. This demo runs faster than real time.</p>}
      {order.can_cancel && <button className="quiet" onClick={() => api<Order>(`/api/orders/${order.order_id}/cancel`, 'POST').then(onOrder).catch((e) => { setError(e.message); api<Order>(`/api/orders/${order.order_id}`).then(onOrder).catch(() => {}); })}>Cancel order</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

const when = (iso: string) => {
  const india = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o }).format(d);
  const at = new Date(iso);
  return india(at, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...(india(at, { year: 'numeric' }) !== india(new Date(), { year: 'numeric' }) && { year: 'numeric' }) });
};

/** An order that is over, with a button that asks Genie for the same again. */
function Past({ order, onAgain }: { order: Order; onAgain: (id: string, byKey: boolean) => Promise<void> }) {
  // A slow save must not let a second tap ask twice.
  const [asking, setAsking] = useState(false);
  const again = async (byKey: boolean) => { if (asking) return; setAsking(true); await onAgain(order.order_id, byKey); setAsking(false); };
  const date = when(order.placed_at);
  return (
    <article className="order">
      <div className="row"><b>{order.restaurant.name}</b><span>{rupees(order.total)}</span></div>
      <p className="hint">{date} · {order.status === 'CANCELLED' ? 'Cancelled' : 'Delivered'}</p>
      <p className="hint">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      {order.status !== 'CANCELLED' && order.shares && <p>{owed(order.shares)}</p>}
      <button className="quiet" onClick={(e) => again(e.detail === 0)} aria-disabled={asking} aria-label={`Order again from ${order.restaurant.name}, ${date}`}>Order again</button>
    </article>
  );
}

export function SidePanel({ open, covers, onClose, onCheckout, onAgain, onMenu, basket, orders, onOrder, group, onGroup }: {
  open: boolean; covers: boolean; onClose: () => void; onCheckout: (byKey: boolean) => Promise<void>; onAgain: (id: string, byKey: boolean) => Promise<void>; onMenu: () => void; basket: Basket; orders: Order[]; onOrder: (o: Order) => void; group: Group | null; onGroup: (open: boolean) => Promise<void>;
}) {
  const { cart, change, error } = basket;
  // A slow save must not let a second tap check out twice.
  const [leaving, setLeaving] = useState(false);
  const checkOut = async (byKey: boolean) => { if (leaving) return; setLeaving(true); await onCheckout(byKey); setLeaving(false); };
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (covers) back.current?.focus(); }, [covers]);
  // Names and shares follow the quantities shown here, so they match the total while a tap is still being saved.
  const items = basket.items.map((i) => ({ ...i, added_by: group?.items.find((g) => g.dish_id === i.dish_id)?.added_by ?? [] }));
  const by = (i: (typeof items)[number]) => portions(i, '').filter((p) => p.id).map((p) => p.name).join(', ');
  const over = (o: Order) => ['DELIVERED', 'CANCELLED'].includes(o.status);
  const live = orders.filter((o) => !over(o)), past = orders.filter(over);
  return (
    <aside id="side" className={open ? 'side open' : 'side'} aria-label="Cart and orders" {...(covers && { role: 'dialog', 'aria-modal': true })}>
      <button ref={back} className="quiet close" onClick={onClose}>Back to chat</button>
      <h2>Your cart</h2>
      {!cart || !items.length ? <p className="hint">Nothing here yet. Tell Genie what you’d like{past.length ? ', or order something again below' : ''}.</p> : (
        <>
          <p className="from">{cart.restaurant?.name}{cart.eta_minutes ? ` · ${cart.eta_minutes} min` : ''}</p>
          <ul className="lines">
            {items.map((i) => (
              <li key={i.dish_id}>
                <Mark type={i.veg_type} />
                <span className="name">{i.name}<small>{rupees(i.line_total)}{by(i) && ` · ${by(i)}`}</small></span>
                <span className="stepper">
                  <button onClick={() => change(i.dish_id, -1)} aria-label={`One less ${i.name}`}>−</button>
                  <span aria-live="polite">{i.quantity}</span>
                  <button onClick={() => change(i.dish_id, 1)} disabled={i.quantity >= 20} aria-label={`One more ${i.name}`}>+</button>
                </span>
              </li>
            ))}
          </ul>
          <button className="quiet more-dishes" onClick={onMenu}><Plus />Add more from {cart.restaurant?.name}</button>
          <div className="row total"><b>Total</b><b>{rupees(items.reduce((s, i) => s + i.line_total, 0))}</b></div>
          {cart.warnings.map((w) => <p key={w} className="notice">{w}</p>)}
          <button className="primary" onClick={(e) => checkOut(e.detail === 0)} aria-disabled={leaving}>{leaving ? 'One moment…' : 'Check out'}</button>
          <p className="hint">Genie shows you the final order and waits for your yes.</p>
          <Friends group={group && { ...group, items }} onGroup={onGroup} />
        </>
      )}
      {error && <p className="error" role="alert">{error.message}</p>}
      {live.length > 0 && <><h2>Orders</h2>{live.map((o) => <Tracker key={o.order_id} order={o} onOrder={onOrder} />)}</>}
      {past.length > 0 && <>
        <h2>Past orders</h2>
        <p className="hint">Genie checks today’s prices, opening hours and your limits, and asks before ordering.</p>
        {past.map((o) => <Past key={o.order_id} order={o} onAgain={onAgain} />)}
      </>}
    </aside>
  );
}

/** A link that lets friends add their own dishes to this cart. */
export function Friends({ group, onGroup }: { group: Group | null; onGroup: (open: boolean) => Promise<void> }) {
  const [note, setNote] = useState('');
  const link = group ? `${location.origin}/g/${group.code}` : '';
  const share = async () => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Add your dishes to our order', url: link });
      else { await navigator.clipboard.writeText(link); setNote('Link copied. Send it to your friends.'); }
    } catch (e) { if ((e as Error).name !== 'AbortError') setNote(link); }
  };
  if (!group) return <button className="quiet" onClick={() => onGroup(true).catch((e) => setNote(e.message))}>Order with friends</button>;
  return (
    <section className="friends">
      <b>{group.friends.length ? `With ${group.friends.join(', ')}` : 'Waiting for friends to join'}</b>
      {group.friends.length > 0 && <p>{owed(split(group.items, 'You'))}</p>}
      <p className="hint">They add dishes from this restaurant. Everyone’s allergies apply to the whole order.</p>
      <div className="ideas"><button className="yes" onClick={share}>Share the link</button><button onClick={() => onGroup(false).catch((e) => setNote(e.message))}>{group.friends.length ? 'Order without friends' : 'Stop'}</button></div>
      {note && <p className="hint" role="status">{note}</p>}
    </section>
  );
}
