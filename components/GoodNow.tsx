import type { GoodNow as Now } from '@/lib/home';
import { useEffect, useState } from 'react';
import { api, rupees, type Profile } from './api';
import { Food } from './Food';
import { Mark } from './Route';

const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
/** What the server checked: "All veg, without peanut and up to ₹500." */
function checkedLine({ diet, allergens, budget, unlabelled = [] }: { diet: string; allergens: string[]; budget: number | null; unlabelled?: string[] }) {
  const names = (l: string[]) => l.map((a) => a.replaceAll('_', ' '));
  const all = [
    ...({ veg: ['veg'], jain: ['Jain'], eggetarian: ['veg or egg'] }[diet] ?? []),
    ...(allergens.length ? [`without ${names(allergens).join(' or ')}`] : []), ...(budget ? [`up to ${rupees(budget)}`] : []),
  ];
  return `All ${and(all) || 'open now'}.${unlabelled.length ? ` Menus don’t label ${and(names(unlabelled))}, so only dish names were checked.` : ''}`;
}

/** Real dishes to start with. The space is kept from the start, so nothing moves when they arrive, and nothing shows if they don't. */
export function GoodNow({ user, friends, onAsk }: { user: Profile; friends: number; onAsk: (text: string) => void }) {
  const [now, setNow] = useState<Now | null>(); // null: there is nothing to show
  // A new profile, or a friend with an allergy, changes what is safe.
  useEffect(() => {
    let current = true;
    setNow(undefined);
    api<Now>('/api/home').catch(() => null).then((r) => { if (current) setNow(r?.dishes.length ? r : null); });
    return () => { current = false; };
  }, [user, friends]);
  return (
    <section className={now === null ? 'now none' : now ? 'now' : 'now wait'} aria-labelledby="now" aria-busy={now === undefined}>
      <header><h2 id="now">Good right now near {user.area}</h2><p className="hint">{checkedLine(now?.checked ?? user)}</p></header>
      <ul>
        {now ? now.dishes.map((d) => (
          <li key={d.dish_id}>
            <button onClick={() => onAsk(d.ask)}>
              <span className="art"><Food kind={d.kind} /><span className="stars"><i aria-hidden="true">★</i><span className="unseen">Rated </span>{d.rating.toFixed(1)}</span></span>
              {d.usual && <span className="tag">Your usual</span>}
              <span className="about">
                <span className="name"><Mark type={d.veg_type} /><b>{d.name}</b></span>
                <span className="place">{d.restaurant}</span>
                <span className="facts"><b>{rupees(d.price)}</b> · {d.eta_minutes} min</span>
              </span>
            </button>
          </li>
        )) : Array.from({ length: 6 }, (_, i) => <li key={i} />)}
      </ul>
    </section>
  );
}
