import type { User } from './auth';
import { searchRestaurants, usualDishes } from './commerce';
import { untrackedAllergens } from './domain';
import { baseName, nameWords } from './read';

/** Which drawing goes with a dish. The first match counts, so "Vada Pav" is a bun and "Paneer Biryani" is rice. */
const KINDS = {
  dosa: /dosa/i, bhaji: /bhaji/i, snack: /\bpav\b|dabeli/i, salad: /salad|sprouts|bowl/i, chaat: /puri|chaat/i, idli: /idli|vada/i, thali: /thali/i, rice: /biryani|rice|khichdi|upma/i, noodles: /noodle/i, roll: /roll/i,
  sweet: /rasmalai|custard|chikki|jamun|brownie/i, bread: /paratha|bhature/i, fish: /fish/i, curry: /curry|masala|makhani|paneer|chicken|manchurian|josh/i,
};
export type Kind = keyof typeof KINDS | 'dish';
export const kindOf = (name: string): Kind => (Object.keys(KINDS) as (keyof typeof KINDS)[]).find((k) => KINDS[k].test(name)) ?? 'dish';

/** What people in India eat from that hour on, best fit first. Each word is one search. */
const LATE = 'biryani,roll,noodles,fried rice,pav,jamun,brownie,dosa,chicken,paneer,khichdi,rasmalai';
const MEALS: [number, string][] = [
  [23, LATE],
  [19, 'chicken,paneer,biryani,noodles,roll,bhature,dal,thali,fish,khichdi,fried rice,dosa,rasmalai,jeera rice'],
  [16, 'pav,puri,roll,vada,sprouts,jamun,noodles,brownie,dabeli,manchurian,dosa,fish,salad,rasmalai,idli,custard'],
  [11, 'thali,biryani,chicken,bhature,paneer,noodles,khichdi,dal,dosa,salad,fish,fried rice,rasmalai,jeera rice'],
  [5, 'dosa,idli,paratha,upma,vada,sprouts,khichdi,bhature,salad,pav,custard,thali'],
  [0, LATE],
];
const SHOWN = 6;

export const hourInIndia = (at = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(at));

type Found = Awaited<ReturnType<typeof searchRestaurants>>['restaurants'][number];
type Card = ReturnType<typeof card>;
const card = (d: Found['matching_dishes'][number], r: Found, under = '') => ({
  dish_id: d.dish_id, name: d.name.replace(/ \(.*$/, ''), size: d.name.match(/ \((.+)\)$/)?.[1] ?? '', kind: kindOf(d.name), veg_type: d.veg_type, price: d.price, eta_minutes: d.eta_minutes, rating: d.rating,
  restaurant: r.name, ask: `${d.name} from ${r.name}${under}`, usual: false,
});
/** Genie gives the best rated dish of the name it hears. So a card is only for that one, or a tap could bring another size at another price. */
const isTheOneAsked = (d: { name: string }, list: { name: string }[]) => list.find((x) => nameWords(d.name).every((w) => nameWords(x.name).includes(w))) === d;

/** Dishes for the home screen: open now, safe for this user and within the budget, each from another restaurant. The search applies the limits, as it does for Genie. */
export async function goodNow(user: User, hour = hourInIndia()) {
  const { budget } = user;
  const cards: Card[] = [];
  const fits = (c: Card) => budget == null || c.price <= budget;
  const soon = (c: Card) => c.eta_minutes <= 60;
  const newKind = (c: Card) => !cards.some((x) => x.kind === c.kind);
  const newName = (c: Card) => !cards.some((x) => x.name === c.name);
  /** Every search gives one dish at a time, so the list stays varied and the best fit for the hour comes first. */
  const fill = (found: Awaited<ReturnType<typeof searchRestaurants>>[], rounds: ((c: Card) => boolean)[], under = '') => {
    const options = found.map((f) => (f.match === 'partial' ? [] : f.restaurants).flatMap((r) => r.matching_dishes.filter((d) => isTheOneAsked(d, r.matching_dishes)).map((d) => ({ c: card(d, r, under), score: d.rating + r.rating })))
      .filter(({ c }) => fits(c)).sort((a, b) => b.score - a.score));
    for (const ok of rounds) for (let before = -1; before < cards.length;) {
      before = cards.length;
      for (const list of options) {
        const next = cards.length < SHOWN && list.find(({ c }) => ok(c) && !cards.some((x) => x.restaurant === c.restaurant));
        if (next) cards.push(next.c);
      }
    }
  };
  const words = MEALS.find(([from]) => hour >= from)![1].split(',');
  const [usual, ...found] = await Promise.all([usualCard(user), ...words.map((query) => searchRestaurants({ user }, { query, limit: 20 }))]);
  if (usual && fits(usual)) cards.push(usual);
  fill(found, [(c) => newKind(c) && c.rating >= 4 && c.eta_minutes <= 50, (c) => newKind(c) && soon(c), (c) => newName(c) && c.kind !== 'sweet' && soon(c), newKind, newName]);
  // A strict diet, a small budget or a quiet hour leaves places empty. Anything that is safe may fill them, and the tap repeats the budget.
  if (cards.length < SHOWN) fill([await searchRestaurants({ user }, { max_price: budget ?? undefined, limit: 20 })], [newKind, newName, () => true], budget == null ? '' : ` under ₹${budget}`);
  const { diet, allergens } = found[0].applied_limits;
  // A budget that nothing fits needs a reason on the screen, not an empty space.
  const cheapest = cards.length || budget == null ? undefined : (await searchRestaurants({ user }, { sort_by: 'price', limit: 1 })).restaurants[0]?.matching_dishes.map(({ name, price }) => ({ name, price })).sort((a, b) => a.price - b.price)[0];
  return { area: user.area, cheapest, checked: { diet, allergens, budget, unlabelled: untrackedAllergens(allergens) }, dishes: cards };
}

export type GoodNow = Awaited<ReturnType<typeof goodNow>>;

/** What this user orders most, if it can be ordered right now and still fits the diet and allergies. */
async function usualCard(user: User): Promise<Card | undefined> {
  for (const [i, u] of (await usualDishes(user)).entries()) {
    const { restaurants } = await searchRestaurants({ user }, { query: `${baseName(u.name)} ${u.restaurant}`, limit: 20 });
    const r = restaurants.find((x) => x.name === u.restaurant);
    const d = r?.matching_dishes.find((x) => x.dish_id === u.dish_id);
    if (!r || !d) continue;
    const exact = isTheOneAsked(d, r.matching_dishes);
    // Genie knows the first one as "my usual", also when a dearer size of it has a better rating.
    if (exact || i === 0) return { ...card(d, r), ...(!exact && { ask: 'My usual, please' }), usual: true };
  }
}
