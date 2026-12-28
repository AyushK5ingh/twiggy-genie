import type { GoodNow as Now } from '@/lib/home';
import { useEffect, useState } from 'react';
import { api, rupees, type Profile } from './api';
import { Food } from './Food';
import { Mark } from './Route';

export const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
/** Three backgrounds, so that a row of dishes does not look like six times the same picture. */
const tone = (kind: string) => (/^(?:rice|curry|noodles|thali|fish|dish)$/.test(kind) ? 'warm' : /^(?:sweet|chaat|snack|bhaji|roll)$/.test(kind) ? 'plum' : '');
/** What the server checked: "All veg, without peanut and up to ₹500." */
export function checkedLine({ diet, allergens, budget, unlabelled = [] }: { diet: string; allergens: string[]; budget: number | null; unlabelled?: string[] }) {
  const names = (l: string[]) => l.map((a) => a.replaceAll('_', ' '));
  const all = [
    ...({ veg: ['veg'], jain: ['Jain'], eggetarian: ['veg or egg'] }[diet] ?? []),
    ...(allergens.length ? [`without ${and(names(allergens)).replace(/ and (?=[^,]*$)/, ' or ')}`] : []), ...(budget ? [`up to ${rupees(budget)}`] : []),
  ];
  if (!all.length) return 'All open now. Tap one to see the order first.';
  return `All ${and(all)}.${unlabelled.length ? ` Menus don’t label ${and(names(unlabelled))}, so only dish names were checked.` : ''}`;
}

/** Real dishes to start with. The space is kept from the start, so nothing moves when they arrive. */
export function GoodNow({ user, friends, onAsk, onEdit }: { user: Profile; friends: number; onAsk: (text: string, e: React.MouseEvent) => void; onEdit: () => void }) {
  const [now, setNow] = useState<Now | null>(); // null: the server gave no answer
  const [tries, setTries] = useState(0);
  // A new profile, or a friend with an allergy, changes what is safe.
  useEffect(() => {
    let current = true;
    setNow(undefined);
    api<Now>('/api/home').catch(() => null).then((r) => { if (current) setNow(r); });
    return () => { current = false; };
  }, [user, friends, tries]);
  const empty = now === null || now?.dishes.length === 0;
  return (
    <section className={now === undefined ? 'now wait' : 'now'} aria-labelledby="now" aria-busy={now === undefined}>
      <header><h2 id="now">Good right now near {user.area}</h2>{!empty && <p className="hint">{checkedLine(now?.checked ?? user)}</p>}</header>
      {empty ? <p className="nothing">{now === null ? 'Couldn’t load the dishes. You can still ask for anything below. ' : now?.cheapest && user.budget ? `No open dish near you fits ${rupees(user.budget)}. The cheapest safe one is ${now.cheapest.name}, ${rupees(now.cheapest.price)}. ` : 'Nothing that fits your diet and allergies is open near you right now. '}
        <button className="link" onClick={() => (now === null ? setTries((n) => n + 1) : onEdit())}>{now === null ? 'Try again' : now?.cheapest ? 'Change my budget' : 'Edit my profile'}</button></p> : <ul>
        {now ? now.dishes.map((d) => (
          <li key={d.dish_id}>
            <button onClick={(e) => onAsk(d.ask, e)}>
              <span className={`art ${tone(d.kind)}`}><Food kind={d.kind} /><span className="stars"><i aria-hidden="true">★</i><span className="unseen">Rated </span>{d.rating.toFixed(1)}</span></span>
              {d.usual && <span className="tag">Your usual</span>}
              <span className="about">
                <span className="name"><Mark type={d.veg_type} /><b>{d.name}</b></span>
                <span className="place">{d.size && `${d.size} · `}{d.restaurant}</span>
                <span className="facts"><b>{rupees(d.price)}</b> · {d.eta_minutes} min</span>
              </span>
            </button>
          </li>
        )) : Array.from({ length: 6 }, (_, i) => <li key={i} />)}
      </ul>}
    </section>
  );
}
