/**
 * Basic mode: a small rule-based agent for when no free model is available.
 * It uses the same MCP tools and the same server-side rules as the LLM agent.
 *
 * lib/read.ts works out what a message says. This file decides what to do about it, and keeps to three rules:
 * a question or a "don't" never changes the cart, every change to the cart is said out loud, and anything unclear changes nothing.
 */
import { isAffirmative, MAX_QUANTITY, statedConstraints } from './domain';
import { baseName, FROM, nameWords, read, type Named, type Reading } from './read';

export { askedDishes } from './read';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export type History = { role: 'user' | 'assistant'; text: string }[];

const CUISINES: [RegExp, string][] = [
  [/\bchinese\b/i, 'Chinese'], [/\bdesserts?\b|\bsweets?\b|\bmeetha\b/i, 'Desserts'], [/\bsouth indian\b/i, 'South Indian'],
  [/\bnorth indian\b/i, 'North Indian'], [/\bstreet food\b|\bsnacks?\b/i, 'Street Food'], [/\bhealthy\b/i, 'Healthy'], [/\bseafood\b/i, 'Seafood'],
];

/** What to search for. `reading` carries the rest: several dishes, changes and quantities. */
export function parseRequest(text: string, r: Reading = read(text)) {
  const wanted = r.dishes.filter((d) => d.act === 'want' || d.act === 'add');
  const t = text.toLowerCase();
  const plain = r.t.replace(/\b(?:no|not|without|avoid|skip)(?: any)? [a-z]+/g, ' ').replace(/\b[a-z]+ (?:nahi|nahin|mat)\b/g, ' ');
  const plates = Number(r.t.match(/\b(\d{1,3}) (?:plates? (?:of )?)?(?:desserts?|sweets?|snacks?|meals?|lunch(?:es)?|dinners?|breakfasts?|starters?)\b/)?.[1]) || undefined;
  return {
    query: wanted.map((d) => d.name).join(' ') || undefined, cuisine: CUISINES.find(([re]) => re.test(plain))?.[1], max_price: r.max_price, max_eta_minutes: r.max_eta_minutes,
    min_spice: /\bspicy\b|\bteekha\b|\bmirch|\bhot\b/.test(t) && !/less spicy|not (?:too )?spicy/.test(t) ? 3 : undefined,
    max_spice: /\bmild\b|less spicy|not (?:too )?spicy|\blight\b|\bhalka\b/.test(t) ? 2 : undefined,
    quantity: wanted[0]?.n ?? r.people ?? plates ?? 1,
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

const withoutGreeting = (text: string) => text.replace(/^(?:(?:ok|okay|hey|hi|hello|and|so|but|btw|by the way|genie|please|pls|hmm|wait|no wait|yaar|bhai|arre|acha|accha)\b[\s,]*)+/i, '');
/** "Does the dal have nuts?" wants an answer. "Do you have dal?" and "what's good for dinner?" want food. */
export const isQuestion = (text: string) => asks(withoutGreeting(text));
const asks = (text: string) => (/^\s*(?:is|are|was|were|does|do (?:they|we|i|the|these|those|it|any)|did|has|why|how|when|who)\b/i.test(text) && !/^\s*(?:(?:is|are) there|how about)\b/i.test(text))
  || (/^\s*(?:what|which)\b/i.test(text) && !/\b(?:suggest|recommend|good|best|eat|have|order|get|options?)\b/i.test(text));

/** True when a request gives us something to search for, so no question is needed. */
export function hasDetail(text: string) {
  if (isQuestion(text)) return false;
  const f = parseRequest(text);
  return Boolean(f.query || f.cuisine || f.min_spice || f.max_spice || wantsAMeal(text) || FROM.test(text));
}

/** With a full cart, anything asked as a question is one. "Can you add a brownie?" is a polite request. */
const POLITE = /^(?:can|could|will|would) (?:you|i|we|u)\b(?: please| pls)? (?:add|get|have|make|order|change|remove|swap|replace|give|send|take|cancel|clear|empty|put|increase|reduce|show|find)\b/i;
const isAsking = (text: string) => {
  const t = withoutGreeting(text);
  return !POLITE.test(t) && (asks(t) || /^(?:is|are|do (?:you|u|they|we|i|the|it)|does|will|would|can|could|should|shall|may|how about|what about|kya|any)\b/i.test(t) || /\bhai kya\b|\bkya hai\b|\bkitn[aei]\b|\bkab\b|\?/i.test(t));
};

// ------------------------------------------------------------------ the cart

type Line = { dish_id: string; name: string; quantity: number; unit_price: number; spice_level: number; veg_type: string; allergens: string[] };
type Dish = { dish_id: string; name: string; price: number; spice_level: number; rating: number; veg_type: string; allergens: string[]; eta_minutes: number };
type Pick = { dish: Dish; quantity: number; more?: boolean };
type Filters = Omit<ReturnType<typeof parseRequest>, 'quantity' | 'query'>;

const listed = (items: { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
const title = (name: string) => name.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const has = (name: string, words: string[]) => { const n = nameWords(name); return words.every((w) => n.includes(w)); };
const NEGATIVE = /\b(?:don't|dont|do not|didn't|not|never|mat|nahi|nahin|nhi|no need|nothing|without)\b/;
/** True when the message says this and does not negate it in the same part of the sentence: "not too expensive" is no request for something cheaper. */
const says = (re: RegExp) => (t: string) => t.split(/[,.!?;]| but /).some((part) => {
  const m = part.match(re);
  return Boolean(m) && !NEGATIVE.test(part.slice(0, m!.index!)) && !/^[a-z ]{0,8}\b(?:nahi|nahin|nhi|mat)\b/.test(part.slice(m!.index! + m![0].length));
});

/** Says what happened to the dishes that were already in the cart. New dishes are in the order that follows. */
function changes(before: Line[], now: Line[], reply: string) {
  const gone = before.filter((b) => !now.some((n) => n.dish_id === b.dish_id) && !reply.includes(`I took **${b.name}**`));
  const fresh = now.filter((n) => !before.some((b) => b.dish_id === n.dish_id));
  const notes = before.flatMap((b) => {
    const n = now.find((x) => x.dish_id === b.dish_id);
    return n && n.quantity !== b.quantity ? [`I changed **${b.name}** from ${b.quantity} to ${n.quantity}.`] : [];
  });
  if (gone.length && fresh.length) notes.unshift(`I swapped **${gone.map((g) => g.name).join('**, **')}** for ${fresh.map((n) => `${gone.some((g) => g.name === n.name) ? 'a different ' : ''}**${n.name}**`).join(', ')}.`);
  else if (gone.length) notes.unshift(`I removed ${listed(gone)}.${now.length ? '' : ' Your cart is empty now.'}`);
  return notes.join(' ');
}

export async function basicReply(history: History, call: Call): Promise<string> {
  const cart = await call('view_cart', {});
  const reply = await respond(history, call, cart);
  if (reply.startsWith('Order **')) return reply;
  const note = changes(cart.items ?? [], (await call('__cart', {})).items ?? [], reply);
  return note ? `${note}${reply ? `\n\n${reply}` : ''}` : reply;
}

// ------------------------------------------------------------ what was asked

const REPLACE = /replace it with (.+) from \*\*(.+?)\*\*\?/;
const LISTED = 'Which one would you like?';
const OFFER = /(?:closest safe option is|Would you like) \*\*(.+?)\*\* from \*\*(.+?)\*\*/;
const LIMIT = /Would you like \d+\? Say \*\*(.+?)\*\*/;
const HOW_MANY = 'How many of each?';

/** A yes to a dish we offered. It cannot place an order, so it may be put more freely than a yes to the order. */
const TAKE = new Set(('yes yess yep yeah yup y ya haan haa han ha ok okay okk sure go ahead do it that this one the it please pls plz thanks thank you ji theek thik hai add replace swap want like take get give have me i ill would will '
  + "i'll i'd let's lets wahi chalo chalega de dedo do kar kardo karo order place confirm fine good great perfect cool works for us hmm instead then so and my is same bhej bhejo mangwa mangwao done sounds with proceed cart alright").split(' '));
const takesIt = (t: string) => {
  const words = t.replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean);
  return words.length > 0 && words.every((w) => TAKE.has(w)) && !/^(?:is|do you|will)\b/.test(t)
    && /\b(?:yes+|yep|yeah|yup|y|ya|haan?|haa|ok+|okay|sure|go ahead|do it|add|replace|swap|want|like|take|wahi|chalega|perfect|great|theek|thik|done|that|confirm|order)\b/.test(t);
};
const CHEAPEST = says(/\b(?:cheapest|sabse (?:sasta|saste|kam))\b/);
const CHEAPER = says(/\b(?:cheaper|less expensive|too (?:expensive|costly|much)|costly|mehnga|sasta|saste|cheapest)\b/);
const MILDER = says(/\b(?:less spicy|milder|too spicy|not so spicy|kam (?:teekha|mirch|spicy))\b/);
const HOTTER = says(/\b(?:spicier|more spicy|(?:aur|zyada) teekha)\b/);
const FASTER = says(/\b(?:faster|quicker|sooner|fastest)\b/);
const OTHER = says(/\b(?:(?:something|anything) (?:else|different)|other options?|(?:another|different) (?:option|dish|one)|show me (?:another|more|other)|what else|kuch aur|koi aur|kuch dusra|not this(?: one)?|1 more (?:option|dish))\b/);
const NO_MORE = /\bno changes?\b|\bnothing (?:else|more)\b|\bthat'?s (?:all|it)\b|\bthats (?:all|it)\b|\bbas\b(?! ?\d)|(?:don't|dont|do not|no) (?:want|need)[a-z ]* (?:else|more)\b|\bkuch (?:aur )?nahi\b|\baur (?:kuch )?nahi\b/;
const STOP = /\bnever ?mind\b|\bforget (?:it|that|about it)\b|\bnot now\b|\brehne d[oe]\b|\bleave it\b|\bdrop it\b|(?:don't|dont|do not) (?:order|place|want)|\b(?:nahi|nahin) (?:chahiye|karna)\b|\border mat\b|\bmat karo\b/;
const CLEAR = says(/\b(?:clear|empty|reset)\b.*\bcart\b|\bstart (?:over|again|fresh)\b|\bcart khali\b|\bcancel (?:all|everything|it all|it|this|that|the cart|sab)\b|\b(?:remove|delete) (?:all|everything|sab)\b|\bsab (?:hata|cancel|nikal)/);
const REMOVE = says(/\b(?:remove|delete|take out|hata|hatao|nikal|nikalo)\b/);
const CANCEL = says(/\bcancel\b/);
const CHANGE = says(/\b(swap|instead|replace|change)\b/);
const THANKS = /^(?:(?:ok|okay|great|cool|nice|perfect) )*(?:thanks|thank you|thx|shukriya|dhanyavad)\b/;
const FIRST = /\b(?:first|1st|pehla|pehle|second|2nd|dusra|third|3rd|teesra) (?:it|1|one|option|wala|wali|dish)?/;

async function respond(history: History, call: Call, cart: any): Promise<string> {
  const text = history.at(-1)!.text.trim();
  const before = history.slice(0, -1);
  const lastReply = before.findLast((m) => m.role === 'assistant')?.text ?? '';
  const items: Line[] = cart.items ?? [];
  const last = items.at(-1);
  const r = read(text);
  const t = r.t;
  const f = parseRequest(text, r);
  const { quantity: _, query: __, ...filters } = f;
  const wanted = r.dishes.filter((d) => d.act === 'want' || d.act === 'add');
  const restaurant = text.match(FROM)?.[1];
  const waiting = last ? `Your order of ${rupees(cart.total)} is still waiting. Reply **yes** to place it, or tell me what to change.` : '';
  const then = waiting && `\n\n${waiting}`;

  // ---------------------------------------------------------------- helpers

  const tooMany = (name: string) => `One order can have up to ${MAX_QUANTITY} of a dish. Would you like ${MAX_QUANTITY}? Say **${MAX_QUANTITY} ${baseName(name).toLowerCase()}**.`;
  /** Puts dishes from one restaurant in the cart. `replace` empties a cart from another restaurant, so the user must have agreed to that. */
  const put = async (picks: Pick[], replace = false) => {
    for (const [i, p] of picks.entries()) {
      const added = await call('add_to_cart', { dish_id: p.dish.dish_id, quantity: p.quantity, mode: p.more ? 'add' : 'set', replace_cart: (replace && i === 0) || undefined });
      if (added.error) return added.error.message as string;
    }
    return '';
  };
  const remove = async (lines: Line[]) => { for (const l of lines) await call('add_to_cart', { dish_id: l.dish_id, quantity: 0, mode: 'set' }); };
  const show = async (note = '') => [note, await preview(call)].filter(Boolean).join('\n\n');
  const find = async (name: string, place: string) =>
    (await call('search_restaurants', { query: `${name} ${place}`, limit: 1 })).restaurants?.[0]?.matching_dishes.find((d: any) => d.name === name) as Dish | undefined;
  /** "for two under ₹600" limits the whole order, not each plate. */
  const perPlate = (want: Filters, said: string, plates: number): Filters => (want.max_price && plates > 1 && !/\b(?:each|per (?:person|head|plate))\b/i.test(said)
    ? { ...want, max_price: Math.floor(want.max_price / plates) } : want);
  const search = async (query: string | undefined, want: Filters, limit = 5) => {
    const found = await call('search_restaurants', { ...want, query: [query, restaurant].filter(Boolean).join(' ') || undefined, limit, veg_only: r.kind === 'veg' || undefined });
    const options = (found.restaurants ?? []).flatMap((p: any) => p.matching_dishes.map((d: any) => ({ ...d, r: p }))) as (Dish & { r: any })[];
    return { found, options: r.kind === 'nonveg' ? options.filter((d) => d.veg_type === 'nonveg') : options };
  };
  // Nobody means a dessert when they ask for lunch, or for something cheaper than a dal, unless they say so.
  const mealsFirst = (a: any, b: any) => Number(a.r.cuisine === 'Desserts') - Number(b.r.cuisine === 'Desserts');
  let menu: any;
  /** Dishes from the restaurant the cart is already from, so nothing has to be dropped. */
  const fromHere = async (words: string[], want: Filters = {} as Filters) => {
    if (!cart.restaurant || want.max_eta_minutes) return [];
    menu ??= await call('get_menu', { restaurant_id: cart.restaurant.restaurant_id });
    if (menu.error || !menu.restaurant.is_open || (want.cuisine && want.cuisine !== menu.restaurant.cuisine)) return [];
    return (menu.dishes as (Dish & { safe_for_you: boolean })[]).filter((d) => d.safe_for_you && has(d.name, words) && !items.some((i) => i.dish_id === d.dish_id)
      && (!r.kind || (r.kind === 'veg' ? d.veg_type === 'veg' : d.veg_type === 'nonveg'))
      && d.price <= (want.max_price ?? Infinity) && d.spice_level >= (want.min_spice ?? 0) && d.spice_level <= (want.max_spice ?? 5))
      .sort((a, b) => b.rating - a.rating).map((d) => ({ ...d, r: menu.restaurant }));
  };
  const lineFor = (d: Named) => items.findLast((l) => has(l.name, d.words));
  const offerText = (d: any, instead = '') => `${instead}The closest safe option is **${d.name}** from **${d.r.name}** for ${rupees(d.price)}, about ${d.eta_minutes} minutes away. Would you like that instead?`;
  const none = async (found: any, names: string[]) => {
    const reason = found.excluded_for_safety?.examples?.[0];
    const said = `I couldn't find ${names.length ? `${names.map((n) => `**${title(n)}**`).join(' or ')} in ${found.city}` : 'a safe match'}${f.max_price ? ` for ${rupees(f.max_price)}` : ''}${reason ? `: ${reason.dish} ${reason.reason}` : ''}.`;
    if (last) return `${said} Your cart still has ${listed(items)}. You can name another dish.`;
    const ideas = await suggest();
    return ideas.includes(LISTED) ? `${said}\n\n${ideas}` : `${said} Would you like something else, such as a different dish or a higher budget?`;
  };
  const askReplace = (picks: Pick[], place: string) =>
    `Your cart has ${listed(items)} from **${cart.restaurant.name}**, and one order can only come from one restaurant. Should I replace it with ${and(picks.map((p) => `**${p.quantity} × ${p.dish.name}**`))} from **${place}**?`;

  /** The earlier message that asked for food, for "something cheaper" and for how many when an offer is accepted. */
  const request = before.findLast((m) => m.role === 'user' && hasDetail(m.text) && !tweaks(read(m.text).t));
  const asked = request ? read(request.text) : undefined;
  const askedFor = asked?.dishes.find((d) => d.act !== 'drop');
  const offer = lastReply.match(OFFER);
  const swapAll = lastReply.match(REPLACE);

  // --------------------------------------------- the answer to our question
  // A yes here is about the dish we named, never about the order before it.

  /** "Yes, spicy is fine for me" and "yes replace it with the gulab jamun" both accept what we named. */
  const agrees = (names: string) => (takesIt(t) || (/^(?:yes|yeah|yep|haan?|sure)\b/.test(t) && !NEGATIVE.test(t) && !/\bbut\b/.test(t) && !r.count && !tweaks(t)) || (CHANGE(t) && wanted.length > 0))
    && wanted.every((d) => d.words.every((w) => nameWords(names).includes(w)));
  if (swapAll && (agrees(swapAll[1]) || (r.count && !NEGATIVE.test(t)))) {
    const picks: Pick[] = [];
    for (const m of swapAll[1].matchAll(/\*\*(\d+) × (.+?)\*\*/g)) {
      const dish = await find(m[2], swapAll[2]);
      if (!dish) return `**${m[2]}** isn’t available any more, so I kept your cart.${then}`;
      picks.push({ dish, quantity: r.count?.n || Number(m[1]) });
    }
    return (await put(picks, true)) || show();
  }
  if (offer && (agrees(offer[1]) || (r.count && r.count.how === 'set' && r.count.n > 0))) {
    const dish = await find(offer[1], offer[2]);
    if (!dish) return `**${offer[1]}** isn’t available any more. Which dish would you like?`;
    const quantity = r.count?.n ?? askedFor?.n ?? asked?.people ?? 1;
    if (quantity > MAX_QUANTITY) return tooMany(dish.name);
    if (last && cart.restaurant.name !== offer[2]) return askReplace([{ dish, quantity }], offer[2]);
    return (await put([{ dish, quantity }])) || show();
  }
  if (last && swapAll && !wanted.length && !tweaks(t) && /^(?:no|nope|nah|nahi|keep|mat|leave)\b/.test(t)) return show('OK, I kept your cart.');
  if (offer && !last && !wanted.length && !tweaks(t) && /^(?:no|nope|nah|nahi)\b/.test(t)) return 'No problem. Which dish or cuisine would you like instead?';
  if (lastReply.includes(LISTED) && !last && !r.dishes.length && !tweaks(t) && !hasDetail(text) && !FIRST.test(t) && !f.max_price) {
    if (/^(?:no|nope|nah|nahi)\b/.test(t)) return suggest();
    if (takesIt(t)) return 'Which one? Say **the first one**, **the second one** or **the third one**.';
  }
  const limit = lastReply.match(LIMIT);
  if (limit && takesIt(t)) return respond([...before, { role: 'assistant', text: '' }, { role: 'user', text: limit[1] }], call, cart);

  // ------------------------------------------------------ a yes to the order

  if (isAffirmative(text) && last) {
    const state = await call('__pending_confirmation', {});
    if (!state.confirmation_id || !state.shown) return show();
    const order = await call('place_order', { confirmation_id: state.confirmation_id, acknowledge_over_limit: state.asked_again || undefined });
    if (order.error?.code === 'SECOND_CONFIRMATION_REQUIRED') return `Just checking again: ${order.error.reasons.join(' ')} Do you still want to order? Reply **yes** to go ahead.`;
    if (STALE.includes(order.error?.code)) return show('Your cart or profile changed since I showed you the order, so please check it again.');
    if (order.error) return `I couldn't place it. ${order.error.message}`;
    return `Order **${order.order_id}** is placed with ${order.restaurant.name}. It should arrive in about ${order.eta_minutes} minutes.`;
  }

  // -------------------------------------------------------- limits come first
  // A new allergy or diet can make the cart unsafe, so check it now and not after the yes.

  const asking = isAsking(text);
  if (/\b(?:1|one|2|two|some) of (?:us|them)\b.*\b(?:veg|vegetarian|vegan|jain)\b/i.test(text) && !wanted.length) {
    const meat = items.filter((i) => i.veg_type !== 'veg');
    return meat.length ? `**${meat[0].name}** isn’t vegetarian. Name a veg dish to add for them, or say **I am vegetarian** to keep the whole order veg.` : `Everything in your cart is vegetarian so far.${then}`;
  }
  const stated = statedConstraints([text]);
  const limits = [...(stated.allergens ?? []).map((a) => `no ${a.replace('_', ' ')}`), ...(stated.diet ? [`${stated.diet} food only`] : [])].join(', ');
  if (limits && !hasDetail(text) && !tweaks(t)) {
    const next = last ? await preview(call) : 'What are you in the mood for?';
    return next.includes('as asked for this cart') ? next : `Noted: ${limits}.\n\n${next}`;
  }

  // ------------------------------------------------- placed orders and stops

  if (THANKS.test(t) && !last) return 'You’re welcome! Tell me when you want something else.';
  if (/\b(track|where is|where's|wheres|status|kahan|when (?:will|is)|kab (?:aayega|aaega|tak))\b/.test(t)) {
    const o = await call('track_order', {});
    if (o.error && last) return `You haven’t placed this order yet. Once you do, it takes about ${cart.eta_minutes} minutes.${then}`;
    return o.error ? o.error.message : `Order **${o.order_id}** from ${o.restaurant.name} is ${o.status.toLowerCase().replaceAll('_', ' ')}. About ${o.minutes_left} minutes left.`;
  }
  if (/\bcancel\b/.test(t) && /order/.test(t) && !wanted.length) {
    if (!CANCEL(t) || /\b(?:how|can i|could i|what|if|why)\b/.test(t)) return 'I haven’t cancelled anything. To cancel, say **cancel my order**. You can do that until the restaurant starts cooking.';
    const o = await call('track_order', {});
    if (o.error && !last) return o.error.message;
    if (!o.error) {
      const c = await call('cancel_order', { order_id: o.order_id });
      if (!c.error || !last) return c.error ? c.error.message : `Order **${c.order_id}** is cancelled.${then}`;
    }
    await remove(items);
    return 'Nothing was ordered.';
  }
  if (CLEAR(t) && !r.dishes.length && !asking) {
    if (!last) return 'Your cart is already empty, and nothing was ordered.';
    await remove(items);
    return 'Nothing was ordered. What would you like?';
  }
  if (last && !r.dishes.length && NO_MORE.test(t)) return show();
  if (STOP.test(t) && !wanted.length && !r.dishes.length) {
    return last ? `OK, I haven’t ordered anything. Your cart still has ${listed(items)}. Say **check out** when you want it, or **clear my cart**.` : 'No problem, nothing was ordered. Tell me when you’re hungry.';
  }

  // --------------------------------------- questions never change the cart

  if (last ? asking && !tweaks(t) : isQuestion(text) || (offer && asking && !tweaks(t) && !wanted.length)) return answer();

  // ------------------------------------------------------------ past orders

  if (/\b(?:repeat|reorder)\b|\bsame (?:order|again|thing|as)\b|\border (?:it )?again\b|\bwohi wala\b/.test(t) && !r.dishes.length) {
    const o = await call('track_order', {});
    if (o.error) return 'You have no past orders yet. What are you in the mood for?';
    const n = Number(t.match(/\b\d{1,2}\b/)?.[0]) || undefined;
    const picks: Pick[] = o.items.map((i: any) => ({ dish: i, quantity: o.items.length === 1 ? n ?? i.quantity : i.quantity }));
    if (last) return askReplace(picks, o.restaurant.name);
    const missed: string[] = [];
    for (const p of picks) { const problem = await put([p]); if (problem) missed.push(problem); }
    return missed.length === picks.length ? `I couldn’t repeat that order. ${missed[0]}` : show(missed.length ? `I left out part of that order. ${missed.join(' ')}` : '');
  }
  if (/\busual\b/.test(t) && !r.dishes.length) {
    const [dish] = (await call('__usual', {})).dishes ?? [];
    if (!dish) return 'You have no past orders yet, so I don’t know your usual. What are you in the mood for?';
    const picks = [{ dish, quantity: f.quantity }];
    return last && cart.restaurant.name !== dish.restaurant ? askReplace(picks, dish.restaurant) : (await put(picks)) || show();
  }
  const first = !r.dishes.length && t.match(FIRST);
  if (first) {
    const shown = before.filter((m) => m.role === 'assistant').flatMap((m) => {
      const place = m.text.match(/order from \*\*(.+?)\*\*/)?.[1];
      return [...m.text.matchAll(/^\d\. \*\*(.+?)\*\* from \*\*(.+?)\*\*/gm), ...m.text.matchAll(new RegExp(OFFER, 'g'))].map((x) => [x[1], x[2]])
        .concat(place ? [...m.text.matchAll(/^- \d+ × (.+?), ₹/gm)].map((x) => [x[1], place]) : []);
    }).filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i);
    const choice = shown[/third|3rd|teesra/.test(first[0]) ? 2 : /second|2nd|dusra/.test(first[0]) ? 1 : 0];
    const dish = choice && await find(choice[0], choice[1]);
    if (dish) return last && cart.restaurant.name !== choice[1] ? askReplace([{ dish, quantity: 1 }], choice[1]) : (await put([{ dish, quantity: 1 }])) || show();
  }

  // ---------------------------------------------------------------- changes

  if (tweaks(t) && (last || offer)) return tweak();
  if (r.count) return count(r.count);
  if (r.dishes.length) return dishes();
  if (last && f.max_price && !f.cuisine && !wantsAMeal(text)) {
    if (cart.total <= f.max_price) return show(`Your order fits ${rupees(f.max_price)}.`);
    return tweak();
  }
  if (last && REMOVE(t)) {
    const holds = items.find((l) => l.allergens.some((a) => t.includes(a.split('_').at(-1)!) || (a === 'dairy' && /\b(?:milk|cheese|cream|butter)\b/.test(t))));
    if (holds) return `I can’t change how **${holds.name}** is cooked, and the menu says it contains ${holds.allergens.join(', ').replaceAll('_', ' ')}. Say **remove it**, or tell me what you can’t eat and I will leave it out.${then}`;
    if (lastReply.includes('I took **')) return show('I already took it out.');
    if (!/\b(?:it|that|this|last|isko|ise)\b/.test(t)) return `That isn’t in your cart, so I haven’t changed anything.${then}`;
    await remove([last]);
    return items.length > 1 ? show() : '';
  }
  if (/\bmake (?:it|that|them)\b/.test(t) && !f.cuisine) return last ? 'I can change the dish or how many you get, but not how it is cooked. Which dish would you like instead?' : 'Your cart is empty. Which dish would you like?';
  if (last && CHANGE(t) && !hasDetail(text)) return 'Which dish would you like instead? You can also give me a cuisine or a budget.';
  if (last && /\bcheck ?out\b|\b(?:my|the|show) (?:order|cart)\b/.test(t)) return show();
  if (hasDetail(text)) return dishes();
  if (last) return `I didn’t get that, so I haven’t changed anything. Your cart has ${listed(items)}.${then}`;
  if (offer) return `I didn’t get that. Would you like **${offer[1]}** from **${offer[2]}**? Reply **yes**, or name another dish.`;
  if (f.max_price || (OTHER(t) && lastReply.includes(LISTED)) || /\b(?:suggest|recommend|kuch bhi|anything|surprise)\b/.test(t)) return suggest();
  return 'What are you in the mood for? You can name a dish, a cuisine, or a budget, such as "paneer biryani under ₹300".';

  // ---------------------------------------------------------------- actions

  async function suggest() {
    const { options } = await search(undefined, filters, 20);
    const shown = before.filter((m) => m.role === 'assistant').map((m) => m.text).join('\n');
    const three = options.sort(mealsFirst).filter((d) => !shown.includes(`. **${d.name}** from`)).filter((d, i, all) => all.findIndex((x) => baseName(x.name) === baseName(d.name)) === i).slice(0, 3);
    if (!three.length) return 'What are you in the mood for?';
    return `Here are ${three.length > 1 ? 'some well-rated dishes' : 'one idea'} near you:\n\n${three.map((d, i) => `${i + 1}. **${d.name}** from **${d.r.name}**, ${rupees(d.price)}`).join('\n')}\n\n${LISTED} You can also name another dish.`;
  }

  async function answer(): Promise<string> {
    const offered = !last && offer ? `\n\nWould you like **${offer[1]}** from **${offer[2]}**?` : '';
    const inCart = wanted.length ? lineFor(wanted[0]) : undefined;
    const kindFits = !inCart || !r.kind || (r.kind === 'veg') === (inCart.veg_type === 'veg');
    if (last && !wanted.length) {
      if (/\b(?:how long|how soon|time|eta|der|minutes?)\b/.test(t)) return `It takes about **${cart.eta_minutes} minutes** once you order.${then}`;
      const n = Number(t.match(/\b\d{1,2}\b/)?.[0]);
      if (n && /\b(?:how much|cost|price|kitn[ae]|total)\b/.test(t)) return `${n} × ${last.name} would be **${rupees(n * last.unit_price)}**. I haven’t changed your cart.${then}`;
      if (/\b(?:total|how much|bill|amount|kitn[ae])\b/.test(t)) return `The total is **${rupees(cart.total)}** for ${listed(items)}.${then}`;
      if (/\bcart\b|\bmy order\b|\bordering\b/.test(t)) return `Your cart has ${listed(items)} from ${cart.restaurant.name}. I haven’t changed it.${then}`;
    }
    if (!last && /\b(?:cart|my order|total|bill)\b/.test(t) && !wanted.length) return `Your cart is empty.${offered || ' What would you like?'}`;
    // "Is there a veg roll?" with a full cart gets an answer, and the cart stays.
    if (last && (wanted.length || f.cuisine) && (!inCart || !kindFits)) {
      const name = [r.kind === 'nonveg' ? 'non-veg' : r.kind ?? '', wanted[0]?.name ?? f.cuisine].filter(Boolean).join(' ');
      const [here] = await fromHere(wanted[0]?.words ?? [], filters);
      if (here) return `Yes. **${here.name}** costs ${rupees(here.price)} at ${cart.restaurant.name}. Say **add ${baseName(here.name).toLowerCase()}** if you want it.${then}`;
      const { found, options } = await search(wanted[0]?.name, filters);
      if (!options.length || found.match === 'partial') return `I couldn't find ${name} in ${found.city}.${then}`;
      return `**${options[0].name}** costs ${rupees(options[0].price)} at **${options[0].r.name}**. That is a different restaurant, so say **swap it for ${baseName(options[0].name).toLowerCase()}** if you want it instead.${then}`;
    }
    const facts = wanted.length || /\b(?:spic|teekh|veg|egg|nut|dairy|milk|doodh|allerg|contain|gluten|soy|fish|price|cost|how much|total|calorie|jain|have|has|it)\w*/.test(t);
    const about: any = inCart ?? (wanted.length ? (await search(wanted[0].name, {} as Filters, 1)).options[0] : last ?? (offer ? await find(offer[1], offer[2]) : undefined));
    if (!about || !facts || (!wanted.length && /\bcart\b/.test(t))) return `I can’t answer that in basic mode, and I haven’t changed anything. I can find dishes, change your cart, place an order after your yes, and track it.${then || offered}`;
    const kind = { veg: 'vegetarian', egg: 'made with egg', nonveg: 'non-vegetarian' }[about.veg_type as string];
    return `**${about.name}** costs ${rupees(about.unit_price ?? about.price)}, is ${kind}, and has spice level ${about.spice_level} of 5. ${about.allergens.length ? `The menu says it contains ${about.allergens.join(', ').replaceAll('_', ' ')}.` : 'The menu lists no allergens for it.'} I haven’t changed your cart.${then || offered}`;
  }

  async function count({ n, how, each }: NonNullable<Reading['count']>): Promise<string> {
    if (!last) return 'Your cart is empty. Which dish would you like?';
    if (items.length > 1 && !each && how === 'set' && !lastReply.includes(HOW_MANY) && !/\bmake (?:it|that)\b/.test(t)) {
      return `${HOW_MANY} Your cart has ${listed(items)}. You can say **${n} each**, or **make the ${baseName(last.name).toLowerCase()} ${n}**.`;
    }
    const lines = each || lastReply.includes(HOW_MANY) ? items : [last];
    const to = (l: Line) => Math.max(0, how === 'more' ? l.quantity + n : how === 'less' ? l.quantity - n : n);
    const over = lines.find((l) => to(l) > MAX_QUANTITY);
    if (over) return tooMany(over.name);
    for (const l of lines) await call('add_to_cart', { dish_id: l.dish_id, quantity: to(l), mode: 'set' });
    return lines.every((l) => to(l) === 0) && lines.length === items.length ? '' : show();
  }

  /** "Something else", "cheaper", "less spicy": the same request again, with one thing different. */
  async function tweak(): Promise<string> {
    // The dish they mean: the one they name, else the last one in the cart, else the one we offered.
    const line = (r.dishes.length && r.dishes.map(lineFor).find(Boolean)) || last;
    const adding = last && OTHER(t) && /\b(?:add|also|bhi|too|aur bhi)\b/.test(t);
    if (adding || (offer && last && OTHER(t))) {
      const more = (await fromHere([])).filter((d, i, all) => all.findIndex((x) => baseName(x.name) === baseName(d.name)) === i).slice(0, 3);
      return `Which dish would you like? ${more.length ? `${cart.restaurant.name} also has ${and(more.map((d) => `${baseName(d.name)} (${rupees(d.price)})`))}. ` : ''}Your cart still has ${listed(items)}.`;
    }
    const offered = !last && offer ? await find(offer[1], offer[2]) : undefined;
    const now = line ? { name: line.name, price: line.unit_price, spice: line.spice_level, id: line.dish_id, eta: cart.eta_minutes, quantity: line.quantity }
      : offered ? { name: offered.name, price: offered.price, spice: offered.spice_level, id: offered.dish_id, eta: 60, quantity: askedFor?.n ?? asked?.people ?? 1 } : undefined;
    if (!now) return 'Which dish or cuisine would you like?';
    // "Something cheaper" keeps the rest of the earlier request: the dish, the cuisine and the budget.
    const base = request ? parseRequest(request.text) : undefined;
    const said = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
    const want: Filters = perPlate({ cuisine: base?.cuisine, max_price: base?.max_price, max_eta_minutes: base?.max_eta_minutes, min_spice: base?.min_spice, max_spice: base?.max_spice, ...said }, `${request?.text ?? ''} ${text}`, now.quantity);
    // Dishes already turned down in this chat are not offered again, and neither is the dish name that led to them.
    const down = before.flatMap((m, i) => (m.role === 'user' && OTHER(read(m.text).t) ? [before[i + 1]?.text.match(/I swapped \*\*(.+?)\*\* for/)?.[1] ?? before[i - 1]?.text.match(OFFER)?.[1] ?? ''] : [])).filter(Boolean).map(baseName);
    if (OTHER(t)) down.push(baseName(now.name));
    const named = wanted.find((d) => !lineFor(d)) ?? (r.dishes.length ? r.dishes.find(lineFor) : undefined);
    let words = named?.words ?? askedFor?.words;
    if (words && !has(now.name, words) && !named) words = undefined;
    if (words && !named && down.some((d) => has(d, words!))) words = undefined;
    const cheaper = CHEAPER(t) || (!OTHER(t) && !MILDER(t) && !HOTTER(t) && !FASTER(t));
    if (cheaper) want.max_price = Math.min(want.max_price ?? Infinity, now.price - 1);
    if (MILDER(t)) { want.max_spice = now.spice - 1; want.min_spice = undefined; }
    if (HOTTER(t)) { want.min_spice = now.spice + 1; want.max_spice = undefined; }
    if (FASTER(t)) want.max_eta_minutes = now.eta - 1;
    const kept = line ? items.filter((i) => i !== line) : [];
    const impossible = (want.max_spice ?? 0) < 0 || (want.min_spice ?? 0) > 5 || (want.max_price ?? 1) < 1 || (want.max_eta_minutes ?? 1) < 1;
    let pick: any;
    for (const w of impossible ? [] : words && !named ? [words, undefined] : [words]) {
      if (pick) break;
      const options = kept.length ? await fromHere(w ?? [], want) : (await search(w?.join(' '), want, 20)).options;
      if (!w && !want.cuisine) options.sort(mealsFirst);
      if (CHEAPEST(t)) options.sort((a, b) => a.price - b.price);
      pick = options.find((d) => d.dish_id !== now.id && !down.includes(baseName(d.name)) && (!w || has(d.name, w)));
    }
    if (!pick) {
      const what = cheaper ? 'cheaper' : MILDER(t) ? 'milder' : HOTTER(t) ? 'spicier' : FASTER(t) ? 'faster' : 'else';
      return `I found nothing ${what}${kept.length ? ` at ${cart.restaurant.name}, where the rest of your cart is from` : ''}, so **${now.name}** stays.${then || (offer ? ` Would you like **${offer[1]}** from **${offer[2]}**?` : '')}`;
    }
    if (!line) return offerText(pick, `How about something ${cheaper ? 'cheaper' : 'different'}? `);
    // Add first, then remove, so a refused dish never costs the one they had.
    const problem = await put([{ dish: pick, quantity: line.quantity }], !kept.length);
    if (problem) return problem;
    if (kept.length || pick.r.restaurant_id === cart.restaurant.restaurant_id) await remove([line]);
    return show();
  }

  /** Adds, removes, swaps and counts the dishes that were named. */
  async function dishes(): Promise<string> {
    const notes: string[] = [];
    const going = new Map<Line, number>();
    for (const d of r.dishes.filter((x) => x.act === 'drop')) {
      const line = lineFor(d);
      if (!line) { if (last || !wanted.length) notes.push(`There is no ${d.name} in your cart.`); continue; }
      going.set(line, d.n ? Math.max(0, line.quantity - d.n) : 0);
    }
    if (r.swap === 'current' && last && !wanted.some(lineFor)) going.set(last, 0);
    const swapped = [...going.keys()].find((l) => going.get(l) === 0);
    const over = wanted.find((d) => (d.n ?? 1) > MAX_QUANTITY);
    if (over || (!wanted.length && f.quantity > MAX_QUANTITY)) return tooMany(over?.name ?? 'of them');

    // Dishes that are in the cart already: a number changes them, and "add" means one more. Just naming one changes nothing.
    const fresh: Named[] = [];
    const counted: Pick[] = [];
    for (const d of wanted) {
      const line = items.findLast((l) => has(l.name, d.words) && going.get(l) !== 0);
      if (!line && last && d.n && /\bmake (?:the |my )?§/.test(t)) { notes.push(`There is no ${d.name} in your cart.`); continue; }
      if (!line) { fresh.push(d); continue; }
      if (r.kind && (r.kind === 'veg') !== (line.veg_type === 'veg')) { fresh.push(d); continue; }
      const more = d.more || d.act === 'add';
      if (d.n === undefined && !more) continue;
      if (more && line.quantity + (d.n ?? 1) > MAX_QUANTITY) return tooMany(line.name);
      counted.push({ dish: line as unknown as Dish, quantity: d.n ?? 1, more });
    }
    const settle = async () => {
      for (const [l, n] of going) await call('add_to_cart', { dish_id: l.dish_id, quantity: n, mode: 'set' });
      return put(counted);
    };
    const kept = items.filter((i) => going.get(i) !== 0);
    const quantityOf = (d?: Named) => d?.n ?? r.people ?? (d ? (r.swap && swapped ? swapped.quantity : 1) : f.quantity);

    if (!fresh.length && r.dishes.length) {
      if (going.size || counted.length) {
        const problem = await settle();
        if (problem) return problem;
        return kept.length || counted.length ? show(notes.join(' ')) : notes.join(' ');
      }
      return last ? show(notes.join(' ')) : `${notes.join(' ') || 'Your cart is empty.'} ${offer ? `Would you like **${offer[1]}** from **${offer[2]}**?` : 'What would you like?'}`;
    }

    // New dishes for a cart that keeps something have to come from the same restaurant.
    if (kept.length && fresh.length && !restaurant) {
      const picks: Pick[] = [];
      const missing: Named[] = [];
      for (const d of fresh) {
        const [here] = await fromHere(d.words, perPlate(filters, text, quantityOf(d)));
        if (here) picks.push({ dish: here, quantity: quantityOf(d) }); else missing.push(d);
      }
      if (picks.length) {
        const problem = (await put(picks)) || (await settle());
        if (missing.length) notes.push(`${cart.restaurant.name} doesn’t have ${and(missing.map((d) => `**${title(d.name)}**`))} for you, so I left it out.`);
        return problem || show(notes.join(' '));
      }
    }

    // Leave out what nobody sells first, so that it does not take a share of the budget.
    if (fresh.length > 1) {
      const sold = await call('search_restaurants', { dishes: fresh.slice(0, 4).map((d) => d.name) });
      const gone: string[] = sold.unavailable_dishes ?? [];
      if (gone.length && gone.length < fresh.length) {
        notes.push(`I couldn't find ${and(gone.map((g) => `**${title(g)}**`))} in ${sold.city}, so I left it out.`);
        fresh.splice(0, fresh.length, ...fresh.filter((d) => !gone.includes(d.name)));
      }
    }
    const plates = fresh.length ? fresh.reduce((n, d) => n + quantityOf(d), 0) : f.quantity;
    const limitsHere = perPlate(filters, text, plates);
    let picks: Pick[] = [];
    let place: any;
    if (fresh.length > 1) {
      const together = await call('search_restaurants', { ...limitsHere, dishes: fresh.slice(0, 4).map((d) => d.name) });
      if (together.error) return together.error.message;
      const [best] = together.restaurants;
      if (!best) return none(together, fresh.map((d) => d.name));
      const missing: string[] = best.missing_dishes ?? [];
      const there = fresh.slice(0, 4).filter((d) => !missing.includes(d.name));
      picks = there.map((d, i) => ({ dish: best.matching_dishes[i], quantity: quantityOf(d) }));
      place = best;
      if (missing.length) {
        const reason = together.excluded_for_safety.examples.find((e: any) => missing.some((m) => has(e.dish, m.split(' '))));
        notes.push(reason ? `I left out **${reason.dish}** because it ${reason.reason}.`
          : `No restaurant near you has all of these${f.max_price ? ' for that price' : ''}, and one order comes from one restaurant. I left out ${and(missing.map((m) => `**${title(m)}**`))}.`);
      }
    } else {
      const meal = wantsAMeal(text);
      const name = fresh[0]?.name;
      const { found, options } = await search(name, limitsHere, meal ? 20 : 5);
      if (found.error) return found.error.message;
      if (meal && !f.cuisine && !name) options.sort(mealsFirst);
      if (options.length && found.match === 'partial') return offerText(options[0], `I couldn't find ${name ?? 'that'} in ${found.city}. ${last ? `Your cart still has ${listed(items)}. ` : ''}`);
      if (!options.length) return none(found, name ? [name] : []);
      if (found.excluded_for_safety.allergen) notes.push(`I left out ${found.excluded_for_safety.allergen} dish${found.excluded_for_safety.allergen > 1 ? 'es' : ''} because of your allergies.`);
      picks = [{ dish: options[0], quantity: quantityOf(fresh[0]) }];
      place = options[0].r;
    }
    if (kept.length && place.restaurant_id !== cart.restaurant.restaurant_id) return askReplace(picks, place.name);
    const same = last && place.restaurant_id === cart.restaurant.restaurant_id;
    const problem = (await put(picks, Boolean(last) && !same)) || (same ? await settle() : '');
    return problem || show(notes.join(' '));
  }
}

const tweaks = (t: string) => [CHEAPER, MILDER, HOTTER, FASTER, OTHER].some((is) => is(t));
