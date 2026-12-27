/**
 * Basic mode: a small rule-based agent for when no free model is available.
 * It uses the same MCP tools and the same server-side rules as the LLM agent.
 */
import { isAffirmative, statedConstraints, withoutLimits } from './domain';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export type History = { role: 'user' | 'assistant'; text: string }[];

const NUMBER: Record<string, number> = { zero: 0, one: 1, a: 1, ek: 1, two: 2, do: 2, couple: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };
const DISHES = 'biryani dosa idli vada upma paneer dal thali noodle manchurian rice chikki jamun rasmalai brownie custard salad khichdi chaat puri bhaji pav bhel dabeli paratha bhature roll prawn crab fish chicken mutton egg rogan kung pao schezwan chilli lemon jeera millet quinoa sprout'.split(' ');
const CUISINES: [RegExp, string][] = [
  [/\bchinese\b/i, 'Chinese'], [/\bdesserts?\b|\bsweets?\b|\bmeetha\b/i, 'Desserts'], [/\bsouth indian\b/i, 'South Indian'],
  [/\bnorth indian\b/i, 'North Indian'], [/\bstreet food\b|\bsnacks?\b/i, 'Street Food'], [/\bhealthy\b/i, 'Healthy'], [/\bseafood\b/i, 'Seafood'],
];

/** "dosa, no peanuts" asks for a dosa, not for peanuts. */
const dropAvoided = (t: string) => withoutLimits(t).replace(/\b(?:no|without|avoid)\s+(?:any\s+)?[a-z]+/g, ' ').replace(/\b[a-z]+[- ]free\b/g, ' ').replace(/\b[a-z]+ (?:nahi|nahin|mat)\b/g, ' ');

const isDishWord = (w: string) => DISHES.includes(w) || DISHES.includes(w.replace(/s$/, ''));

/** The dishes a request names, as phrases: "chicken biryani and two dosas" gives ["chicken","biryani"] and ["dosa"]. */
export function askedDishes(text: string): string[][] {
  const phrases: string[][] = [[]];
  for (const w of dropAvoided(text.toLowerCase()).split(/[^a-z]+/)) {
    if (isDishWord(w)) phrases.at(-1)!.push(DISHES.includes(w) ? w : w.replace(/s$/, ''));
    else phrases.push([]);
  }
  return phrases.filter((p) => p.length);
}

export function parseRequest(text: string) {
  const t = text.toLowerCase();
  const max_price = Number(t.match(/(?:under|below|less than|within|max|upto|up to|se kam)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/)?.[1] ?? t.match(/(\d{2,5})\s*(?:rupees?\s*)?(?:se kam|ke andar)/)?.[1]) || undefined;
  const max_eta_minutes = Number(t.match(/(\d{1,3})\s*(?:min|minutes)\b/)?.[1]) || undefined;
  const people = t.match(/\bfor (two|three|four|five|six|\d{1,2})\b(?!\s*(?:rs|rupees|min))/)?.[1];
  const count = t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|dozen)\s+(?!min|rupee|rs)([a-z]+)/)?.[1];
  const n = (w?: string) => (w ? NUMBER[w] ?? Number(w) : undefined);
  const withoutAvoided = dropAvoided(t);
  const query = withoutAvoided.split(/[^a-z]+/).filter(isDishWord).join(' ');
  return {
    query: query || undefined, cuisine: CUISINES.find(([re]) => re.test(withoutAvoided))?.[1], max_price, max_eta_minutes,
    min_spice: /\bspicy\b|\bteekha\b|\bmirch|\bhot\b/.test(t) && !/less spicy|not (?:too )?spicy/.test(t) ? 3 : undefined,
    max_spice: /\bmild\b|less spicy|not (?:too )?spicy|\blight\b/.test(t) ? 2 : undefined,
    quantity: n(people) ?? n(count) ?? 1,
  };
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export function previewText(p: any) {
  const lines = p.items.map((i: any) => `- ${i.quantity} × ${i.name}, ${rupees(i.line_total)}`).join('\n');
  const warn = [...(p.second_confirmation_reasons ?? []), ...(p.warnings ?? []).filter((w: string) => !w.includes('budget'))].join(' ');
  return `Here's your order from **${p.restaurant.name}**:\n\n${lines}\n\n**Total ${rupees(p.total)}**, about ${p.eta_minutes} minutes to ${p.deliver_to}.${warn ? `\n\n${warn}` : ''}\n\nShall I place it? Reply **yes** to confirm.`;
}

/** Previews the cart as it is now. A dish that no longer fits the profile is taken out first. */
async function preview(call: Call): Promise<string> {
  let notes = '';
  for (;;) {
    const p = await call('preview_order', {});
    if (!p.error) return notes + previewText(p);
    if (p.error.code !== 'CART_UNSAFE' || !p.error.dish_id) return notes + p.error.message;
    const name = (await call('view_cart', {})).items?.find((l: any) => l.dish_id === p.error.dish_id)?.name ?? 'a dish';
    const cart = await call('add_to_cart', { dish_id: p.error.dish_id, quantity: 0, mode: 'set' });
    if (cart.error) return p.error.message;
    notes += `I took **${name}** out of your cart because it doesn’t fit your diet or allergies.\n\n`;
    if (!cart.items?.length) return `${notes}Your cart is empty now. What would you like instead?`;
  }
}

const STALE = ['CART_CHANGED', 'CART_UNSAFE', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_REPLACED'];

const wantsAMeal = (text: string) => {
  const stated = statedConstraints([text]);
  return /\b(lunch|dinner|breakfast|meal|food|khana)\b/i.test(text) && Boolean(parseRequest(text).max_price || stated.diet || stated.allergens?.length || /\bjain\b/i.test(text));
};

/** "Does the dal have nuts?" wants an answer. "Do you have dal?" and "what's good for dinner?" want food. */
export const isQuestion = (text: string) => (/^\s*(?:is|are|was|were|does|do|did|has|why|how|when|who)\b/i.test(text) && !/^\s*(?:(?:is|are) there|do (?:you|u)|how about)\b/i.test(text))
  || (/^\s*(?:what|which)\b/i.test(text) && !/\b(?:suggest|recommend|good|best|eat|have|order|get|options?)\b/i.test(text));

/** True when a request gives us something to search for, so no question is needed. */
export function hasDetail(text: string) {
  if (isQuestion(text)) return false;
  const f = parseRequest(text);
  return Boolean(f.query || f.cuisine || f.min_spice || f.max_spice || wantsAMeal(text) || /from [A-Z][\w' ]+? \d{1,3}\b/.test(text));
}

export async function basicReply(history: History, call: Call): Promise<string> {
  const text = history.at(-1)!.text.trim();
  const lastReply = history.slice(0, -1).findLast((m) => m.role === 'assistant')?.text ?? '';
  const t = text.toLowerCase();
  const cart = await call('view_cart', {});
  const last = cart.items?.at(-1);

  if (isAffirmative(text) && last) {
    const state = await call('__pending_confirmation', {});
    if (!state.confirmation_id) return preview(call);
    const order = await call('place_order', { confirmation_id: state.confirmation_id, acknowledge_over_limit: state.asked_again || undefined });
    if (order.error?.code === 'SECOND_CONFIRMATION_REQUIRED') return `Just checking again: ${order.error.reasons.join(' ')} Do you still want to order? Reply **yes** to go ahead.`;
    if (STALE.includes(order.error?.code)) return `Your cart or profile changed since I showed you the order, so please check it again.\n\n${await preview(call)}`;
    if (order.error) return `I couldn't place it. ${order.error.message}`;
    return `Order **${order.order_id}** is placed with ${order.restaurant.name}. It should arrive in about ${order.eta_minutes} minutes.`;
  }
  // "Yes" to the alternative we suggested in the last reply.
  const offer = lastReply.match(/closest safe option is \*\*(.+?)\*\* from \*\*(.+?)\*\*/);
  if (offer && !last && isAffirmative(text)) {
    const asked = history.slice(0, -1).findLast((m) => m.role === 'user')?.text ?? '';
    const again = await call('search_restaurants', { query: `${offer[1]} ${offer[2]}`, limit: 1 });
    const dish = again.restaurants?.[0]?.matching_dishes.find((d: any) => d.name === offer[1]);
    if (dish) {
      const added = await call('add_to_cart', { dish_id: dish.dish_id, quantity: parseRequest(asked).quantity });
      return added.error ? added.error.message : await preview(call);
    }
  }
  if (/\b(track|where is|where's|status|kahan|when (?:will|is))\b/.test(t)) {
    const o = await call('track_order', {});
    return o.error ? o.error.message : `Order **${o.order_id}** from ${o.restaurant.name} is ${o.status.toLowerCase().replaceAll('_', ' ')}. About ${o.minutes_left} minutes left.`;
  }
  if (/\bcancel\b/.test(t) && /order/.test(t)) {
    if (/\b(?:don'?t|don’t|do not|not|never|how|can i|could i|what|if|why|mat|nahi|nahin)\b/.test(t)) return 'I haven’t cancelled anything. To cancel, say **cancel my order**. You can do that until the restaurant starts cooking.';
    const o = await call('track_order', {});
    if (o.error) return o.error.message;
    const c = await call('cancel_order', { order_id: o.order_id });
    return c.error ? c.error.message : `Order **${c.order_id}** is cancelled.`;
  }

  if (isQuestion(text)) {
    const query = parseRequest(text).query;
    const about = cart.items?.find((l: any) => query?.split(' ').some((w) => l.name.toLowerCase().includes(w.replace(/s$/, ''))))
      ?? (query ? (await call('search_restaurants', { query, limit: 1 })).restaurants?.[0]?.matching_dishes[0] : last);
    if (!about) return 'I can’t answer that in basic mode. I can find dishes, change your cart, place an order after your yes, and track it.';
    const kind = { veg: 'vegetarian', egg: 'made with egg', nonveg: 'non-vegetarian' }[about.veg_type as string];
    return `**${about.name}** costs ${rupees(about.unit_price ?? about.price)}, is ${kind}, and has spice level ${about.spice_level} of 5. ${about.allergens.length ? `The menu says it contains ${about.allergens.join(', ').replaceAll('_', ' ')}.` : 'The menu lists no allergens for it.'} I haven’t changed your cart.`;
  }

  const make = t.match(/\bmake (?:it|that) (\d{1,2}|[a-z]+)\b/)?.[1];
  const count = make && (NUMBER[make] ?? (/^\d+$/.test(make) ? Number(make) : undefined));
  if (make && !last) return 'Make what two? Your cart is empty. Which dish would you like?';
  if (/\b(?:remove|delete|take out|hata|hatao)\b/.test(t) || count === 0) {
    if (!last) return 'Your cart is already empty.';
    const said = t.split(/[^a-z]+/).filter((w) => w.length > 2).map((w) => w.replace(/s$/, ''));
    const all = /\b(?:everything|all|cart|sab)\b/.test(t);
    const named = cart.items.filter((l: any) => l.name.toLowerCase().split(/[^a-z]+/).some((w: string) => w.length > 2 && said.includes(w.replace(/s$/, ''))));
    const gone = all ? cart.items : named.length ? named : count === 0 || /\b(?:it|that|this)\b/.test(t) ? [last] : [];
    if (!gone.length) return 'That isn’t in your cart, so I haven’t changed anything.';
    for (const l of gone) await call('add_to_cart', { dish_id: l.dish_id, quantity: 0, mode: 'set' });
    const names = gone.map((l: any) => l.name).join(' and ');
    return gone.length === cart.items.length ? `I removed ${names}. Your cart is empty now.` : `I removed ${names}.\n\n${await preview(call)}`;
  }
  if (make && count !== undefined) {
    const added = await call('add_to_cart', { dish_id: last.dish_id, quantity: count, mode: 'set' });
    return added.error ? added.error.message : await preview(call);
  }
  if (make && !parseRequest(text).query && !parseRequest(text).cuisine) return 'I can change the dish or how many you get, but not how it is cooked. Which dish would you like instead?';

  const f = parseRequest(text);
  const swap = /\b(swap|instead|replace|change)\b/.test(t) && last;
  const stated = statedConstraints([text]);
  if (swap && !hasDetail(text)) return 'Which dish would you like instead? You can also give me a cuisine or a budget.';
  const limits = [...(stated.allergens ?? []).map((a) => `no ${a.replace('_', ' ')}`), ...(stated.diet ? [`${stated.diet} food only`] : [])].join(', ');
  // A new allergy or diet can make the cart unsafe, so check it now and not after the yes.
  if (limits && !hasDetail(text) && !swap) {
    const next = last ? await preview(call) : 'What are you in the mood for?';
    return next.includes('as asked for this cart') ? next : `Noted: ${limits}.\n\n${next}`;
  }
  const wantsMeal = wantsAMeal(text);
  const named = text.match(/from ([A-Z][\w' ]+? \d{1,3})\b/)?.[1];
  if (!hasDetail(text) && !swap) {
    if (last && /\bcheck ?out\b/.test(t)) return preview(call);
    return lastReply.includes('?') && last ? 'Reply **yes** to place the order, or tell me what to change.' : 'What are you in the mood for? You can name a dish, a cuisine, or a budget, such as "paneer biryani under ₹300".';
  }

  const { quantity, ...filters } = f;
  // "for two under ₹600" limits the whole order, not each plate.
  if (filters.max_price && quantity > 1 && !/\b(?:each|per (?:person|head|plate))\b/.test(t)) filters.max_price = Math.floor(filters.max_price / quantity);
  const found = await call('search_restaurants', { ...filters, query: named ?? filters.query, limit: wantsMeal ? 20 : 5 });
  if (found.error) return found.error.message;
  const options = (found.restaurants ?? []).flatMap((r: any) => r.matching_dishes.map((d: any) => ({ ...d, r }))).filter((d: any) => !swap || d.dish_id !== last.dish_id);
  // Nobody means a dessert when they ask for lunch or dinner, unless they say so.
  if (wantsMeal && !f.cuisine && !f.query) options.sort((a: any, b: any) => Number(a.r.cuisine === 'Desserts') - Number(b.r.cuisine === 'Desserts'));
  const why = found.excluded_for_safety;
  if (options.length && found.match === 'partial') {
    const d = options[0];
    return `I couldn't find ${filters.query ?? 'that'} in ${found.city}. The closest safe option is **${d.name}** from **${d.r.name}** for ${rupees(d.price)}, about ${d.eta_minutes} minutes away. Would you like that instead?`;
  }
  if (!options.length) {
    const reason = why.examples?.[0];
    return `I couldn't find a safe match${reason ? `: ${reason.dish} ${reason.reason}` : ''}. Would you like something else, such as a different dish or a higher budget?`;
  }
  const pick = options[0];
  if (swap) await call('add_to_cart', { dish_id: last.dish_id, quantity: 0, mode: 'set' });
  const added = await call('add_to_cart', { dish_id: pick.dish_id, quantity, mode: 'set', replace_cart: true });
  if (added.error) return added.error.message;
  const skipped = why.allergen ? `I left out ${why.allergen} dish${why.allergen > 1 ? 'es' : ''} because of your allergies.\n\n` : '';
  return skipped + await preview(call);
}
