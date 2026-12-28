'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError, notSaved, type Group, type Order, type Profile } from './api';
import { Chat, forgetChat } from './Chat';
import { Menu, type Place } from './Menu';
import { SidePanel } from './SidePanel';
import { ProfileDialog } from './ProfileDialog';
import { useCart } from './useCart';
import { Welcome } from './Welcome';

/** On a phone the cart covers the chat, so it behaves like a page: Back and Escape close it, and focus stays inside. */
function useCover(open: boolean, close: () => void) {
  const narrow = useSyncExternalStore((cb) => { const m = matchMedia(NARROW); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); }, () => matchMedia(NARROW).matches, () => false);
  const covers = open && narrow;
  useEffect(() => {
    if (!covers) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); }; // a dialog on top closes first
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [covers, close]);
  return covers;
}
const TOLD = 'twiggy-told';
const NARROW = '(max-width: 860px)';
/** The cart and the menu are each a step in the history, so Back closes the one on top. */
const stepsOpen = () => Number(Boolean(history.state?.cart)) + Number(Boolean(history.state?.menu));

export function App() {
  const [user, setUser] = useState<Profile | null | undefined>(undefined);
  const [orders, setOrders] = useState<Order[]>([]);
  const [offline, setOffline] = useState('');
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState(false);
  const [menu, setMenu] = useState<Place | null>(null);
  const [chatKey, setChatKey] = useState(0);
  const [group, setGroup] = useState<Group | null>(null);
  const [news, setNews] = useState<string[]>([]);
  const [ask, setAsk] = useState<{ text: string; byKey: boolean } | null>(null);
  const [edits, setEdits] = useState(0);
  const seen = useRef<Group | null>(null);
  const cartButton = useRef<HTMLButtonElement>(null);

  // A tap makes the order card in the chat out of date at once, and again when it is saved: the card may have been renewed in between.
  const basket = useCart((saved) => { setEdits((n) => n + 1); if (saved && group) checkGroup(); });
  const { cart, load: loadCart, save: saveCart } = basket;

  const going = useRef(false); // going back takes a moment, and a second Escape must not go back twice
  const back = useCallback((steps: number) => { if (steps && !going.current) { going.current = true; history.go(-steps); } }, []);
  const showPanel = () => { history.pushState({ cart: true }, ''); setPanel(true); };
  const hidePanel = useCallback(() => { if (history.state?.cart) back(1); else setPanel(false); }, [back]);
  const showMenu = useCallback(({ restaurant_id, name }: Place) => { const place = { restaurant_id, name }; history.pushState({ cart: history.state?.cart, menu: place }, ''); setMenu(place); }, []);
  const hideMenu = useCallback(() => { if (history.state?.menu) back(1); else setMenu(null); }, [back]);
  const covers = useCover(panel, hidePanel);
  useEffect(() => {
    const follow = () => { going.current = false; setPanel(Boolean(history.state?.cart)); setMenu(history.state?.menu ?? null); };
    follow(); addEventListener('popstate', follow);
    return () => removeEventListener('popstate', follow);
  }, []);
  const covered = useRef(false);
  useEffect(() => { if (covered.current && !covers) cartButton.current?.focus(); covered.current = covers; }, [covers]);

  const refresh = useCallback(async () => {
    const [o, c] = await Promise.all([api<{ orders: Order[] }>('/api/orders'), loadCart()]);
    setOrders(o.orders);
    return { cart: c, orders: o.orders };
  }, [loadCart]);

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
    api<{ user: Profile }>('/api/me').then((r) => setUser(r.user)).catch((e: ApiError) => {
      if (e.status !== 401) return setOffline(e.status === 0 ? e.message : 'Twiggy isn’t answering right now.');
      back(stepsOpen()); setUser(null); // the next login must not start with somebody's cart or menu open
    });
  }, [back]);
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

  const asked = useCallback(() => setAsk(null), []);
  // Live tracking sends the order without the shares, so keep the ones already here.
  const updateOrder = useCallback((order: Order) => setOrders((list) => (list.some((o) => o.order_id === order.order_id) ? list.map((o) => (o.order_id === order.order_id ? { ...o, ...order } : o)) : [order, ...list])), []);

  /** Genie shows the order as it is now, with every tap in it. The menu and the cart make room for it. */
  const tellGenie = async (text: string, byKey: boolean) => { if (await saveCart()) return; back(stepsOpen()); setAsk({ text, byKey }); };
  const showOrder = (byKey: boolean) => tellGenie('Show my order', byKey);
  // Whatever way the menu closes, the last taps are saved right away. If that fails there, the chat says it.
  useEffect(() => {
    if (menu) return () => { saveCart().then((e) => { if (e && matchMedia(NARROW).matches && !history.state?.cart) setNews((n) => [...n, `${notSaved(e)}. ${e.message}`]); }); };
  }, [menu, saveCart]);

  const leave = () => { setEditing(false); back(stepsOpen()); setAsk(null); basket.forget(); setOrders([]); takeGroup(null); setNews([]); setUser(null); };

  if (user === undefined) return offline
    ? <main className="loading"><div className="stack" role="alert"><p>{offline}</p><button className="primary" onClick={start}>Try again</button></div></main>
    : <main className="loading" aria-busy="true">Opening Twiggy…</main>;
  if (user === null) return <Welcome onReady={setUser} />;

  const count = basket.items.reduce((s, i) => s + i.quantity, 0);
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
      <Chat key={chatKey} onEdit={() => setEditing(true)} covered={covers} basket={basket} onMenu={showMenu} ask={ask} onAsked={asked} edits={edits} user={user} onChange={() => { settled(); return refresh(); }} onLost={settle} orders={orders} onPanel={showPanel} live={live} onOrder={updateOrder} onNew={() => { forgetChat(user); setNews([]); settle(''); setChatKey((k) => k + 1); }} news={news} group={group} onGroup={switchGroup} onLoggedOut={leave} />
      <SidePanel open={panel} covers={covers} onClose={hidePanel} onCheckout={showOrder} onAgain={(id, byKey) => tellGenie(`Order ${id} again`, byKey)} onMenu={() => cart?.restaurant && showMenu(cart.restaurant)} basket={basket} orders={orders} onOrder={updateOrder} group={group} onGroup={switchGroup} />
      {menu && <Menu place={menu} basket={basket} friends={group?.friends.length ?? 0} onClose={hideMenu} onDone={showOrder} onLoggedOut={leave} />}
      {editing && (
        <ProfileDialog user={user} onClose={() => setEditing(false)}
          onSaved={(u) => { setUser(u); setEditing(false); }}
          onLogout={async () => { await api('/api/auth/logout', 'POST'); forgetChat(user); leave(); }} />
      )}
    </div>
  );
}
