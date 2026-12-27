'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type Cart, type Order, type Profile } from './api';
import { Chat } from './Chat';
import { SidePanel } from './SidePanel';
import { ProfileDialog } from './ProfileDialog';
import { Welcome } from './Welcome';

export function App() {
  const [user, setUser] = useState<Profile | null | undefined>(undefined);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState(false);
  const [chatKey, setChatKey] = useState(0);

  const refresh = useCallback(async () => {
    const [c, o] = await Promise.all([api<Cart>('/api/cart'), api<{ orders: Order[] }>('/api/orders')]);
    setCart(c);
    setOrders(o.orders);
  }, []);

  useEffect(() => { api<{ user: Profile }>('/api/me').then((r) => setUser(r.user)).catch(() => setUser(null)); }, []);
  useEffect(() => { if (user) refresh().catch(() => {}); }, [user, refresh]);

  const updateOrder = useCallback((order: Order) => setOrders((list) => [order, ...list.filter((o) => o.order_id !== order.order_id)]), []);

  if (user === undefined) return <main className="loading" aria-busy="true">Opening Twiggy…</main>;
  if (user === null) return <Welcome onReady={setUser} />;

  const count = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const live = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));

  return (
    <div className="app">
      <header className="top">
        <span className="brand">Twiggy <b>Genie</b></span>
        <button className="chip-button" onClick={() => setEditing(true)} aria-label="Edit your profile">
          {user.diet === 'nonveg' ? 'Non-veg' : user.diet[0].toUpperCase() + user.diet.slice(1)}
          {user.allergens.length > 0 && ` · no ${user.allergens.map((a) => a.replace('_', ' ')).join(', ')}`} · {user.area}
        </button>
        <button className="cart-button" onClick={() => setPanel((p) => !p)} aria-expanded={panel} aria-controls="side">
          {live ? 'Order' : 'Cart'}{count > 0 && <span className="badge">{count}</span>}
        </button>
      </header>
      <Chat key={chatKey} user={user} onChange={refresh} live={live} onOrder={updateOrder} onNew={() => setChatKey((k) => k + 1)} />
      <SidePanel open={panel} onClose={() => setPanel(false)} cart={cart} setCart={setCart} orders={orders} onOrder={updateOrder} />
      {editing && (
        <ProfileDialog user={user} onClose={() => setEditing(false)}
          onSaved={(u) => { setUser(u); setEditing(false); }}
          onLogout={async () => { await api('/api/auth/logout', 'POST'); setEditing(false); setCart(null); setOrders([]); setUser(null); }} />
      )}
    </div>
  );
}
