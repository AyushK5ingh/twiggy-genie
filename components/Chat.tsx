'use client';

import { modelLabel } from '@/lib/model-label';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { rupees, type Group, type Order, type Profile } from './api';
import { Mark, Route } from './Route';
import { Friends } from './SidePanel';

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
      <pre>{part.toolName}({JSON.stringify(part.input, null, 1)})</pre>
      {done && <pre>{JSON.stringify(part.output, null, 1).slice(0, 3000)}</pre>}
    </details>
  );
}

/** The order as Genie will place it. Built from the tool result, so it is always exact, whatever the model writes. */
function OrderCard({ order }: { order: Any }) {
  return (
    <article className="slip" aria-label="Order to confirm">
      <header><b>{order.restaurant.name}</b><span>{order.eta_minutes} min</span></header>
      <ul className="lines">{order.items.map((i: Any) => <li key={i.dish_id}><Mark type={i.veg_type} /><span className="name">{i.quantity} × {i.name}</span><span>{rupees(i.line_total)}</span></li>)}</ul>
      <div className="row total"><b>Total</b><b>{rupees(order.total)}</b></div>
      <p className="hint">To {order.deliver_to}. Checked: {order.checked_for.join(', ')}.</p>
    </article>
  );
}

function ideas(user: Profile): string[] {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date()));
  const under = (n: number) => `₹${Math.min(n, user.budget ?? n)}`; // an idea must not break the user's own budget
  const byTime = h >= 5 && h < 11 ? 'Dosa for breakfast, quick delivery' : h < 16 && h >= 11 ? `A light lunch under ${under(300)}` : h < 19 && h >= 16 ? 'Something to snack on with chai' : `Dinner for two under ${under(600)}`;
  return [byTime, user.diet === 'nonveg' ? 'Chicken biryani for two' : `Something spicy under ${under(300)} in 30 minutes`, `Kuch meetha chahiye, ${under(200)} ke andar`];
}

/** The server answers a refused message with JSON. Anything else is a lost connection or a crash. */
function refusal(error: Error): { code: string; message: string } {
  try { return JSON.parse(error.message).error; } catch { return { code: '', message: 'That didn’t go through.' }; }
}

type Update = { after: number; text: string };
/** The chat survives a refresh, in this tab only. All of the user's words are kept, because the server reads allergies from them. */
const chatKey = (user: Profile) => `genie-chat-1:${user.id}`;
export const forgetChat = (user: Profile) => { try { sessionStorage.removeItem(chatKey(user)); } catch { /* storage is off */ } };
function savedChat(user: Profile): { messages: UIMessage[]; updates: Update[] } {
  try { return JSON.parse(sessionStorage.getItem(chatKey(user))!) ?? { messages: [], updates: [] }; } catch { return { messages: [], updates: [] }; }
}
function saveChat(user: Profile, messages: UIMessage[], updates: Update[]) {
  const words = () => messages.map((m) => ({ ...m, parts: m.parts.filter((p) => p.type === 'text') }));
  for (const kept of [() => messages, words]) try { return sessionStorage.setItem(chatKey(user), JSON.stringify({ messages: kept(), updates })); } catch { /* full: keep only the words */ }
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

export function Chat({ user, onChange, live, onOrder, onNew, news, group, onGroup, onLoggedOut, ask, onAsked, edits, covered }: { covered: boolean; onLoggedOut: () => void; ask: string; onAsked: () => void; edits: number; news: string[]; group: Group | null; onGroup: (open: boolean) => Promise<void>; user: Profile; onChange: () => Promise<void>; live?: Order; onOrder: (o: Order) => void; onNew: () => void }) {
  const [input, setInput] = useState('');
  const [speak, setSpeak] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [saved] = useState(() => savedChat(user));
  const [updates, setUpdates] = useState<Update[]>(saved.updates);
  const end = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const count = useRef(0);
  const transport = useMemo(() => new DefaultChatTransport({ api: '/api/chat' }), []);
  const { messages, sendMessage, status, error, stop, regenerate } = useChat({
    messages: saved.messages,
    transport,
    onFinish: ({ message }: { message: UIMessage }) => {
      onChange().catch(() => {});
      if (speak && 'speechSynthesis' in window) {
        const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ').replace(/[*_#]/g, '').replace(/₹(\d)/g, 'rupees $1');
        const say = new SpeechSynthesisUtterance(text);
        say.lang = 'en-IN';
        speechSynthesis.cancel(); speechSynthesis.speak(say);
      }
    },
  });
  count.current = messages.length;
  const busy = status === 'submitted' || status === 'streaming';
  const send = (text: string) => { if (text.trim() && !busy) { sendMessage({ text: text.trim() }); setInput(''); } };
  const voice = useVoice((t) => send(t));

  useEffect(() => setMounted(true), []);
  useEffect(() => { if (status === 'ready' && messages.length) saveChat(user, messages, updates); }, [status, messages, updates, user]);
  useEffect(() => { if (ask && !busy) { sendMessage({ text: ask }); onAsked(); } }, [ask, busy, sendMessage, onAsked]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || !scrolled.current ? 'auto' : 'smooth' }); scrolled.current = true; }, [messages, updates, status, live?.status, group?.code]);

  const told = useRef(news.length);
  useEffect(() => {
    if (news.length > told.current) { const fresh = news.slice(told.current); setUpdates((u) => [...u, ...fresh.map((text) => ({ after: count.current, text }))]); }
    told.current = news.length;
  }, [news]);

  // Live tracking: each new stage is pushed into the chat.
  const liveId = live?.order_id;
  useEffect(() => {
    if (!liveId) return;
    const source = new EventSource(`/api/orders/${liveId}/events`);
    let last = '';
    source.onmessage = (e) => {
      const o = JSON.parse(e.data) as Order;
      onOrder(o);
      if (last && last !== o.status) {
        const line = { ACCEPTED: 'accepted your order', PREPARING: 'is cooking your food', OUT_FOR_DELIVERY: 'has handed your food to the rider', DELIVERED: '’s order has been delivered. Enjoy!' }[o.status];
        if (line) setUpdates((u) => [...u, { after: count.current, text: `${o.restaurant.name}${line.startsWith('’') ? '' : ' '}${line}` }]);
      }
      last = o.status;
      if (['DELIVERED', 'CANCELLED'].includes(o.status)) source.close();
    };
    return () => source.close();
  }, [liveId, onOrder]);

  const refused = error && refusal(error);
  const last = messages.at(-1) as Any | undefined;
  const offered = !busy && last?.role === 'assistant' && last.parts.some((p: Any) => p.output?.error?.code === 'SUBSTITUTE_NEEDS_YES') && !last.parts.some((p: Any) => p.toolName === 'preview_order' && p.output?.confirmation_id);
  const said = !busy && last?.role === 'assistant' ? last.parts.filter((p: Any) => p.type === 'text').map((p: Any) => p.text).join('') : '';
  const replacing = said.includes('Should I replace it with');
  const suggested = offered || /Would you like (?:that instead|(?:\d+ × )?\*\*[^*]+\*\* from \*\*[^*]+\*\*)\?/.test(said);
  const awaitingYes = /is still waiting\. Reply \*\*yes\*\*|Reply \*\*yes\*\* to place this order/.test(said) || !busy && last?.role === 'assistant' && last.parts.some((p: Any) => p.type === 'dynamic-tool' && ((p.toolName === 'preview_order' && p.output?.confirmation_id) || p.output?.error?.code === 'SECOND_CONFIRMATION_REQUIRED'))
    && !last.parts.some((p: Any) => p.toolName === 'place_order' && p.output?.order_id);
  // A friend or the cart panel changed something after the order was shown, so it has to be shown again before a yes can count.
  const [editsSeen, setEditsSeen] = useState(edits);
  useEffect(() => setEditsSeen(edits), [messages.length]); // eslint-disable-line
  const outdated = edits !== editsSeen || updates.some((u) => u.after === messages.length && u.text.includes(' added '));
  const model = last?.parts?.find((p: Any) => p.type === 'data-model')?.data.model as string | undefined;
  const updatesAt = (i: number) => updates.filter((u) => u.after === i).map((u, k) => <p key={`${i}-${k}`} className="update" role="status">{u.text}</p>);

  return (
    <main className="chat" inert={covered}>
      <div className="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="empty">
            <svg className="bowl" viewBox="0 0 64 64" aria-hidden="true"><path className="steam" d="M22 29c-5-6 5-8 0-15" /><path className="steam" d="M33 29c-5-6 5-8 0-15" /><path className="steam" d="M44 29c-5-6 5-8 0-15" /><path d="M9 36h46a23 17 0 0 1-46 0Z" fill="#f4b52e" /></svg>
            <h1>{user.name !== 'Guest' ? `Hungry, ${user.name}?` : 'What are you hungry for?'}</h1>
            <p className="hint">Ask in English or Hinglish. Nothing is ordered until you say yes.</p>
            {mounted && <div className="ideas">{ideas(user).map((t) => <button key={t} onClick={() => send(t)}>{t}</button>)}</div>}
          </div>
        )}
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            {updatesAt(i)}
            <div className={`msg ${m.role}`}>
              {(m.parts as Any[]).map((p, j) => {
                const card = (m.parts as Any[]).findLastIndex((x) => x.toolName === 'preview_order' && x.output?.confirmation_id);
                if (p.type === 'text') return p.text.trim() ? <div key={j} className="bubble"><Rich text={p.text} short={card >= 0 && card < j} /></div> : null;
                return p.type === 'dynamic-tool' ? <Fragment key={j}><ToolStep part={p} />{j === card && <OrderCard order={p.output} />}</Fragment> : null;
              })}
            </div>
          </Fragment>
        ))}
        {updatesAt(messages.length)}
        {status === 'submitted' && <p className="thinking"><i /><i /><i />Genie is thinking</p>}
        {refused && <p className="error" role="alert">{refused.code === 'UNAUTHENTICATED' ? 'You’ve been logged out.' : refused.message}{' '}
          {refused.code === 'UNAUTHENTICATED' ? <button className="link" onClick={onLoggedOut}>Log in</button> : refused.code !== 'RATE_LIMITED' && <button className="link" onClick={() => regenerate()}>Try again</button>}</p>}
        {awaitingYes && <div className="ideas">{outdated ? <button className="yes" onClick={() => send('Show my order')}>See the updated order</button> : <button className="yes" onClick={() => send('Yes')}>Yes</button>}<button onClick={() => send('No, show me something else')}>Something else</button></div>}
        {replacing && <div className="ideas"><button className="yes" onClick={() => send('Yes, replace it')}>Yes, replace it</button><button onClick={() => send('No, keep my cart')}>Keep my cart</button></div>}
        {suggested && <div className="ideas"><button className="yes" onClick={() => send('Yes, that one')}>Yes, that one</button><button onClick={() => send('No, show me something else')}>Something else</button></div>}
        {awaitingYes && <Friends group={group} onGroup={onGroup} />}
        {live && <section className="slip track" aria-label="Live order"><header><b>{live.restaurant.name}</b><span>{live.minutes_left} min left</span></header><Route status={live.status} /></section>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        {mounted && voice.supported && <button type="button" className={voice.listening ? 'round on' : 'round'} onClick={voice.toggle} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>}
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={voice.listening ? 'Listening…' : 'Dosa under ₹300'} aria-label="Message Genie" maxLength={1000} enterKeyHint="send" />
        {busy ? <button type="button" className="send" onClick={() => stop()}>Stop</button> : <button className="send" disabled={!input.trim()}>Send</button>}
      </form>
      <div className="foot">
        <label><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); if (!e.target.checked && 'speechSynthesis' in window) speechSynthesis.cancel(); }} /> Read replies aloud</label>
        {messages.length > 0 && <button className="link" onClick={onNew}>New chat</button>}
        {model && <span>{model === 'basic' ? 'Basic mode: no free AI model was available' : `Answered by ${modelLabel(model)}`}</span>}
      </div>
    </main>
  );
}
