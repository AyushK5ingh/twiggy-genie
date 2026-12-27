'use client';

import { useState } from 'react';
import { api, rupees, type Cart, type Order } from './api';

export const STAGES: [string, string][] = [['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Preparing'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']];

export function Tracker({ order, onOrder }: { order: Order; onOrder: (o: Order) => void }) {
  const [error, setError] = useState('');
  const at = STAGES.findIndex(([s]) => s === order.status);
  return (
    <article className="order">
      <div className="row"><b>{order.restaurant.name}</b><span>{rupees(order.total)}</span></div>
      <p className="hint">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      {order.status === 'CANCELLED' ? <p>Cancelled</p> : (
        <ol className="stages" aria-label="Order progress">
          {STAGES.map(([s, label], i) => <li key={s} className={i <= at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{label}</li>)}
        </ol>
      )}
      {at >= 0 && at < 4 && <p className="hint">About {order.minutes_left} min to {order.deliver_to}. This demo runs faster than real time.</p>}
      {order.can_cancel && <button className="quiet" onClick={() => api<Order>(`/api/orders/${order.order_id}/cancel`, 'POST').then(onOrder).catch((e) => setError(e.message))}>Cancel order</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

export function SidePanel({ open, onClose, cart, setCart, orders, onOrder }: {
  open: boolean; onClose: () => void; cart: Cart | null; setCart: (c: Cart) => void; orders: Order[]; onOrder: (o: Order) => void;
}) {
  const [error, setError] = useState('');
  const change = (dish_id: string, quantity: number) => {
    setError('');
    api<Cart>('/api/cart', 'POST', { dish_id, quantity, mode: 'set' }).then(setCart).catch((e) => setError(e.message));
  };
  return (
    <aside id="side" className={open ? 'side open' : 'side'} aria-label="Cart and orders">
      <button className="quiet close" onClick={onClose}>Back to chat</button>
      <h2>Your cart</h2>
      {!cart?.items.length ? <p className="hint">Nothing here yet. Tell Genie what you’d like.</p> : (
        <>
          <p className="from">{cart.restaurant?.name}{cart.eta_minutes ? ` · ${cart.eta_minutes} min` : ''}</p>
          <ul className="lines">
            {cart.items.map((i) => (
              <li key={i.dish_id}>
                <span className={`mark ${i.veg_type}`} role="img" aria-label={i.veg_type === 'veg' ? 'Veg' : i.veg_type === 'egg' ? 'Egg' : 'Non-veg'} />
                <span className="name">{i.name}<small>{rupees(i.line_total)}</small></span>
                <span className="stepper">
                  <button onClick={() => change(i.dish_id, i.quantity - 1)} aria-label={`One less ${i.name}`}>−</button>
                  <span aria-live="polite">{i.quantity}</span>
                  <button onClick={() => change(i.dish_id, i.quantity + 1)} disabled={i.quantity >= 20} aria-label={`One more ${i.name}`}>+</button>
                </span>
              </li>
            ))}
          </ul>
          <div className="row total"><b>Total</b><b>{rupees(cart.total)}</b></div>
          {cart.warnings.map((w) => <p key={w} className="notice">{w}</p>)}
          <p className="hint">To order, ask Genie to check out.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {orders.length > 0 && <><h2>Orders</h2>{orders.slice(0, 4).map((o) => <Tracker key={o.order_id} order={o} onOrder={onOrder} />)}</>}
    </aside>
  );
}
