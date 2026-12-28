'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError, type Cart, type Group, type Order, type Profile } from './api';
import { Chat, forgetChat } from './Chat';
import { SidePanel } from './SidePanel';
import { ProfileDialog } from './ProfileDialog';
import { Welcome } from './Welcome';

/** On a phone the cart covers the chat, so it behaves like a page: Back and Escape close it, and focus stays inside. */
function useCover(open: boolean, close: () => void) {
  const narrow = useSyncExternalStore((cb) => { const m = matchMedia(NARROW); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); }, () => matchMedia(NARROW).matches, () => false);
  const covers = open && narrow;
  useEffect(() => {
    if (!covers) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [covers, close]);
  return covers;
}
const TOLD = 'twiggy-told';
const NARROW = '(max-width: 860px)';

export function App() {
  const [user, setUser] = useState<Profile | null | undefined>(undefined);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [offline, setOffline] = useState('');
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState(false);
  const [chatKey, setChatKey] = useState(0);
  const [group, setGroup] = useState<Group | null>(null);
  const [news, setNews] = useState<string[]>([]);
  const [ask, setAsk] = useState('');
  const [edits, setEdits] = useState(0);
  const seen = useRef<Group | null>(null);
  const cartButton = useRef<HTMLButtonElement>(null);

  const showPanel = () => { history.pushState({ cart: true }, ''); setPanel(true); };
  // Going back takes a moment. A second tap in that moment must not go back once more, out of the app.
  const closing = useRef(false);
  const hidePanel = useCallback(() => {
    if (!history.state?.cart) return setPanel(false);
    if (closing.current) return;
    closing.current = true;
    history.back();
  }, []);
  const covers = useCover(panel, hidePanel);
  useEffect(() => {
    const follow = () => { closing.current = false; setPanel(Boolean(history.state?.cart)); };
    follow(); addEventListener('popstate', follow);
    return () => removeEventListener('popstate', follow);
  }, []);
  const covered = useRef(false);
  useEffect(() => { if (covered.current && !covers) cartButton.current?.focus(); covered.current = covers; }, [covers]);

  const refresh = useCallback(async () => {
    const [c, o] = await Promise.all([api<Cart>('/api/cart'), api<{ orders: Order[] }>('/api/orders')]);
    setCart(c);
    setOrders(o.orders);
    return { cart: c, orders: o.orders };
  }, []);

  // After Stop, a refresh or a lost connection the server may still finish what it was told, such as placing the order.
  // So look again a few times, and say it when an order turns up that this page never heard of.
  const settling = useRef<number[]>([]);
  const settled = useCallback(() => { settling.current.forEach(clearTimeout); settling.current = []; }, []);
  useEffect(() => settled, [settled]);
  const known = useRef(new Set<string>()); // kept for this tab, so a refresh does not say it again
  const tell = (id: string) => { known.current.add(id); try { sessionStorage.setItem(TOLD, [...known.current].join()); } catch { /* storage is off */ } };
  useEffect(() => { try { for (const id of sessionStorage.getItem(TOLD)?.split(',') ?? []) known.current.add(id); } catch { /* storage is off */ } }, []);
  const latest = useRef<Order[]>([]);
  latest.current = orders;
  const settle = useCallback((heard: string) => {
    settled();
    for (const o of latest.current) known.current.add(o.order_id);
    settling.current = [0, 1, 3, 7, 15, 30].map((s) => window.setTimeout(() => refresh().then(({ orders: list }) => {
      for (const o of list) {
        if (known.current.has(o.order_id) || heard.includes(o.order_id) || Date.now() - Date.parse(o.placed_at) > 120_000) continue;
        tell(o.order_id);
        setNews((n) => [...n, `Your order from ${o.restaurant.name} is placed.${o.can_cancel ? ' You can still cancel it in the cart.' : ''}`]);
      }
    }).catch(() => {}), s * 1000));
  }, [refresh, settled]);

  // Only a real "you are not logged in" shows the welcome page. Starting as a guest there would replace the user's account.
  const start = useCallback(() => {
    setOffline('');
    api<{ user: Profile }>('/api/me').then((r) => setUser(r.user)).catch((e: ApiError) => (e.status === 401 ? setUser(null) : setOffline(e.status === 0 ? e.message : 'Twiggy isn’t answering right now.')));
  }, []);
  useEffect(start, [start]);
  useEffect(() => { if (user) refresh().catch(() => {}); }, [user, refresh]);

  // While a group link is open, bring in what friends add and mention it in the chat.
  const takeGroup = useCallback((next: Group | null) => {
    const before = seen.current;
    seen.current = next; setGroup(next);
    if (!before || !next || before.code !== next.code) return;
    const lines = next.friends.slice(before.friends.length).map((f) => `${f} joined your order`);
    const had = (dish: string, member: string) => before.items.find((i) => i.dish_id === dish)?.added_by.find((a) => a.member_id === member)?.quantity ?? 0;
    for (const i of next.items) for (const a of i.added_by) if (a.quantity > had(i.dish_id, a.member_id)) lines.push(`${a.name} added ${i.name}`);
    if (lines.length) setNews((n) => [...n, ...lines]);
    if (JSON.stringify(before.items) !== JSON.stringify(next.items)) refresh().catch(() => {});
  }, [refresh]);
  const checkGroup = useCallback(() => api<{ group: Group | null }>('/api/group').then((r) => takeGroup(r.group)).catch(() => {}), [takeGroup]);
  const switchGroup = useCallback(async (open: boolean) => { takeGroup((await api<{ group: Group | null }>('/api/group', open ? 'POST' : 'DELETE')).group); await refresh(); }, [takeGroup, refresh]);
  useEffect(() => { if (user) checkGroup(); }, [user, checkGroup]);
  useEffect(() => { if (!group) return; const t = setInterval(() => { if (!document.hidden) checkGroup(); }, 4000); return () => clearInterval(t); }, [group?.code, checkGroup]); // eslint-disable-line

  const asked = useCallback(() => setAsk(''), []);
  // Live tracking sends the order without the shares, so keep the ones already here.
  const updateOrder = useCallback((order: Order) => setOrders((list) => (list.some((o) => o.order_id === order.order_id) ? list.map((o) => (o.order_id === order.order_id ? { ...o, ...order } : o)) : [order, ...list])), []);

  const leave = () => { setEditing(false); hidePanel(); setAsk(''); setCart(null); setOrders([]); takeGroup(null); setNews([]); setUser(null); };

  if (user === undefined) return offline
    ? <main className="loading"><div className="stack" role="alert"><p>{offline}</p><button className="primary" onClick={start}>Try again</button></div></main>
    : <main className="loading" aria-busy="true">Opening Twiggy…</main>;
  if (user === null) return <Welcome onReady={setUser} />;

  const count = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const live = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));

  return (
    <div className="app">
      <header className="top" inert={covers}>
        <span className="brand">Twiggy <b>Genie</b></span>
        <button className="chip-button" onClick={() => setEditing(true)} aria-label="Edit your profile">
          {user.diet === 'nonveg' ? 'Non-veg' : user.diet[0].toUpperCase() + user.diet.slice(1)}
          {user.allergens.length > 0 && ` · no ${user.allergens.map((a) => a.replace('_', ' ')).join(', ')}`} · {user.area}
        </button>
        <button ref={cartButton} className="cart-button" onClick={showPanel} aria-expanded={panel} aria-controls="side">
          {live.length ? 'Order' : 'Cart'}{count > 0 && <span key={count} className="badge">{count}</span>}
        </button>
      </header>
      <Chat key={chatKey} onEdit={() => setEditing(true)} covered={covers} ask={ask} onAsked={asked} edits={edits} user={user} onChange={() => { settled(); return refresh(); }} onLost={settle} cart={cart} orders={orders} onPanel={showPanel} live={live} onOrder={updateOrder} onNew={() => { forgetChat(user); setNews([]); settle(''); setChatKey((k) => k + 1); }} news={news} group={group} onGroup={switchGroup} onLoggedOut={leave} />
      <SidePanel open={panel} covers={covers} onClose={hidePanel} onCheckout={() => { if (covers) hidePanel(); setAsk('Show my order'); }} cart={cart} setCart={(c) => { setCart(c); setEdits((n) => n + 1); if (group) checkGroup(); }} orders={orders} onOrder={updateOrder} group={group} onGroup={switchGroup} />
      {editing && (
        <ProfileDialog user={user} onClose={() => setEditing(false)}
          onSaved={(u) => { setUser(u); setEditing(false); }}
          onLogout={async () => { await api('/api/auth/logout', 'POST'); forgetChat(user); leave(); }} />
      )}
    </div>
  );
}
