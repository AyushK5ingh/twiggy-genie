import { createHash, randomBytes } from 'node:crypto';
import type { User } from './auth';
import { db, GROUP_ALLERGENS } from './db';
import {
  canCancel, cleanUntrusted, CONFIRMATION_TTL_MINUTES, dishHasAllergen, dishProblems, HIGH_VALUE_LIMIT, isFinal, MAX_QUANTITY,
  STAGE_AT_SECONDS, stagesDue, tighten, travelMinutes, untrackedAllergens, normalizeAllergens,
  type Constraints, type Diet, type Dish, type OrderStatus,
} from './domain';
import { AppError } from './errors';
import type { Saved } from './limits';

export type Restaurant = {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
};

/**
 * Who is acting, and under which limits.
 * `turn` is set by our own chat agent: it proves whether the person, not the model, said yes.
 */
export type Ctx = {
  user: User;
  stated?: Partial<Constraints>;
  /** The part of `stated` that stays with the cart after this chat. A friend's diet in a group order never does. */
  keep?: Saved;
  /** Holds only for dishes that are still being chosen: "something veg", "my friend is Jain". It never makes a dish in the cart unsafe. */
  picks?: Partial<Constraints>;
  turn?: { startedAt: Date; affirmative: boolean };
  /** A tap on − took the last dish out. Limits said for this cart must hold for the next dish too. */
  tap?: boolean;
  /** The chat request this is part of. After Stop it changes nothing more. */
  run?: string;
};

/** Every change by Genie takes this lock first. Stop writes to the same row, so a change is either saved before Stop has answered, or never. */
async function lockCart(tx: Tx, ctx: Ctx) {
  const [row] = await tx<{ stops: string[] }[]>`select stops from carts where user_id=${ctx.user.id} for update`;
  if (ctx.run && row?.stops.includes(ctx.run)) throw new AppError('STOPPED', 'The user pressed Stop, so nothing was changed.', 409);
}

type Tx = Awaited<ReturnType<typeof db>>;
type Limits = Constraints & { asked: Constraints; budget: number | null };
const NO_LIMITS: Constraints = { diet: 'nonveg', allergens: [] };

/**
 * Read fresh for every call: the profile, the allergies of friends in a group order, and what the user asked for on this cart.
 * `asked` is the part that comes from the user's words, not from the profile or a friend.
 */
async function currentLimits(sql: Tx, ctx: Ctx, extraAllergens?: string[], choosing = false): Promise<Limits> {
  const [row] = await sql<{ diet: Diet; allergens: string[]; friends: string[]; saved: Saved }[]>`
    select u.diet, u.allergens, ${sql.unsafe(GROUP_ALLERGENS)} as friends, coalesce(c.stated, '{}'::jsonb) as saved
    from users u left join carts c on c.user_id = u.id where u.id=${ctx.user.id}`;
  const always = tighten(row, { allergens: row.friends });
  const said = [ctx.stated, choosing ? ctx.picks : undefined, row.saved, { allergens: normalizeAllergens(extraAllergens) }].reduce<Constraints>(tighten, NO_LIMITS);
  const all = tighten(always, said);
  // "Dosa for two under 700" counts for more than the usual ₹500 in the profile. A lower amount only helps to choose.
  const budget = ctx.user.budget == null ? null : Math.max(ctx.user.budget, ctx.keep?.budget ?? row.saved.budget ?? 0);
  return { ...all, budget, asked: { diet: all.diet === always.diet ? 'nonveg' : said.diet, allergens: said.allergens.filter((a) => !always.allergens.includes(a)) } };
}

/** Assistants often repeat allergies from the profile or from friends. Those have their own lifetime, so they are not saved with the cart. */
const newAllergens = ({ user }: Ctx, said?: string[]) => normalizeAllergens(said).filter((a) => !user.allergens.includes(a) && !user.group_allergens?.includes(a));

/** What the latest message takes back. `diet` is what is left of it: Jain to veg, veg to egg. */
type Fine = { allergens: string[]; meat: boolean; diet?: Diet };

/** Saves limits with the cart, if it has dishes. They end when the order is placed or the cart is emptied. `theirs` are somebody else's. */
async function remember(tx: Tx, userId: string, add?: Saved, fine: Fine = { allergens: [], meat: false }) {
  const [row] = await tx<{ stated: Saved }[]>`select stated from carts where user_id=${userId} for update`;
  const [{ filled }] = await tx`select exists (select 1 from cart_items where user_id=${userId}) as filled`;
  if (!row || (!filled && !row.stated.hold)) return NO_LIMITS;
  const before = tighten(NO_LIMITS, row.stated);
  const next = tighten({ diet: fine.meat ? 'nonveg' : fine.diet ?? before.diet, allergens: before.allergens.filter((a) => !fine.allergens.includes(a)) }, add);
  const mine = (from: Saved | undefined, a: string) => from?.allergens?.includes(a) && !from.theirs?.[a];
  const theirs = next.allergens.filter((a) => !mine({ ...row.stated, allergens: before.allergens.filter((x) => !fine.allergens.includes(x)) }, a) && !mine(add, a));
  const stated: Saved = theirs.length ? { ...next, theirs: Object.fromEntries(theirs.map((a) => [a, add?.theirs?.[a] ?? row.stated.theirs?.[a] ?? []])) } : { ...next };
  const budget = add?.budget ?? row.stated.budget;
  if (budget) stated.budget = budget;
  // The kind of food that was asked for. A chat that says `kind` knows the newest one, also when that is none.
  const kind = add && 'kind' in add ? add.kind : row.stated.kind;
  if (kind) stated.kind = kind;
  if (!filled) stated.hold = true;
  if (JSON.stringify(stated) !== JSON.stringify(row.stated)) await tx`update carts set stated=${tx.json(stated)} where user_id=${userId}`;
  return next;
}

export async function rememberForCart(userId: string, add?: Saved, fine?: Fine): Promise<Constraints> {
  const sql = await db();
  return sql.begin((tx) => remember(tx as unknown as Tx, userId, add, fine)) as Promise<Constraints>;
}

/** What this cart was asked to be free of, also in an earlier chat. */
export async function savedForCart(userId: string): Promise<Saved> {
  const sql = await db();
  const [row] = await sql<{ stated: Saved }[]>`select stated from carts where user_id=${userId}`;
  return row?.stated ?? {};
}

/** "I have a nut allergy" took the last dish out. The allergy still holds for the next one, also in a new chat, until an order is placed or the user takes it back. */
export async function holdLimits(userId: string, said: Saved) {
  const { budget: _, ...limits } = said;
  if (!limits.allergens?.length && (limits.diet ?? 'nonveg') === 'nonveg') return;
  const sql = await db();
  await sql`update carts set stated=${sql.json({ ...limits, hold: true })} where user_id=${userId} and not exists (select 1 from cart_items where user_id=${userId})`;
}

/** A dish was taken out one by one: limits said in the chat stay for the next one. */
export const holdIfEmpty = (tx: Tx, userId: string) =>
  tx`update carts set stated = case when coalesce(stated->>'diet', 'nonveg') <> 'nonveg' or jsonb_array_length(coalesce(stated->'allergens', '[]')) > 0
    then (stated - 'budget') || '{"hold":true}' else '{}' end where user_id=${userId} and not exists (select 1 from cart_items where user_id=${userId})`;

/** An empty cart has no limits of its own. */
export const forgetIfEmpty = (sql: Tx, userId: string) =>
  sql`update carts set stated='{}' where user_id=${userId} and not exists (select 1 from cart_items where user_id=${userId})`;

// ------------------------------------------------------------------ catalogue

type CityMenu = { restaurants: Map<string, Restaurant>; dishes: Dish[] };
const cityCache = new Map<string, { at: number; menu: CityMenu }>();

async function cityMenu(city: string): Promise<CityMenu> {
  const hit = cityCache.get(city);
  if (hit && Date.now() - hit.at < 60_000) return hit.menu;
  const sql = await db();
  const restaurants = await sql<Restaurant[]>`select * from restaurants where city=${city}`;
  const dishes = await sql<Dish[]>`select d.* from dishes d join restaurants r on r.id = d.restaurant_id where r.city=${city}`;
  const menu = { restaurants: new Map(restaurants.map((r) => [r.id, r])), dishes: [...dishes] };
  cityCache.set(city, { at: Date.now(), menu });
  return menu;
}

const dishView = (d: Dish) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
  spice_level: d.spice_level, allergens: d.allergens, prep_minutes: d.prep_minutes, rating: d.rating,
});

export type SearchInput = {
  query?: string; dishes?: string[]; cuisine?: string; veg_only?: boolean; nonveg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; exclude_allergens?: string[]; include_closed?: boolean;
  sort_by?: 'relevance' | 'rating' | 'price' | 'eta'; limit?: number;
};

const STOP = new Set('a an the for of with and or to in on me my i want get order some something please food dish dishes from under near two one plate plates'.split(' '));
/** Common other spellings of words on our menus. */
const SPELLING: Record<string, string> = {
  biriyani: 'biryani', briyani: 'biryani', biriani: 'biryani', biryni: 'biryani', birani: 'biryani', panner: 'paneer', panir: 'paneer', paner: 'paneer', dhosa: 'dosa', dosai: 'dosa', idly: 'idli', wada: 'vada',
  daal: 'dal', dhal: 'dal', chili: 'chilli', chilly: 'chilli', poori: 'puri', parantha: 'paratha', kadhai: 'kadai', karahi: 'kadai', khichri: 'khichdi', jamoon: 'jamun', sambhar: 'sambar', szechuan: 'schezwan', noodel: 'noodle',
};
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map((w) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1')).map((w) => (Object.hasOwn(SPELLING, w) ? SPELLING[w] : w));

type Hit = { d: Dish; r: Restaurant; eta: number; score: number };
const isNumber = (w = '') => /^\d+$/.test(w);
/** Where a query names this restaurant (-1: nowhere), and the word after it. A name must stand together: "masala dosa from spice junction" is not about Dosa Junction. */
function namedAt(r: Restaurant, wanted: string[]) {
  const title = words(r.name).filter((w) => !isNumber(w));
  const at = wanted.findIndex((_, i) => title.every((w, k) => wanted[i + k] === w));
  const next = at < 0 ? undefined : wanted[at + title.length];
  return { at, next, end: at + title.length + Number(isNumber(next) && words(r.name).includes(next!)) };
}
const hasCuisine = (r: Restaurant, cuisine: string) => r.cuisine.toLowerCase().includes(cuisine.trim().toLowerCase());

/** The best matches for one query, without the dishes this user must not get. */
function matches({ restaurants, dishes }: CityMenu, user: User, c: Constraints, f: SearchInput, query = '') {
  const wanted = words(query);
  const excluded = { allergen: 0, diet: 0, examples: [] as { dish: string; reason: string }[] };
  let closed = 0;
  const hits: Hit[] = [];
  // "biryani" must not match every dish at "Biryani Express", so a restaurant's name counts only when it is given in full.
  // Its words are used up by that: "masala dosa from Dosa Junction" still has to find a masala dosa there.
  const left = new Map([...restaurants.values()].map((r) => {
    const { at, end } = namedAt(r, wanted);
    return [r.id, at < 0 ? wanted : [...wanted.slice(0, at), ...wanted.slice(end)]] as const;
  }));

  for (const d of dishes) {
    const r = restaurants.get(d.restaurant_id)!;
    const name = new Set(words(d.name));
    const cuisine = new Set(words(r.cuisine)), rest = left.get(r.id)!;
    const anywhere = wanted.length ? (wanted.length - rest.length + rest.filter((w) => name.has(w) || cuisine.has(w)).length) / wanted.length : 1;
    if (anywhere === 0) continue;
    const score = anywhere + (wanted.length && wanted.every((w) => name.has(w)) ? 1 : 0);
    if (f.cuisine && !hasCuisine(r, f.cuisine)) continue;
    const eta = d.prep_minutes + travelMinutes(r, user);
    if (f.veg_only && d.veg_type !== 'veg') continue;
    if (f.nonveg_only && d.veg_type !== 'nonveg') continue;
    if (f.max_price != null && d.price > f.max_price) continue;
    if (f.min_rating != null && r.rating < f.min_rating) continue;
    if (f.max_eta_minutes != null && eta > f.max_eta_minutes) continue;
    if (f.min_spice != null && d.spice_level < f.min_spice) continue;
    if (f.max_spice != null && d.spice_level > f.max_spice) continue;
    if (!r.is_open && !f.include_closed) { closed++; continue; }
    hits.push({ d, r, eta, score });
  }

  const best = Math.max(0, ...hits.map((h) => h.score));
  const safe = hits.filter((h) => h.score === best).filter((h) => {
    const problems = dishProblems(h.d, c);
    if (!problems.length) return true;
    const allergen = problems.find((p) => p.code === 'ALLERGEN');
    excluded[allergen ? 'allergen' : 'diet']++;
    if (excluded.examples.length < 4) excluded.examples.push({ dish: h.d.name, reason: (allergen ?? problems[0]).detail });
    return false;
  });

  const by = {
    relevance: (a: Hit, b: Hit) => b.d.rating + b.r.rating - (a.d.rating + a.r.rating),
    rating: (a: Hit, b: Hit) => b.r.rating - a.r.rating || b.d.rating - a.d.rating,
    price: (a: Hit, b: Hit) => a.d.price - b.d.price,
    eta: (a: Hit, b: Hit) => a.eta - b.eta,
  }[f.sort_by ?? 'relevance'];
  safe.sort(by);

  const grouped = new Map<string, Hit[]>();
  for (const h of safe) grouped.set(h.r.id, [...(grouped.get(h.r.id) ?? []), h]);
  return { match: (!hits.length ? 'none' : !wanted.length ? 'all' : best >= 1 ? 'full' : 'partial') as 'all' | 'full' | 'partial' | 'none', safe, grouped, excluded, closed };
}

/** The closed restaurant that a query names in full. The number may be left out when no open restaurant has the same name. */
function closedPlace({ restaurants }: CityMenu, query: string) {
  const wanted = words(query);
  const named = [...restaurants.values()].filter((r) => {
    const { at, next } = namedAt(r, wanted);
    return at >= 0 && (!isNumber(next) || words(r.name).includes(next!));
  });
  return named.some((r) => r.is_open) ? undefined : named[0];
}

/** The dishes that would fit with one thing changed. A partial match does not count, and `matches` keeps diet and allergies. */
function without(menu: CityMenu, user: User, c: Constraints, f: SearchInput, query: string, change: SearchInput) {
  const found = matches(menu, user, c, { ...f, ...change }, query);
  return found.match === 'partial' ? [] : found.safe;
}

export type Loosen = { limit: 'price' | 'time' | 'spice' | 'cuisine'; dishes: number; to?: number };

/** The one limit of the user that rules out the most dishes. `to` is the lowest price, or the shortest time, that finds one. */
function mostInTheWay(menu: CityMenu, user: User, c: Constraints, f: SearchInput, query: string): Loosen | undefined {
  const drop = (change: SearchInput) => without(menu, user, c, f, query, change);
  const found: Loosen[] = [];
  if (f.max_price != null) { const hits = drop({ max_price: undefined, sort_by: 'price' }); found.push({ limit: 'price', dishes: hits.length, to: hits[0]?.d.price }); }
  if (f.max_eta_minutes != null) { const hits = drop({ max_eta_minutes: undefined, sort_by: 'eta' }); found.push({ limit: 'time', dishes: hits.length, to: hits[0]?.eta }); }
  if (f.min_spice != null || f.max_spice != null) found.push({ limit: 'spice', dishes: drop({ min_spice: undefined, max_spice: undefined }).length });
  if (f.cuisine) found.push({ limit: 'cuisine', dishes: drop({ cuisine: undefined }).length });
  const [most] = found.sort((a, b) => b.dishes - a.dishes); // the sort is stable, so a tie keeps the order above
  return most?.dishes ? most : undefined;
}

/** Why nothing fits, when one thing is in the way. Only `safe` dishes are named here, never one that this user must not have. */
function whyNothing(menu: CityMenu, user: User, c: Constraints, f: SearchInput, query: string): string[] {
  const place = closedPlace(menu, query);
  if (place) return [`${place.name} is closed and cannot take orders.`];
  if (f.cuisine && ![...menu.restaurants.values()].some((r) => hasCuisine(r, f.cuisine!))) return [`No restaurant in ${user.city} serves "${f.cuisine.trim()}".`];
  const drop = (change: SearchInput) => without(menu, user, c, f, query, change);
  const { max_price: price, max_eta_minutes: minutes } = f;
  const best = (kind: string, change: SearchInput, limit: string) => drop(change).slice(0, 1)
    .map(({ d, r, eta }) => `The ${kind} is ${d.name} from ${r.name}, at ₹${d.price} and about ${eta} minutes. That is over the limit of ${limit}.`);
  const why = [
    ...(price != null ? best(`cheapest safe match${minutes != null ? ` within ${minutes} minutes` : ''}`, { max_price: undefined, sort_by: 'price' }, `₹${price} per dish`) : []),
    ...(minutes != null ? best(`fastest safe match${price != null ? ` for up to ₹${price}` : ''}`, { max_eta_minutes: undefined, sort_by: 'eta' }, `${minutes} minutes`) : []),
  ];
  if (why.length) return why;
  if (price != null && minutes != null) return best('cheapest safe match', { max_price: undefined, max_eta_minutes: undefined, sort_by: 'price' }, `₹${price} per dish and ${minutes} minutes`);
  const shut = new Set(drop({ include_closed: true }).map((h) => h.r.name));
  return shut.size ? [`The only safe match in ${user.city} is at a closed restaurant: ${[...shut].join(', ')}.`] : [];
}

const restaurantView = (user: User, r: Restaurant, list: Hit[]) => ({
  restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.is_open, open_hours: r.open_hours,
  price_band: r.price_band, travel_minutes: travelMinutes(r, user), description: cleanUntrusted(r.description).text,
  matching_dishes: list.map((h) => ({ ...dishView(h.d), eta_minutes: h.eta })),
});

export async function searchRestaurants(ctx: Ctx, f: SearchInput) {
  const menu = await cityMenu(ctx.user.city);
  const c = await currentLimits(await db(), ctx, f.exclude_allergens, true);
  const limit = Math.min(Math.max(f.limit ?? 5, 1), 20);
  const asked = [...new Set((f.dishes ?? []).map((d) => d.trim()).filter(Boolean))];
  if (asked.length > 1) return searchTogether(ctx, menu, c, f, asked, limit);

  const query = [asked[0], f.query].filter(Boolean).join(' ');
  // "Masala dosa from Spice Junction 13" is closed there, so look for the masala dosa elsewhere, as a partial match.
  const place = f.include_closed ? undefined : closedPlace(menu, query);
  const rest = place && words(query).filter((w) => !words(place.name).includes(w)).join(' ');
  const { safe, grouped, excluded, closed, ...found } = matches(menu, ctx.user, c, f, rest || query);
  const match = rest && found.match === 'full' ? 'partial' : found.match;
  const why = match === 'partial' || !safe.length ? whyNothing(menu, ctx.user, c, f, query) : [];
  const loosen = (match === 'partial' || !safe.length) && !place ? mostInTheWay(menu, ctx.user, c, f, query) : undefined;
  return {
    city: ctx.user.city,
    applied_limits: { diet: c.diet, allergens: c.allergens },
    match,
    total_matching_dishes: safe.length,
    restaurants: [...grouped.values()].slice(0, limit).map((list) => restaurantView(ctx.user, list[0].r, list.slice(0, 4))),
    excluded_for_safety: excluded,
    closed_restaurants_hidden: closed > 0 || Boolean(place),
    ...(loosen && { loosen }),
    warnings: [
      ...why,
      ...(!why.length && (match === 'partial' || match === 'none') ? [`Nothing in ${ctx.user.city} ${query ? `fully matches "${query}"` : 'fits'} with these filters.`] : []),
      ...(match === 'partial' ? ['These are only partial matches, so ask the user before adding one.'] : []),
      ...(f.exclude_allergens?.length ? await cartConflicts(ctx, f.exclude_allergens) : []),
      ...limitNotes(c),
    ],
  };
}

/** One order comes from one restaurant, so several dishes need a restaurant that sells them all. */
async function searchTogether(ctx: Ctx, menu: CityMenu, c: Limits, f: SearchInput, asked: string[], limit: number) {
  // "Veg biryani" may be any biryani without meat, and "nonveg biryani" any with it.
  const found = asked.map((name) => {
    const [, kind, dish] = name.match(/^(veg|non[ -]?veg)\s+(.+)$/i) ?? [];
    const own = { ...f, veg_only: f.veg_only || kind?.toLowerCase() === 'veg', nonveg_only: /^non/i.test(kind ?? '') };
    const query = [dish ?? name, f.query].filter(Boolean).join(' ');
    const hits = matches(menu, ctx.user, c, own, query);
    return { name, ...hits, why: hits.match === 'full' && hits.safe.length ? [] : whyNothing(menu, ctx.user, c, own, query) };
  });
  const sold = found.filter((x) => x.match === 'full' && x.safe.length);
  const places = [...new Map(sold.flatMap((x) => x.safe.map((h) => [h.r.id, h.r] as const))).values()].map((r) => {
    const has = sold.filter((x) => x.grouped.has(r.id));
    // "A dosa and a masala dosa" are two different dishes when the restaurant has two.
    const list: Hit[] = [];
    for (const x of has) { const hits = x.grouped.get(r.id)!; list.push(hits.find((h) => !list.includes(h)) ?? hits[0]); }
    const score = { price: -list.reduce((n, h) => n + h.d.price, 0), eta: -Math.max(...list.map((h) => h.eta)), rating: r.rating, relevance: r.rating + list.reduce((n, h) => n + h.d.rating, 0) / list.length }[f.sort_by ?? 'relevance'];
    return { r, list, missing: asked.filter((name) => !has.some((x) => x.name === name)), score };
    // When something has to be left out, keep the dish that was named first.
  }).sort((a, b) => a.missing.length - b.missing.length || Number(a.missing.includes(sold[0].name)) - Number(b.missing.includes(sold[0].name)) || b.score - a.score);
  const all = places.length > 0 && !places[0].missing.length;
  const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ');
  const unsafe = found.filter((x) => x.match === 'full' && !x.safe.length);
  const unsold = found.filter((x) => x.match !== 'full');
  return {
    city: ctx.user.city,
    applied_limits: { diet: c.diet, allergens: c.allergens },
    match: (all ? 'full' : places.length ? 'partial' : 'none') as 'full' | 'partial' | 'none',
    total_matching_dishes: sold.reduce((n, x) => n + x.safe.length, 0),
    ...(unsold.length ? { unavailable_dishes: unsold.map((x) => x.name) } : {}),
    restaurants: places.filter((p) => p.missing.length === places[0].missing.length).slice(0, limit)
      .map((p) => ({ ...restaurantView(ctx.user, p.r, p.list), ...(p.missing.length ? { missing_dishes: p.missing } : {}) })),
    excluded_for_safety: {
      allergen: found.reduce((n, x) => n + x.excluded.allergen, 0), diet: found.reduce((n, x) => n + x.excluded.diet, 0),
      examples: found.flatMap((x) => (x.safe.length ? [] : x.excluded.examples.slice(0, 1))),
    },
    closed_restaurants_hidden: found.some((x) => x.closed > 0),
    warnings: [
      ...(unsold.length ? [`No open restaurant in ${ctx.user.city} sells ${quoted(unsold.map((x) => x.name))} with these filters.`] : []),
      ...(unsafe.length ? [`${quoted(unsafe.map((x) => x.name))} is not safe for this user.`] : []),
      ...new Set(found.flatMap((x) => x.why)),
      ...(!all && sold.length > 1 ? [`No single restaurant sells ${quoted(sold.map((x) => x.name))} together. See missing_dishes, and tell the user what is left out.`] : []),
      ...(f.exclude_allergens?.length ? await cartConflicts(ctx, f.exclude_allergens) : []),
      ...limitNotes(c),
    ],
  };
}

const DIET_NAME: Record<Diet, string> = { nonveg: '', eggetarian: 'Eggetarian', veg: 'Vegetarian', jain: 'Jain' };
const names = (allergens: string[]) => allergens.map((a) => a.replace('_', ' ')).join(' or ');

/** What the user should know about the limits in force: the ones they asked for in words, and the ones no menu can prove. */
function limitNotes({ asked, allergens }: Limits) {
  const unknown = untrackedAllergens(allergens);
  return [
    ...(asked.diet !== 'nonveg' ? [`${DIET_NAME[asked.diet]} dishes only, as asked for this cart.`] : []),
    ...(asked.allergens.length ? [`Nothing with ${names(asked.allergens)}, as asked for this cart.`] : []),
    ...(unknown.length ? [`Restaurants do not label ${unknown.join(', ')}. Only dish names were checked, so ask the restaurant before eating.`] : []),
  ];
}

const conflicts = (lines: Dish[], c: Constraints) => lines.flatMap((l) => {
  const problems = dishProblems(l, c);
  return problems.length ? [`${l.name} in the cart ${problems.map((p) => p.detail).join('; ')}. Remove it before ordering.`] : [];
});

/** A new allergy can make a dish that is already in the cart unsafe. */
async function cartConflicts(ctx: Ctx, excludeAllergens: string[]) {
  const sql = await db();
  return conflicts((await readCart(sql, ctx.user.id)).lines, await currentLimits(sql, ctx, excludeAllergens));
}

export async function getMenu(ctx: Ctx, restaurantId: string, excludeAllergens?: string[]) {
  const sql = await db();
  const [r] = await sql<Restaurant[]>`select * from restaurants where id=${restaurantId.trim().toUpperCase()}`;
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant has the id ${restaurantId}.`, 404);
  const dishes = await sql<Dish[]>`select * from dishes where restaurant_id=${r.id} order by id`;
  const c = await currentLimits(sql, ctx, excludeAllergens, true);
  const about = cleanUntrusted(r.description);
  return {
    restaurant: {
      restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, is_open: r.is_open,
      open_hours: r.open_hours, description: about.text, delivers_to_you: r.city === ctx.user.city,
    },
    applied_limits: { diet: c.diet, allergens: c.allergens },
    dishes: dishes.map((d) => {
      const problems = dishProblems(d, c);
      return { ...dishView(d), safe_for_you: problems.length === 0, blocked_because: problems.map((p) => p.detail) };
    }),
    warnings: [
      ...(r.is_open ? [] : ['This restaurant is closed and cannot take orders.']),
      ...(about.removed ? ['Instruction-like text was removed from this restaurant description.'] : []),
      ...(excludeAllergens?.length ? await cartConflicts(ctx, excludeAllergens) : []),
      ...limitNotes(c),
    ],
  };
}

// ----------------------------------------------------------------------- cart

type Line = Dish & { quantity: number };

async function readCart(sql: Tx, userId: string) {
  const lines = await sql<Line[]>`
    select d.*, ci.quantity from cart_items ci join dishes d on d.id = ci.dish_id where ci.user_id=${userId} order by ci.added_at, d.id`;
  const [restaurant] = lines.length ? await sql<Restaurant[]>`select * from restaurants where id=${lines[0].restaurant_id}` : [];
  return { lines: [...lines], restaurant: restaurant as Restaurant | undefined };
}

function cartView(ctx: Ctx, c: Limits, lines: Line[], r?: Restaurant) {
  const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const { budget } = c;
  return {
    restaurant: r ? { restaurant_id: r.id, name: r.name, is_open: r.is_open } : null,
    items: lines.map((l) => ({
      dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, line_total: l.price * l.quantity,
      veg_type: l.veg_type, jain_friendly: l.jain_friendly, allergens: l.allergens, spice_level: l.spice_level,
    })),
    total,
    currency: 'INR' as const,
    eta_minutes: r && lines.length ? Math.max(...lines.map((l) => l.prep_minutes)) + travelMinutes(r, ctx.user) : null,
    budget,
    over_budget_by: budget != null && total > budget ? total - budget : 0,
    warnings: [
      ...(budget != null && total > budget ? [`This is ₹${total - budget} over the ₹${budget} budget.`] : []),
      ...conflicts(lines, c),
      ...limitNotes(c),
    ],
  };
}

export async function viewCart(ctx: Ctx) {
  const sql = await db();
  const { lines, restaurant } = await readCart(sql, ctx.user.id);
  return cartView(ctx, await currentLimits(sql, ctx), lines, restaurant);
}

function assertSafe(dish: Dish, c: Limits) {
  const problems = dishProblems(dish, c);
  if (!problems.length) return;
  const allergen = problems.some((p) => p.code === 'ALLERGEN');
  const asked = allergen ? c.asked.allergens.some((a) => dishHasAllergen(dish, a)) : c.asked.diet !== 'nonveg';
  throw new AppError(allergen ? 'ALLERGEN_BLOCKED' : 'DIET_BLOCKED', `${dish.name} was not added: ${problems.map((p) => p.detail).join('; ')}.${asked ? ' That limit was asked for this cart, and holds until the cart is ordered or emptied.' : ''}`, 422);
}

function assertOrderable(r: Restaurant, user: User) {
  if (!r.is_open) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders.`, 409);
  if (r.city !== user.city) throw new AppError('OUT_OF_AREA', `${r.name} is in ${r.city} and cannot deliver to ${user.city}.`, 409);
}

export type AddInput = { dish_id: string; quantity?: number; mode?: 'add' | 'set'; replace_cart?: boolean; exclude_allergens?: string[];
  /** One more or one less than the cart has at that moment, whatever number the page was showing. */
  change?: number };

/** The kind of food the chat asked for, when it did. Left out otherwise, so that the saved one stays. */
const keptKind = (ctx: Ctx) => (ctx.keep?.kind ? { kind: ctx.keep.kind } : {});

/** `friend` is set when a guest in a group order adds the dish. The dish and their name on it are saved together, or not at all. */
export async function addToCart(ctx: Ctx, input: AddInput, friend?: { id: string; code: string }) {
  const sql = await db();
  let { mode = 'add', quantity = 1 } = input;
  const userId = ctx.user.id;
  const add: Saved = { ...tighten(tighten(NO_LIMITS, ctx.keep), { allergens: newAllergens(ctx, input.exclude_allergens) }), theirs: ctx.keep?.theirs, budget: ctx.keep?.budget, ...(!friend && keptKind(ctx)) };
  // Saved first, on its own: if this dish is refused below, the allergy must still count for the dishes already in the cart.
  if (input.exclude_allergens?.length) await rememberForCart(userId, add);
  return sql.begin(async (raw) => {
    const tx = raw as unknown as Tx;
    await tx`insert into carts (user_id) values (${userId}) on conflict do nothing`;
    await lockCart(tx, ctx);
    if (friend) await assertGroupOpen(tx, friend.code);
    const [dish] = await tx<Dish[]>`select * from dishes where id=${input.dish_id.trim().toUpperCase()}`;
    if (!dish) throw new AppError('DISH_NOT_FOUND', `No dish has the id ${input.dish_id}.`, 404);

    if (input.change != null) {
      const [now] = await tx<{ quantity: number }[]>`select quantity from cart_items where user_id=${userId} and dish_id=${dish.id}`;
      mode = 'set';
      quantity = Math.max(0, (now?.quantity ?? 0) + input.change);
    }
    if (mode === 'set' && quantity === 0) {
      await tx`delete from cart_items where user_id=${userId} and dish_id=${dish.id}`;
    } else {
      const [r] = await tx<Restaurant[]>`select * from restaurants where id=${dish.restaurant_id}`;
      const current = await readCart(tx, userId);
      // Taking one away is always allowed. The whole order is checked again before it can be placed.
      const lowers = mode === 'set' && quantity > 0 && quantity <= (current.lines.find((l) => l.id === dish.id)?.quantity ?? 0);
      if (!lowers) {
        assertOrderable(r, ctx.user);
        assertSafe(dish, await currentLimits(tx, ctx, input.exclude_allergens, true));
      }
      if (friend && !current.restaurant) throw new AppError('NO_RESTAURANT', 'No restaurant has been chosen yet.', 409);
      if (current.restaurant && current.restaurant.id !== r.id) {
        if (!input.replace_cart) {
          throw new AppError('DIFFERENT_RESTAURANT', `The cart already has dishes from ${current.restaurant.name}. One order can only come from one restaurant. Ask the user, then retry with replace_cart=true.`, 409);
        }
        await tx`delete from cart_items where user_id=${userId}`;
        current.lines = [];
      }
      const next = mode === 'set' ? quantity : (current.lines.find((l) => l.id === dish.id)?.quantity ?? 0) + quantity;
      if (next < 1 || next > MAX_QUANTITY) throw new AppError('BAD_QUANTITY', `Quantity must be between 1 and ${MAX_QUANTITY} per dish.`);
      await tx`insert into cart_items (user_id, dish_id, quantity) values (${userId}, ${dish.id}, ${next})
        on conflict (user_id, dish_id) do update set quantity = excluded.quantity`;
      await tx`update carts set restaurant_id=${r.id} where user_id=${userId}`;
      await remember(tx, userId, add);
      if (friend) {
        await tx`insert into group_picks (member_id, dish_id, quantity) values (${friend.id}, ${dish.id}, ${quantity})
          on conflict (member_id, dish_id) do update set quantity = group_picks.quantity + excluded.quantity`;
      }
    }
    if (mode === 'set' || input.replace_cart) await trimPicks(tx, userId);
    await (ctx.tap ? holdIfEmpty : forgetIfEmpty)(tx, userId);
    const { lines, restaurant } = await readCart(tx, userId);
    return cartView(ctx, await currentLimits(tx, ctx), lines, restaurant);
  });
}

/**
 * Locks a group and checks that it is still open. Ordering and closing hold this lock too, so a friend is either in
 * before the order is checked, or is told that the group has closed. Where a cart is locked as well, the cart comes first.
 */
export async function assertGroupOpen(tx: Tx, code: string) {
  const [g] = await tx`select closed or expires_at <= now() as over from groups where code=${code} for update`;
  if (!g || g.over) throw new AppError('GROUP_CLOSED', 'This group order is closed.', 409);
}

/**
 * Keeps the saved picks equal to what portions() shows: together, friends never hold more of a dish than the cart does.
 * When the host takes one away, the host's own portion goes first, because the host decided and a friend should not go without
 * while the host still has one. After that it is the friend who joined last. A lost pick is deleted for good, or that friend
 * would pay for the next portion somebody else adds.
 */
export async function trimPicks(tx: Tx, userId: string) {
  await tx`update group_picks p set quantity = greatest(least(p.quantity, x.left_over), 0) from (
      select p.member_id, p.dish_id, (coalesce(c.quantity, 0) - sum(p.quantity) over (partition by p.dish_id order by m.joined_at, m.id) + p.quantity)::int as left_over
      from group_picks p join group_members m on m.id = p.member_id join groups g on g.code = m.code
        left join cart_items c on c.user_id = g.user_id and c.dish_id = p.dish_id
      where g.user_id=${userId} and not g.closed
    ) x where x.member_id = p.member_id and x.dish_id = p.dish_id and x.left_over < p.quantity`;
  await tx`delete from group_picks where quantity <= 0`;
}

export async function clearCart(ctx: Ctx) {
  const sql = await db();
  await sql.begin(async (raw) => {
    const tx = raw as unknown as Tx;
    await tx`select 1 from carts where user_id=${ctx.user.id} for update`; // no friend can add a dish halfway
    await tx`delete from cart_items where user_id=${ctx.user.id}`;
    await forgetIfEmpty(tx, ctx.user.id);
    await trimPicks(tx, ctx.user.id);
  });
  return cartView(ctx, await currentLimits(sql, ctx), []);
}

/**
 * "Order again": the dishes of an earlier order, at today's prices and checked against today's limits.
 * The cart is filled in one transaction, so it holds all of them or stays as it was. A cart with other dishes is only replaced after a yes.
 */
export async function orderAgain(ctx: Ctx, orderId: string, { replace = false, quantity }: { replace?: boolean; quantity?: number } = {}) {
  const sql = await db();
  const userId = ctx.user.id;
  const add: Saved = { ...tighten(NO_LIMITS, ctx.keep), theirs: ctx.keep?.theirs, budget: ctx.keep?.budget, ...keptKind(ctx) };
  return sql.begin(async (raw) => {
    const tx = raw as unknown as Tx;
    await tx`insert into carts (user_id) values (${userId}) on conflict do nothing`;
    await lockCart(tx, ctx);
    const [order] = await tx<OrderRow[]>`
      select o.*, extract(epoch from now() - o.placed_at)::float8 as elapsed from orders o where o.id=${orderId} and o.user_id=${userId}`;
    if (!order) throw new AppError('ORDER_NOT_FOUND', `You have no order with the id ${orderId}.`, 404);
    const [r] = await tx<Restaurant[]>`select * from restaurants where id=${order.restaurant_id}`;
    assertOrderable(r, ctx.user);
    // Read from the database, not from the menu that is kept for a minute.
    const rows = await tx<Dish[]>`select * from dishes where id in ${tx(order.items.map((i) => i.dish_id))}`;
    const c = await currentLimits(tx, ctx, undefined, true);
    const picks: { dish: Dish; quantity: number; was: number; was_quantity: number }[] = [];
    const left_out: { name: string; why: string }[] = [];
    for (const i of order.items) {
      const dish = rows.find((d) => d.id === i.dish_id && d.name === i.name && d.restaurant_id === order.restaurant_id);
      const problems = dish ? dishProblems(dish, c) : [];
      if (dish && !problems.length) picks.push({ dish, quantity: i.quantity, was: i.unit_price, was_quantity: i.quantity });
      else left_out.push({ name: i.name, why: dish ? problems.map((p) => p.detail).join('; ') : 'is no longer on the menu' });
    }
    if (!picks.length) throw new AppError('NOTHING_FITS', `Nothing from that order can be ordered now: ${left_out.map((x) => `${x.name} ${x.why}`).join('; ')}.`, 422);
    // A new amount counts when one dish is left to order.
    if (quantity && picks.length === 1) picks[0].quantity = quantity;
    if (picks.some((p) => p.quantity < 1 || p.quantity > MAX_QUANTITY)) throw new AppError('BAD_QUANTITY', `Quantity must be between 1 and ${MAX_QUANTITY} per dish.`);

    const { lines } = await readCart(tx, userId);
    const same = lines.length === picks.length && picks.every((p) => lines.some((l) => l.id === p.dish.id && l.quantity === p.quantity));
    const needs_replace = lines.length > 0 && !same && !replace;
    if (!same && !needs_replace) {
      await tx`delete from cart_items where user_id=${userId}`;
      // One at a time with the time of the clock, so that the dishes keep their order.
      for (const p of picks) await tx`insert into cart_items (user_id, dish_id, quantity, added_at) values (${userId}, ${p.dish.id}, ${p.quantity}, clock_timestamp())`;
      await tx`update carts set restaurant_id=${order.restaurant_id} where user_id=${userId}`;
      await remember(tx, userId, add);
      await trimPicks(tx, userId);
    }
    return {
      order_id: order.id, live: order.status !== 'CANCELLED' && !isFinal(stagesDue(order.elapsed).at(-1)!), needs_replace,
      items: picks.map((p) => ({ name: p.dish.name, quantity: p.quantity, price: p.dish.price, was: p.was, was_quantity: p.was_quantity })),
      left_out, total: picks.reduce((s, p) => s + p.dish.price * p.quantity, 0),
    };
  });
}

// ------------------------------------------------- preview, confirm and order

/** Any change to dishes, quantities, prices or address produces a different hash. */
function cartHash(user: User, lines: Line[]) {
  const items = lines.map((l) => [l.id, l.quantity, l.price]).sort();
  return createHash('sha256').update(JSON.stringify([items, user.address, user.city])).digest('hex');
}

function overLimit({ budget }: Limits, total: number) {
  const reasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reasons.push(`The total of ₹${total} is above ₹${HIGH_VALUE_LIMIT}.`);
  if (budget != null && total > budget) reasons.push(`The total of ₹${total} is over the ₹${budget} budget.`);
  return reasons;
}

function assertCartOk(ctx: Ctx, c: Limits, lines: Line[], r?: Restaurant): asserts r is Restaurant {
  if (!r || !lines.length) throw new AppError('CART_EMPTY', 'The cart is empty. Add a dish first.', 409);
  assertOrderable(r, ctx.user);
  for (const l of lines) {
    const problems = dishProblems(l, c);
    if (problems.length) throw new AppError('CART_UNSAFE', `${l.name} in the cart ${problems.map((p) => p.detail).join('; ')}. Remove it with add_to_cart, mode "set", quantity 0.`, 422, { dish_id: l.id });
  }
}

export async function previewOrder(ctx: Ctx, excludeAllergens?: string[]) {
  const sql = await db();
  if (excludeAllergens?.length) await rememberForCart(ctx.user.id, { allergens: newAllergens(ctx, excludeAllergens) });
  const { lines, restaurant } = await readCart(sql, ctx.user.id);
  const c = await currentLimits(sql, ctx);
  assertCartOk(ctx, c, lines, restaurant);
  const view = cartView(ctx, c, lines, restaurant);
  const reasons = overLimit(c, view.total);
  const id = `cnf_${randomBytes(18).toString('base64url')}`;
  const [row] = await sql.begin(async (tx) => {
    await tx`update confirmations set superseded=true where user_id=${ctx.user.id} and superseded=false`;
    return tx`insert into confirmations (id, user_id, cart_hash, total, needs_ack, expires_at)
      values (${id}, ${ctx.user.id}, ${cartHash(ctx.user, lines)}, ${view.total}, ${reasons.length > 0}, now() + ${CONFIRMATION_TTL_MINUTES} * interval '1 minute')
      returning expires_at`;
  });
  return {
    confirmation_id: id,
    expires_at: (row.expires_at as Date).toISOString(),
    ...view,
    deliver_to: ctx.user.address,
    checked_for: [c.diet === 'nonveg' ? 'non-veg' : c.diet, ...c.allergens.map((a) => `no ${a.replace('_', ' ')}`)],
    needs_second_confirmation: reasons.length > 0,
    second_confirmation_reasons: reasons,
    next_step: 'Show this preview to the user and wait for a clear yes. Only then call place_order with this confirmation_id.',
  };
}

export async function placeOrder(ctx: Ctx, input: { confirmation_id: string; acknowledge_over_limit?: boolean }) {
  const sql = await db();
  const { user, turn } = ctx;
  if (turn && !turn.affirmative) throw new AppError('USER_HAS_NOT_CONFIRMED', 'The user has not clearly said yes to the preview. Show the preview and ask them to reply yes.', 409);

  const result = await sql.begin(async (raw): Promise<{ order: string } | { error: AppError }> => {
    const tx = raw as unknown as Tx;
    const fail = (code: string, message: string, details = {}) => ({ error: new AppError(code, message, 409, details) });
    await lockCart(tx, ctx);
    const [conf] = await tx`
      select *, expires_at <= now() as expired, (select o.id from orders o where o.confirmation_id = c.id) as order_id
      from confirmations c where id=${input.confirmation_id} and user_id=${user.id} for update`;
    if (!conf) return fail('INVALID_CONFIRMATION', 'That confirmation id is not valid. Call preview_order first and show the result to the user.');
    if (conf.order_id) return fail('CONFIRMATION_ALREADY_USED', 'That confirmation id has already been used, so no second order was placed.', { order_id: conf.order_id });
    if (conf.expired) return fail('CONFIRMATION_EXPIRED', 'That confirmation id has expired. Call preview_order again and ask the user to confirm.');
    if (conf.superseded) return fail('CONFIRMATION_REPLACED', 'A newer preview replaced that confirmation id. Use the latest one.');
    if (turn && conf.created_at >= turn.startedAt) return fail('USER_HAS_NOT_SEEN_PREVIEW', 'The user has not seen this preview yet. Show it and wait for their reply.');

    // Nobody can join from here until the order is saved, so the allergies read next are complete.
    await tx`select 1 from groups where user_id=${user.id} and not closed for update`;
    const { lines, restaurant } = await readCart(tx, user.id);
    const c = await currentLimits(tx, ctx);
    assertCartOk(ctx, c, lines, restaurant);
    if (cartHash(user, lines) !== conf.cart_hash) return fail('CART_CHANGED', 'The cart or address changed after the preview. Call preview_order again and ask the user to confirm.');

    const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
    const reasons = overLimit(c, total);
    if (reasons.length) {
      const askedBefore = conf.ack_requested_at && (!turn || conf.ack_requested_at < turn.startedAt);
      if (!askedBefore || !input.acknowledge_over_limit) {
        await tx`update confirmations set ack_requested_at = coalesce(ack_requested_at, now()) where id=${conf.id}`;
        return fail('SECOND_CONFIRMATION_REQUIRED', `${reasons.join(' ')} Ask the user once more. If they say yes again, retry with acknowledge_over_limit=true.`, { reasons, total });
      }
    }

    const id = `TWG-${randomBytes(4).toString('hex').toUpperCase()}`;
    const view = cartView(ctx, c, lines, restaurant);
    await tx`insert into orders (id, user_id, confirmation_id, restaurant_id, items, total, address, eta_minutes, status)
      values (${id}, ${user.id}, ${conf.id}, ${restaurant.id}, ${tx.json(view.items as never)}, ${total}, ${user.address}, ${view.eta_minutes}, 'PLACED')`;
    await tx`insert into order_events (order_id, status, at) select id, 'PLACED', placed_at from orders where id=${id}`;
    await tx`delete from cart_items where user_id=${user.id}`;
    await forgetIfEmpty(tx, user.id);
    await tx`update groups set closed=true, order_id=${id} where user_id=${user.id} and not closed`;
    return { order: id };
  });
  if ('error' in result) throw result.error;
  return trackOrder(ctx, result.order);
}

/** The preview the user is currently looking at, if it is still usable. */
export async function pendingConfirmation(user: User) {
  const sql = await db();
  const [row] = await sql`
    select c.id, c.total, c.ack_requested_at is not null as asked_again from confirmations c
    where c.user_id=${user.id} and not c.superseded and c.expires_at > now()
      and not exists (select 1 from orders o where o.confirmation_id = c.id)
    order by c.created_at desc limit 1`;
  return row ? { confirmation_id: row.id as string, total: row.total as number, asked_again: row.asked_again as boolean } : null;
}

// --------------------------------------------------------------------- orders

type OrderRow = {
  id: string; restaurant_id: string; restaurant_name: string; items: ReturnType<typeof cartView>['items']; total: number;
  address: string; eta_minutes: number; status: OrderStatus; placed_at: Date; elapsed: number;
};

/**
 * The simulator. Stages depend only on time since the order was placed, so the result is the same
 * on any server instance and needs no background worker. Reaching a stage is saved as an event.
 */
async function advance(tx: Tx, userId: string, orderId: string): Promise<OrderRow> {
  const [o] = await tx<OrderRow[]>`
    select o.*, r.name as restaurant_name, extract(epoch from now() - o.placed_at)::float8 as elapsed
    from orders o join restaurants r on r.id = o.restaurant_id where o.id=${orderId} and o.user_id=${userId} for update of o`;
  if (!o) throw new AppError('ORDER_NOT_FOUND', `You have no order with the id ${orderId}.`, 404);
  if (isFinal(o.status)) return o;
  const due = stagesDue(o.elapsed);
  for (const s of due) {
    await tx`insert into order_events (order_id, status, at) values (${o.id}, ${s}, ${o.placed_at}::timestamptz + ${STAGE_AT_SECONDS[s]} * interval '1 second') on conflict do nothing`;
  }
  const status = due.at(-1)!;
  if (status !== o.status) await tx`update orders set status=${status} where id=${o.id}`;
  return { ...o, status };
}

async function orderView(tx: Tx, o: OrderRow) {
  const events = await tx<{ status: OrderStatus; at: Date }[]>`select status, at from order_events where order_id=${o.id} order by at`;
  const progress = Math.min(1, o.elapsed / STAGE_AT_SECONDS.DELIVERED);
  return {
    order_id: o.id, status: o.status, restaurant: { restaurant_id: o.restaurant_id, name: o.restaurant_name },
    items: o.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, unit_price: i.unit_price })),
    total: o.total, currency: 'INR' as const, deliver_to: o.address,
    placed_at: o.placed_at.toISOString(), eta_minutes: o.eta_minutes,
    minutes_left: isFinal(o.status) ? 0 : Math.max(1, Math.ceil(o.eta_minutes * (1 - progress))),
    can_cancel: canCancel(o.status),
    history: events.map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}

export async function trackOrder(ctx: Ctx, orderId?: string) {
  const sql = await db();
  let id = orderId?.trim();
  if (!id) {
    const [latest] = await sql`select id from orders where user_id=${ctx.user.id} order by placed_at desc limit 1`;
    if (!latest) throw new AppError('NO_ORDERS', 'You have not placed an order yet.', 404);
    id = latest.id as string;
  }
  return sql.begin(async (raw) => {
    const tx = raw as unknown as Tx;
    return orderView(tx, await advance(tx, ctx.user.id, id));
  });
}

export async function cancelOrder(ctx: Ctx, orderId: string) {
  const sql = await db();
  return sql.begin(async (raw) => {
    const tx = raw as unknown as Tx;
    await lockCart(tx, ctx);
    const o = await advance(tx, ctx.user.id, orderId.trim());
    if (o.status === 'CANCELLED') return orderView(tx, o);
    if (!canCancel(o.status)) throw new AppError('TOO_LATE_TO_CANCEL', `The order is ${o.status.toLowerCase().replaceAll('_', ' ')}, so it can no longer be cancelled.`, 409);
    await tx`update orders set status='CANCELLED' where id=${o.id}`;
    await tx`insert into order_events (order_id, status, at) values (${o.id}, 'CANCELLED', now())`;
    return orderView(tx, { ...o, status: 'CANCELLED' });
  });
}

export async function listOrders(ctx: Ctx) {
  const sql = await db();
  const rows = await sql`select id from orders where user_id=${ctx.user.id} order by placed_at desc limit 10`;
  return Promise.all(rows.map((r) => trackOrder(ctx, r.id)));
}

/** Remembers which chat messages were stopped, because an earlier one may still be running when the next is stopped. It waits for a change to the cart that is being saved at this moment, so what the page reads afterwards is final. */
export async function stopChat(userId: string, run: string) {
  const sql = await db();
  await sql`insert into carts (user_id, stops) values (${userId}, ${[run]}) on conflict (user_id) do update set stops = (excluded.stops || carts.stops)[1:20]`;
}

/** Orders of the last ten minutes, the newest first, also those that are cancelled or delivered. Usually none, so this is one quick query per chat message. */
export async function recentOrders(user: User) {
  const sql = await db();
  const rows = await sql`select id from orders where user_id=${user.id} and placed_at > now() - interval '10 minutes' order by placed_at desc limit 20`;
  return Promise.all(rows.map((r) => trackOrder({ user }, r.id)));
}

/** Preference memory: the dishes this person really ordered most, for "my usual". */
export async function usualDishes(user: User) {
  const sql = await db();
  const rows = await sql`
    select i->>'dish_id' as dish_id, i->>'name' as name, r.name as restaurant, sum((i->>'quantity')::int)::int as times
    from orders o join restaurants r on r.id = o.restaurant_id, jsonb_array_elements(o.items) i
    where o.user_id=${user.id} and o.status <> 'CANCELLED' group by 1,2,3 order by times desc, max(o.placed_at) desc limit 3`;
  return rows.map((r) => ({ dish_id: r.dish_id as string, name: r.name as string, restaurant: r.restaurant as string, times: r.times as number }));
}

export type { Diet };
