import type { MenuDish } from '@/lib/menu';
import { useRef } from 'react';
import { rupees } from './api';
import { Food } from './Food';
import { and } from './GoodNow';
import { Mark } from './Route';

export const hiddenNote = (n: number) => (n === 1 ? '1 dish is hidden because it doesn’t fit.' : n ? `${n} dishes are hidden because they don’t fit.` : '');

/** What holds for every dish in the list: "All veg, with no dairy or peanut." */
export function fitsLine({ diet, allergens, unlabelled }: { diet: string; allergens: string[]; unlabelled: string[] }) {
  const names = (l: string[]) => l.map((a) => a.replaceAll('_', ' '));
  const kind = ({ veg: 'All veg', jain: 'All Jain', eggetarian: 'All veg or egg' } as Record<string, string>)[diet];
  const none = allergens.length ? `no ${and(names(allergens)).replace(/ and (?=[^,]*$)/, ' or ')}` : '';
  const line = kind ? `${kind}${none && `, with ${none}`}.` : none ? `${none[0].toUpperCase()}${none.slice(1)} in any dish here.` : 'Every dish here fits you.';
  return line + (unlabelled.length ? ` Menus don’t label ${and(names(unlabelled))}, so only dish names were checked.` : '');
}

const sizeOf = (d: MenuDish) => d.size ?? 'Regular';

/** The dishes of one restaurant, for the user and for a friend in a group order. All sizes of a dish stand together. */
export function MenuList({ dishes, count, onChange, busy, stopped }: { dishes: MenuDish[]; count: (dish: string) => number; onChange: (dish: string, by: 1 | -1) => void; busy?: boolean; stopped?: boolean }) {
  const courses = [...new Set(dishes.map((d) => d.course))];
  const heads = useRef<Record<string, HTMLHeadingElement | null>>({});
  const jump = (course: string) => { const h = heads.current[course]!; h.focus({ preventScroll: true }); h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  // The menus list many dishes twice with the same size. One row is enough: the one in the cart, or else the cheapest. A row that was shown stays.
  const kept = useRef(new Set<string>());
  const rows = (sizes: MenuDish[]) => [...new Set(sizes.map(sizeOf))].flatMap((size) => {
    const same = sizes.filter((d) => sizeOf(d) === size).sort((a, b) => a.price - b.price || b.rating - a.rating);
    const shown = same.filter((d) => count(d.dish_id) || kept.current.has(d.dish_id));
    const out = shown.length ? shown : same.slice(0, 1);
    out.forEach((d) => kept.current.add(d.dish_id));
    return out;
  }).sort((a, b) => a.price - b.price || b.rating - a.rating);
  const facts = (d: MenuDish) => <small><span className="unseen">Rated </span><i aria-hidden="true">★</i> {d.rating.toFixed(1)}{d.spice_level >= 3 && ' · spicy'}</small>;
  return (
    <div className="menu" aria-busy={busy}>
      {courses.length > 1 && <nav className="ideas courses" aria-label="Parts of the menu">{courses.map((c) => <button key={c} onClick={() => jump(c)}>{c}</button>)}</nav>}
      {courses.map((course) => {
        const here = dishes.filter((d) => d.course === course);
        return (
          <section key={course}>
            <h2 ref={(h) => { heads.current[course] = h; }} tabIndex={-1}>{course}</h2>
            <ul>
              {[...new Set(here.map((d) => d.dish))].map((dish) => {
                const list = rows(here.filter((d) => d.dish === dish));
                const [first] = list;
                const name = (d: MenuDish) => (list.length > 1 ? sizeOf(d) : d.size);
                // Two of the same size, at two prices, only when both are in the cart.
                const spoken = (d: MenuDish) => `${dish}${name(d) ? ` (${name(d)})` : ''}${list.some((x) => x !== d && name(x) === name(d)) ? ` for ${rupees(d.price)}` : ''}`;
                const stepper = (d: MenuDish) => <Stepper n={count(d.dish_id)} name={spoken(d)} busy={busy} stopped={stopped} onChange={(by) => onChange(d.dish_id, by)} />;
                return (
                  <li key={dish} className={list.length > 1 ? 'dish' : 'dish one'}>
                    <span className="tile"><Food kind={first.kind} /></span>
                    <h3><Mark type={first.veg_type} /><span>{dish}{list.length === 1 && <span className="what"><b>{rupees(first.price)}</b>{first.size && first.size !== 'Regular' && ` ${first.size}`}{facts(first)}</span>}</span></h3>
                    {list.length === 1 ? stepper(first) : <ul>{list.map((d) => <li key={d.dish_id}><span className="what"><span className="size">{name(d)}</span><b>{rupees(d.price)}</b>{facts(d)}</span>{stepper(d)}</li>)}</ul>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Stepper({ n, name, busy, stopped, onChange }: { n: number; name: string; busy?: boolean; stopped?: boolean; onChange: (by: 1 | -1) => void }) {
  return (
    <span className={n ? 'stepper' : 'add'}>
      {/* The last one goes away together with this button, so the keyboard moves on to Add. */}
      {n > 0 && <button disabled={busy} onClick={(e) => { if (n === 1) (e.currentTarget.parentElement!.lastElementChild as HTMLElement).focus(); onChange(-1); }} aria-label={`One less ${name}`}>−</button>}
      <span aria-live="polite">{n || ''}</span>
      <button className={n ? undefined : 'quiet'} disabled={busy || stopped || n >= 20} onClick={() => onChange(1)} aria-label={`${n ? 'One more' : 'Add'} ${name}`}>{n ? '+' : 'Add'}</button>
    </span>
  );
}
