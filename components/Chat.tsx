'use client';

import type { Ask } from '@/lib/asks';
import { modelLabel } from '@/lib/model-label';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, notSaved, rupees, type Cart, type Group, type Order, type Profile } from './api';
import { GoodNow } from './GoodNow';
import { Mark, Route } from './Route';
import type { Place } from './Menu';
import { Friends, Plus } from './SidePanel';
import type { Basket } from './useCart';

type Any = Record<string, any>;

/** Only bold and lists, so nothing in a reply can become markup. */
function Rich({ text, short }: { text: string; short?: boolean }) {
  const inline = (s: string): ReactNode[] => s.split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : <Fragment key={i}>{t}</Fragment>));
  // The order card already shows the dishes and total, so do not repeat them.
  const shown = short ? text.split('\n').filter((l) => !/^\s*(here'?s your order|\*\*total)/i.test(l)).join('\n') : text;
  return shown.trim().split(/\n{2,}/).map((block, i) => {
    const lines = block.split('\n');
    const items = short ? [] : lines.filter((l) => /^\s*[-*•]\s+/.test(l));
    const prose = lines.filter((l) => !/^\s*[-*•]\s+/.test(l));
    return (
      <Fragment key={i}>
        {prose.length > 0 && <p>{prose.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}</p>}
        {items.length > 0 && <ul>{items.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*•]\s+/, ''))}</li>)}</ul>}
      </Fragment>
    );
  });
}

const DOING: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Updating your cart', view_cart: 'Checking your cart',
  preview_order: 'Preparing your order', place_order: 'Placing your order', track_order: 'Checking your order', cancel_order: 'Cancelling your order',
};

function outcome(name: string, out: Any): string {
  if (out.error?.code === 'SUBSTITUTE_NEEDS_YES') return 'different dish, asking you first';
  if (out.error) return out.error.code === 'SECOND_CONFIRMATION_REQUIRED' ? 'needs a second yes' : out.error.code.toLowerCase().replaceAll('_', ' ');
  if (name === 'search_restaurants') return `${out.total_matching_dishes} safe dish${out.total_matching_dishes === 1 ? '' : 'es'}${out.excluded_for_safety.allergen + out.excluded_for_safety.diet ? `, ${out.excluded_for_safety.allergen + out.excluded_for_safety.diet} left out as unsafe` : ''}`;
  if (name === 'get_menu') return `${out.dishes.length} dishes`;
  if (name === 'add_to_cart' || name === 'view_cart') {
    const n = out.items.reduce((s: number, i: Any) => s + i.quantity, 0);
    return `${n} item${n === 1 ? '' : 's'}, ${rupees(out.total)}`;
  }
  if (name === 'preview_order') return `${rupees(out.total)}, waiting for your yes`;
  return String(out.status ?? 'done').toLowerCase().replaceAll('_', ' ');
}

function ToolStep({ part }: { part: Any }) {
  const done = part.state === 'output-available';
  return (
    <details className="step">
      <summary><span className={done ? (part.output?.error ? 'dot stop' : 'dot ok') : 'dot busy'} />{DOING[part.toolName] ?? part.toolName}{done && <small>{outcome(part.toolName, part.output ?? {})}</small>}</summary>
      <Call part={part} />
    </details>
  );
}
const Call = ({ part }: { part: Any }) => <>
  <pre>{part.toolName}({JSON.stringify(part.input, null, 1)})</pre>
  {part.state === 'output-available' && <pre>{JSON.stringify(part.output, null, 1).slice(0, 3000)}</pre>}
</>;

/** What Genie did, in one line: the step it is on, and then what matters most of it. A tap shows every step with its input and output. */
function Steps({ parts }: { parts: Any[] }) {
  const now = parts.find((p) => p.state !== 'output-available');
  const refused = parts.findLast((p) => p.output?.error);
  const found = parts.findLast((p) => p.toolName === 'search_restaurants' && p.output && !p.output.error);
  const main = now ?? refused ?? found ?? parts.at(-1)!;
  return (
    <details className="step steps">
      <summary><span className={now ? 'dot busy' : refused ? 'dot stop' : 'dot ok'} />{!now && main === found ? 'Checked the menus' : DOING[main.toolName] ?? main.toolName}{!now && <small>{outcome(main.toolName, main.output ?? {})}</small>}<span className="more">{parts.length === 1 ? 'Details' : `${parts.length} steps`}</span></summary>
      {parts.length === 1 ? <Call part={parts[0]} /> : parts.map((p) => <ToolStep key={p.toolCallId} part={p} />)}
    </details>
  );
}

/** The order as Genie will place it. Built from the tool result, so it is always exact, whatever the model writes. */
function OrderCard({ order, onMenu }: { order: Any; onMenu?: (from: Place) => void }) {
  return (
    <article className="slip" aria-label="Order to confirm">
      <header><b>{order.restaurant.name}</b><span>{order.eta_minutes} min</span></header>
      <ul className="lines">{order.items.map((i: Any) => <li key={i.dish_id}><Mark type={i.veg_type} /><span className="name">{i.quantity} × {i.name}</span><span>{rupees(i.line_total)}</span></li>)}</ul>
      <div className="row total"><b>Total</b><b>{rupees(order.total)}</b></div>
      <p className="hint">To {order.deliver_to}. Checked: {order.checked_for.join(', ')}.</p>
      {onMenu && <button className="quiet more-dishes" onClick={() => onMenu(order.restaurant)}><Plus />See the menu</button>}
    </article>
  );
}

function ideas(user: Profile): string[] {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date()));
  const under = (n: number) => `₹${Math.min(n, user.budget ?? n)}`; // an idea must not break the user's own budget
  const byTime = h >= 5 && h < 11 ? 'Dosa for breakfast, quick delivery' : h < 16 && h >= 11 ? `A light lunch under ${under(300)}` : h < 19 && h >= 16 ? `Something to snack on under ${under(200)}` : `Dinner for two under ${under(600)}`;
  return [byTime, user.diet === 'nonveg' ? 'Chicken biryani for two' : `Something spicy under ${under(300)} in 30 min`, `Kuch meetha chahiye, ${under(200)} ke andar`];
}

/** The server answers a refused message with JSON. Anything else is a lost connection or a crash. */
function refusal(error: Error): { code: string; message: string } {
  try { return JSON.parse(error.message).error; } catch { return { code: '', message: 'The answer got lost.' }; }
}

/** What an order or a cart holds, to see whether two are the same. */
const inCart = (c: { items: { dish_id: string; quantity: number }[]; total: number } | null) => (c ? `${c.items.map((i) => `${i.dish_id}x${i.quantity}`).sort().join()}=${c.total}` : '');

/** What a request did although its answer never came. */
function changeSince(state: string, cart: Cart, orders: Order[]) {
  if (!state || stateOf(cart, orders) === state) return '';
  const before = state.split(' #')[1]?.split(',') ?? [];
  if (orders.some((o) => !before.some((b) => b.startsWith(o.order_id)))) return 'But your order is placed.';
  if (orders.some((o) => o.status === 'CANCELLED' && before.includes(o.order_id))) return 'But the order is cancelled.';
  return 'But your cart did change.';
}
const stateOf = (cart: Cart | null, orders: Order[]) => `${inCart(cart)} #${orders.map((o) => o.order_id + (o.status === 'CANCELLED' ? 'x' : '')).sort().join()}`;
type Sent = { run: string; state: string };

type Update = { after: number; text: string };
/** The chat survives a refresh, in this tab only. All of the user's words are kept, because the server reads allergies from them. */
const chatKey = (user: Profile) => `genie-chat-1:${user.id}`;
export const forgetChat = (user: Profile) => { try { sessionStorage.removeItem(chatKey(user)); } catch { /* storage is off */ } };
function savedChat(user: Profile): { messages: UIMessage[]; updates: Update[]; sent?: Sent } {
  try { return JSON.parse(sessionStorage.getItem(chatKey(user))!) ?? { messages: [], updates: [] }; } catch { return { messages: [], updates: [] }; }
}
function saveChat(user: Profile, messages: UIMessage[], updates: Update[], sent: Sent) {
  const words = () => messages.map((m) => ({ ...m, parts: m.parts.filter((p) => p.type === 'text') }));
  for (const kept of [() => messages, words]) try { return sessionStorage.setItem(chatKey(user), JSON.stringify({ messages: kept(), updates, sent })); } catch { /* full: keep only the words */ }
}

/** Voice through the browser's own speech tools, so it costs nothing. */
function useVoice(onText: (t: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Any | null>(null);
  const Speech = typeof window === 'undefined' ? undefined : (window as Any).SpeechRecognition ?? (window as Any).webkitSpeechRecognition;
  const toggle = () => {
    if (listening) { rec.current?.stop(); return; }
    const r = new Speech();
    r.lang = 'en-IN'; r.interimResults = false;
    r.onresult = (e: Any) => onText(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r; r.start(); setListening(true);
  };
  return { supported: Boolean(Speech), listening, toggle };
}

export function Chat({ user, onChange, live, onOrder, onNew, news, group, onGroup, onLoggedOut, ask, onAsked, edits, covered, basket, orders, onLost, onEdit, onPanel, onMenu }: { covered: boolean; onEdit: () => void; onPanel: () => void; onMenu: (from: Place) => void; orders: Order[]; basket: Basket; onLost: (heard: string) => void; onLoggedOut: () => void; ask: { text: string; byKey: boolean } | null; onAsked: () => void; edits: number; news: string[]; group: Group | null; onGroup: (open: boolean) => Promise<void>; user: Profile; onChange: () => Promise<{ cart: Cart; orders: Order[] }>; live: Order[]; onOrder: (o: Order) => void; onNew: () => void }) {
  /** The cart as the user sees it, with the taps that are still being saved. */
  const cart = basket.cart && { ...basket.cart, items: basket.items, total: basket.items.reduce((s, i) => s + i.line_total, 0) };
  const [input, setInput] = useState('');
  const [speak, setSpeak] = useState(false);
  const [saved] = useState(() => savedChat(user));
  const [updates, setUpdates] = useState<Update[]>(saved.updates);
  const end = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const count = useRef(0);
  const lost = useRef(() => {});
  /** The last reply for which the cart was fetched afterwards, so the two can be compared. */
  const [compared, setCompared] = useState(saved.messages.at(-1)?.id);
  /** The request under way: its name for the Stop button, and what the cart and the orders were before it. */
  const sent = useRef<Sent>(saved.sent ?? { run: '', state: '' });
  const [stopped, setStopped] = useState(false);
  const [checking, setChecking] = useState(false);
  const [trouble, setTrouble] = useState('');
  const newestOrders = useRef(orders);
  newestOrders.current = orders;
  const begin = () => { sent.current = { run: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, state: stateOf(basket.now.current, newestOrders.current) }; setStopped(false); setTrouble(''); };
  const transport = useMemo(() => new DefaultChatTransport({ api: '/api/chat', body: () => ({ run: sent.current.run }) }), []);
  const { messages, sendMessage, status, error, stop, regenerate } = useChat({
    messages: saved.messages,
    transport,
    onFinish: ({ message, isAbort, isDisconnect, isError }) => {
      if (isAbort || isDisconnect || isError) return lost.current();
      onChange().then(() => setCompared(message.id)).catch(() => lost.current());
      if (speak && 'speechSynthesis' in window) {
        const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ').replace(/[*_#]/g, '').replace(/₹(\d)/g, 'rupees $1');
        const say = new SpeechSynthesisUtterance(text);
        say.lang = 'en-IN';
        speechSynthesis.cancel(); speechSynthesis.speak(say);
      }
    },
  });
  count.current = messages.length;
  const words = (list: UIMessage[]) => list.flatMap((m) => m.parts.map((p) => (p.type === 'text' ? p.text : (p as Any).output?.order_id ?? ''))).join(' ');
  lost.current = () => onLost(words(messages));
  // Genie was still answering when the page went away.
  useEffect(() => { if (saved.messages.at(-1)?.role === 'user') onLost(words(saved.messages)); }, []); // eslint-disable-line
  const said = messages.filter((m) => m.role === 'user').length;
  const asked = useRef(said);
  asked.current = said;
  const [arrived, setArrived] = useState<{ id: string; said: number }>();
  /** A tap on + comes first, or a "yes" right after it would order without it. If it cannot be saved, nothing is sent. */
  const [saving, setSaving] = useState(false);
  const [unsent, setUnsent] = useState('');
  const sending = useRef(false);
  const busy = status === 'submitted' || status === 'streaming' || saving;
  const send = async (text: string) => {
    if (!text.trim() || busy || sending.current) return;
    sending.current = true; setUnsent('');
    if (basket.saving) setSaving(true);
    const problem = await basket.save();
    sending.current = false; setSaving(false);
    if (problem) return setUnsent(`${notSaved(problem)}, so this was not sent. ${problem.message}`);
    begin(); sendMessage({ text: text.trim() }); setInput('');
  };
  const byKey = useRef(false); // a button was used from the keyboard, so the focus has to go on to what comes next
  const voice = useVoice((t) => send(t));

  // Saved when a message is sent too, or a refresh right after a yes would bring the Yes button back.
  useEffect(() => { if ((status === 'ready' || status === 'submitted') && messages.length) saveChat(user, messages, updates, sent.current); }, [status, messages, updates, user]);
  useEffect(() => {
    if (!ask) return;
    // On a laptop the cart stays open. A second tap on the same button must not send it all again after the answer.
    const sentLast = messages.findLast((m) => m.role === 'user')?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    if (busy) { if (sentLast === ask.text) onAsked(); return; }
    byKey.current = ask.byKey; send(ask.text); onAsked();
  }, [ask, busy, onAsked]); // eslint-disable-line
  // The end of the chat, or else an order that is waiting for a yes, from its top or far enough down to show the Yes. Its total stays in sight.
  useEffect(() => {
    if (!messages.length) return; // the live order and its news are at the top there
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches || !scrolled.current ? 'auto' : 'smooth';
    scrolled.current = true;
    const card = question?.about === 'order' && [...log.current!.querySelectorAll('.msg.assistant')].at(-1)?.querySelector('.slip');
    if (card && end.current!.getBoundingClientRect().bottom - card.getBoundingClientRect().top > log.current!.clientHeight - 40) {
      const box = log.current!, at = (e: Element) => e.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      const yes = answers.current?.querySelector('.yes');
      const forYes = yes ? at(yes) + yes.getBoundingClientRect().height + 8 - box.clientHeight : 0;
      box.scrollTo({ top: Math.max(at(card) - 26, Math.min(forYes, at(card.querySelector('.total')!) - 8)), behavior }); // 26 is the card's scroll margin
    } else end.current?.scrollIntoView({ block: 'end', behavior });
  }, [messages, updates, status, live.map((o) => o.status).join(), group?.code]); // eslint-disable-line

  const told = useRef(news.length);
  useEffect(() => {
    if (news.length > told.current) { const fresh = news.slice(told.current); setUpdates((u) => [...u, ...fresh.map((text) => ({ after: count.current, text }))]); }
    told.current = news.length;
  }, [news]);

  // Live tracking: each new stage is pushed into the chat.
  const liveIds = live.slice(0, 3).map((o) => o.order_id).sort().join();
  const stages = useRef<Record<string, string>>({});
  useEffect(() => {
    const follow = (id: string) => {
      const source = new EventSource(`/api/orders/${id}/events`);
      source.onmessage = (e) => {
        const o = JSON.parse(e.data) as Order;
        onOrder(o);
        const last = stages.current[id];
        if (last && last !== o.status) {
          const line = { ACCEPTED: 'accepted your order', PREPARING: 'is cooking your food', OUT_FOR_DELIVERY: 'has handed your food to the rider', DELIVERED: '’s order has been delivered.' }[o.status];
          if (line) setUpdates((u) => [...u, { after: count.current, text: `${o.restaurant.name}${line.startsWith('’') ? '' : ' '}${line}` }]);
        }
        stages.current[id] = o.status;
        if (last && o.status === 'DELIVERED') setArrived({ id, said: asked.current });
        if (['DELIVERED', 'CANCELLED'].includes(o.status)) source.close();
      };
      return source;
    };
    const sources = liveIds.split(',').filter(Boolean).map(follow);
    return () => sources.forEach((s) => s.close());
  }, [liveIds, onOrder]);

  const refused = error && refusal(error);
  const last = messages.at(-1) as Any | undefined;
  // The work may be done although the answer never came. Sending "add a vada" once more would then add a second one.
  const moved = cart ? changeSince(sent.current.state, cart, orders) : '';
  const unanswered = !busy && !refused && (stopped || last?.role === 'user');
  const halt = () => { stop(); setStopped(true); api('/api/chat/stop', 'POST', { run: sent.current.run }).catch(() => {}).finally(() => lost.current()); };
  /** Sends the last message once more, but only after making sure that the first try can do nothing any more and did nothing so far. */
  const again = async () => {
    if (checking) return;
    setChecking(true); setTrouble('');
    try {
      if (sent.current.run) await api('/api/chat/stop', 'POST', { run: sent.current.run });
      const now = await onChange();
      if (!changeSince(sent.current.state, now.cart, now.orders)) { begin(); regenerate(); }
    } catch (e) { setTrouble((e as Error).message); } finally { setChecking(false); }
  };
  const retry = (label: string) => (moved
    ? <>{moved} <button className="link" onClick={() => (cart?.items.length ? send('Show my order') : onPanel())}>See it</button></>
    : <><button className="link" onClick={again} aria-disabled={checking || undefined}>{checking ? 'One moment…' : label}</button>{trouble && ` ${trouble}`}</>);
  /** What Genie wants to know, for the buttons. It comes with the finished reply, so there are none while Genie is busy and none after an answer. */
  const question: Ask | undefined = !busy && last?.role === 'assistant' ? last.parts.findLast((p: Any) => p.type === 'data-ask')?.data : undefined;
  // A friend or the cart panel changed something after the order was shown, so it has to be shown again before a yes can count.
  const [editsSeen, setEditsSeen] = useState(edits);
  useEffect(() => setEditsSeen(edits), [messages.length]); // eslint-disable-line
  // The same after a refresh, or when another tab changed it: the last card must match the cart. An empty cart has nothing to say yes to.
  const card = messages.flatMap((m) => m.parts as Any[]).findLast((p) => p.toolName === 'preview_order' && p.output?.confirmation_id)?.output;
  const comparable = last?.id === compared && cart;
  const nothing = question?.about === 'order' && comparable && !cart.items.length && !basket.saving;
  const outdated = basket.saving || (comparable && card ? inCart(card) !== inCart(cart) : edits !== editsSeen || updates.some((u) => u.after === messages.length && u.text.includes(' added ')));
  /** The one order card that can still change: the latest, until it is ordered or its cart is emptied. */
  const newest = messages.findLastIndex((m) => (m.parts as Any[]).some((p) => p.output?.confirmation_id || (p.toolName === 'place_order' && p.output?.order_id)));
  const current = cart?.items.length || newest === messages.length - 1 ? newest : -1;
  const model = last?.parts?.find((p: Any) => p.type === 'data-model')?.data.model as string | undefined;
  // A second tap on a dish card must not land on the Yes that has just appeared in the same place. Nobody reads an order in less than a second.
  const [readable, setReadable] = useState('');
  const asking = question && last ? last.id as string : '';
  useEffect(() => { if (!asking) return; const wait = setTimeout(() => setReadable(asking), 1000); return () => clearTimeout(wait); }, [asking]);
  const answers = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!busy && byKey.current) { byKey.current = false; (answers.current ?? box.current)?.focus(); } }, [busy, asking]);
  const pressed = (text: string, e: React.MouseEvent) => { byKey.current = e.detail === 0; send(text); };
  /** A tap sends the same words that somebody could type. */
  const tap = (text: string, label = text, main = false) => {
    const early = main && readable !== asking;
    return <button key={label + text} className={main ? 'yes' : undefined} aria-disabled={early || undefined} onClick={(e) => { if (!early) pressed(text, e); }}>{label}</button>;
  };
  // An order that has just arrived stays until the next message, so that nobody misses it. Each new stage is announced in the chat, so the ticking minutes stay quiet.
  // One map is enough, and none while Genie waits for an answer: the order in question comes first.
  const tracker = [...live.slice(0, 2), ...orders.filter((o) => o.order_id === arrived?.id && arrived.said === said && o.status === 'DELIVERED')].map((o, i) => <section key={o.order_id} className="slip track" aria-label="Live order" aria-live="off">
    <header><b>{o.restaurant.name}</b><span>{o.status === 'DELIVERED' ? 'Enjoy your meal!' : `${o.minutes_left} min left`}</span></header><Route status={o.status} ride={i || question ? undefined : o.ride} /></section>);
  const updatesAt = (i: number) => updates.filter((u) => u.after === i).map((u, k) => <p key={`${i}-${k}`} className="update" role="status">{u.text}</p>);

  return (
    <main className="chat" inert={covered}>
      <div ref={log} className="log" aria-live={messages.length ? 'polite' : 'off'}>
        {/* In an empty chat, news about a live order stands next to it at the top, not below the dishes. */}
        {messages.length === 0 && <>{tracker}{updatesAt(0)}</>}
        {messages.length === 0 && (
          <div className="empty">
            <div className="hello"><svg className="bowl" viewBox="0 0 64 64" aria-hidden="true"><path className="steam" d="M22 29c-5-6 5-8 0-15" /><path className="steam" d="M33 29c-5-6 5-8 0-15" /><path className="steam" d="M44 29c-5-6 5-8 0-15" /><path d="M9 36h46a23 17 0 0 1-46 0Z" fill="#f4b52e" /></svg>
              <h1>{user.name !== 'Guest' ? `Hungry, ${user.name}?` : 'What are you hungry for?'}</h1></div>
            <p className="hint">Ask in English or Hinglish. Nothing is ordered until you say yes.</p>
            <GoodNow user={user} friends={group?.friends.length ?? 0} onAsk={pressed} onEdit={onEdit} />
            <div className="ideas">{ideas(user).map((t) => <button key={t} onClick={(e) => pressed(t, e)}>{t}</button>)}</div>
          </div>
        )}
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            {updatesAt(i)}
            <div className={`msg ${m.role}`}>
              {(m.parts as Any[]).map((p, j) => {
                const card = (m.parts as Any[]).findLastIndex((x) => x.toolName === 'preview_order' && x.output?.confirmation_id);
                if (p.type === 'text') return p.text.trim() ? <div key={j} className="bubble"><Rich text={p.text} short={card >= 0 && card < j} /></div> : null;
                // Steps that follow each other share one line. The first of them draws it.
                if (p.type !== 'dynamic-tool') return null;
                const parts = m.parts as Any[];
                const before = parts.slice(0, j).findLast((x) => x.type === 'dynamic-tool' || (x.type === 'text' && x.text.trim()));
                const until = parts.findIndex((x, k) => k > j && x.type === 'text' && x.text.trim());
                const run = parts.slice(j, until < 0 ? undefined : until).filter((x) => x.type === 'dynamic-tool');
                return <Fragment key={j}>{before?.type !== 'dynamic-tool' && <Steps parts={run} />}{j === card && <OrderCard order={p.output} onMenu={i === current ? onMenu : undefined} />}</Fragment>;
              })}
            </div>
          </Fragment>
        ))}
        {messages.length > 0 && updatesAt(messages.length)}
        {(status === 'submitted' || saving) && <p className="thinking"><i /><i /><i />{saving ? 'Saving your cart' : 'Genie is thinking'}</p>}
        {unsent && !busy && <p className="error" role="alert">{unsent}</p>}
        {refused && <p className="error" role="alert">{refused.code === 'UNAUTHENTICATED' ? 'You’ve been logged out.' : refused.message}{' '}
          {refused.code === 'UNAUTHENTICATED' ? <button className="link" onClick={onLoggedOut}>Log in</button> : refused.code !== 'RATE_LIMITED' && retry('Try again')}</p>}
        {unanswered && <p className="error" role="status">{stopped ? 'Stopped.' : 'Genie didn’t get to answer.'}{' '}{retry('Ask again')}</p>}
        {question && <div ref={answers} tabIndex={-1} className="ideas answers" role="group" aria-label="Quick answers">
          {nothing && tap('Suggest something')}
          {question.about === 'order' && !nothing && <>
            {outdated ? tap('Show my order', 'See the updated order', true) : <>{tap('Yes', 'Yes', true)}{tap('Something cheaper', 'Cheaper')}</>}
            {tap('No, show me something else', 'Something else')}<Friends group={group} onGroup={onGroup} />
          </>}
          {question.about === 'limit' && <>{tap('Yes', 'Yes', true)}{tap('No')}</>}
          {(question.about === 'list' || question.about === 'next') && question.dishes.map((d) => tap(d.say, d.label))}
          {question.about === 'cart' && <>{tap('Yes, replace it', 'Yes, replace it', true)}{tap('No, keep my cart', 'Keep my cart')}</>}
          {question.about === 'dish' && <>{tap('Yes, that one', 'Yes, that one', true)}{tap('No, show me something else', 'Something else')}</>}
          {question.also?.map((d) => tap(d.say, d.label))}
        </div>}
        {messages.length > 0 && tracker}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        {voice.supported && <button type="button" className={voice.listening ? 'round on' : 'round'} onClick={voice.toggle} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
        <input ref={box} value={input} onChange={(e) => setInput(e.target.value)} placeholder={voice.listening ? 'Listening…' : 'Dosa under ₹300'} aria-label="Message Genie" maxLength={1000} enterKeyHint="send" />
        {busy ? <button type="button" className="send" onClick={halt}>Stop</button> : <button className="send" disabled={!input.trim()}>Send</button>}
      </form>
      <div className="foot">
        <label><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); if (!e.target.checked && 'speechSynthesis' in window) speechSynthesis.cancel(); }} /> Read replies aloud</label>
        {messages.length > 0 && <button className="link" onClick={onNew}>New chat</button>}
        {model && <span>{model === 'basic' ? 'Basic mode: no free AI model was available' : `Answered by ${modelLabel(model)}`}</span>}
      </div>
    </main>
  );
}
