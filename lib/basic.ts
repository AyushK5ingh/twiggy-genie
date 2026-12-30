/**
 * Basic mode: a small rule-based agent for when no free model is available.
 * It uses the same MCP tools and the same server-side rules as the LLM agent.
 *
 * lib/read.ts works out what a message says. This file decides what to do about it, and keeps to three rules:
 * a question or a "don't" never changes the cart, every change to the cart is said out loud, and anything unclear changes nothing.
 */
import { agreesTo } from './consent';
import { type Diet, dietAllows, dishHasAllergen, MAX_QUANTITY, normalizeAllergens } from './domain';
import { askAbout, askAboutDiet, askedAbout, askedAboutDiet, heard, heldBack, NO_LEAVE_IN, readChat, statedConstraints, unanswered, unansweredDiet } from './limits';
import { asksCancel, askWhich, clearRequest, readCancel, whatIn } from './cancel';
import type { Loosen } from './commerce';
import { baseName, nameWords, placeIn, read, withoutBrand, withoutPlaces, type Kind, type Named, type Reading } from './read';

export { askedDishes } from './read';

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export type History = { role: 'user' | 'assistant'; text: string }[];

const CUISINES: [RegExp, string][] = [
  [/\bchinese\b/i, 'Chinese'], [/\bdesserts?\b|\bsweets?\b|\bmeetha\b/i, 'Desserts'], [/\bsouth indian\b/i, 'South Indian'],
  [/\bnorth indian\b/i, 'North Indian'], [/\bstreet food\b|\bsnacks?\b/i, 'Street Food'], [/\bhealthy\b/i, 'Healthy'], [/\bseafood\b/i, 'Seafood'],
];

/** "₹200 each" is a limit for one plate. Any other amount is for the whole order. */
const EACH = /\b(?:each|per (?:person|head|plate))\b/i;
const NOT_SPICY = /\bmild(?:est)?\b|\b(?:less|not|no)(?: too| so| very)? (?:spicy|spice|hot|teekha|mirch)|\b(?:kam|bina) (?:teekha|mirch|spicy)|\b(?:teekha|teekhi|spicy|mirch|mirchi) (?:nahi|nahin|nhi|mat|na|kam)\b|\blight(?:er)?\b|\bhalka\b|\b(?:can'?t|cannot|don'?t|do not|doesn'?t|never|avoid|without|no)\b(?: [a-z]+){0,3} (?:spicy|spices?|teekha|mirch|hot food)\b/;

/** What to search for. `reading` carries the rest: several dishes, changes and quantities. */
export function parseRequest(text: string, r: Reading = read(text)) {
  const wanted = r.dishes.filter((d) => d.act === 'want' || d.act === 'add');
  const t = text.toLowerCase();
  const plain = r.t.replace(/\b(?:no|not|without|avoid|skip)(?: any)? [a-z]+/g, ' ').replace(/\b[a-z]+ (?:nahi|nahin|mat)\b/g, ' ');
  const plates = Number(r.t.match(/\b(\d{1,3}) (?:plates? (?:of )?)?(?:desserts?|sweets?|snacks?|meals?|lunch(?:es)?|dinners?|breakfasts?|starters?)\b/)?.[1]) || undefined;
  return {
    query: wanted.map((d) => d.name).join(' ') || undefined, cuisine: CUISINES.find(([re]) => re.test(plain))?.[1], max_price: r.max_price, max_eta_minutes: r.max_eta_minutes,
    min_spice: /\bspicy\b|\bteekha\b|\bmirch|\bhot\b/.test(t) && !NOT_SPICY.test(t) ? 3 : undefined,
    max_spice: NOT_SPICY.test(t) ? 2 : undefined,
    quantity: wanted[0]?.n ?? r.people ?? plates ?? 1,
  };
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** The sentence about the one limit to loosen. `sameBut` reads the words back, and `asks` makes them a button. */
export function loosenTip(l: Loosen | undefined, plates = 1, each = false): string {
  if (!l) return '';
  const [name, words] = {
    price: ['price limit', `same, but up to ${rupees((l.to ?? 0) * (each ? 1 : plates))}${each ? ' each' : ''}`],
    time: ['time limit', `same, but up to ${l.to} minutes`],
    spice: ['spice level', 'same, but with any spice level'],
    cuisine: ['cuisine', 'same, but from any cuisine'],
  }[l.limit];
  return `Your ${name} rules out the most: without it, ${l.dishes} dish${l.dishes === 1 ? ' fits' : 'es fit'} you. Say **${words}** to change only that.`;
}

const SAME_BUT = /^same, but (?:up to ₹([\d,]+)(?: each)?|up to (\d+) minutes|(with any spice level)|(from any cuisine))[.!]?$/i;
/** "Same, but up to ₹456" repeats the request before it with one limit changed. It counts only right after the reply that suggested it. */
export function sameBut(history: History): { wish: string; change: Partial<Filters>; priced: string } | undefined {
  const said = history.at(-2);
  if (!SAME_BUT.test(history.at(-1)!.text.trim()) || said?.role !== 'assistant' || !said.text.includes('Say **same, but')) return;
  const change: Partial<Filters> = {};
  let priced = '';
  for (const { text } of history.filter((m) => m.role === 'user').reverse()) {
    const [all, price, minutes, spice, cuisine] = text.trim().match(SAME_BUT) ?? [];
    if (!all) return { wish: text, change, priced: priced || text };
    if (price && !priced) { priced = text; change.max_price = Number(price.replace(/,/g, '')); }
    if (minutes) change.max_eta_minutes ??= Number(minutes);
    if (spice) Object.assign(change, { min_spice: undefined, max_spice: undefined });
    if (cuisine) change.cuisine = undefined;
  }
}

export function previewText(p: any) {
  const lines = p.items.map((i: any) => `- ${i.quantity} × ${i.name}, ${rupees(i.line_total)}`).join('\n');
  const warn = [...(p.second_confirmation_reasons ?? []), ...(p.warnings ?? []).filter((w: string) => !w.includes('budget'))].join(' ');
  return `Here's your order from **${p.restaurant.name}**:\n\n${lines}\n\n**Total ${rupees(p.total)}**, about ${p.eta_minutes} minutes to ${p.deliver_to}.${warn ? `\n\n${warn}` : ''}\n\nShall I place it? Reply **yes** to confirm.`;
}

const allergyNames = (list: string[]) => and(list.map((a) => a.replace('_', ' ')));

/**
 * Previews the cart as it is now. A dish that no longer fits the user is taken out first.
 * With somebody else's allergy (`others`) the dish may still be right for the rest, so Genie asks. Until then the order cannot be placed.
 */
async function preview(call: Call, others: string[] = []): Promise<string> {
  let notes = '';
  for (;;) {
    const p = await call('preview_order', {});
    if (!p.error) return notes + previewText(p);
    if (p.error.code !== 'CART_UNSAFE' || !p.error.dish_id) return notes + p.error.message;
    const line = (await call('view_cart', {})).items?.find((l: any) => l.dish_id === p.error.dish_id);
    const name = line?.name ?? 'a dish';
    const theirs = line ? others.filter((a) => dishHasAllergen(line, a)) : [];
    if (theirs.length) return `${notes}**${name}** contains ${allergyNames(theirs)}, so I can’t place this order yet. Your cart still has it. Say **remove the ${baseName(name).toLowerCase()}**, or **${allergyNames(theirs)} ${theirs.length > 1 ? 'are' : 'is'} fine for the rest of us** if they won’t eat it.`;
    const cart = await call('add_to_cart', { dish_id: p.error.dish_id, quantity: 0, mode: 'set' });
    if (cart.error) return p.error.message;
    notes += `I took **${name}** out of your cart because it doesn’t fit your diet or allergies.\n\n`;
    if (!cart.items?.length) return `${notes}Your cart is empty now. What would you like instead?`;
  }
}

const HARMED = /\b(?:hospital|emergency|ambulance|doctor|epi-?pen|allerg\w*|sick|ulti|vomit\w*|swell\w*|rash|react\w*)\b/i;
const STALE = ['CART_CHANGED', 'CART_UNSAFE', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_REPLACED'];

const wantsAMeal = (text: string) => {
  const stated = statedConstraints([text]);
  return /\b(lunch|dinner|breakfast|meal|food|khana)\b/i.test(text) && Boolean(parseRequest(text).max_price || stated.diet || stated.allergens?.length || /\bjain\b/i.test(text));
};

const withoutGreeting = (text: string) => text.replace(/^(?:(?:ok|okay|hey|hi|hello|and|so|but|btw|by the way|genie|please|pls|hmm+|wait|no wait|yaar|bhai|arre|acha|accha|actually|also|oh+|fine|cool|then|right)\b[\s,]*)+/i, '');
/** "Does the dal have nuts?" wants an answer. "Do you have dal?" and "what's good for dinner?" want food. */
export const isQuestion = (text: string) => asks(withoutGreeting(text));
const asks = (text: string) => (/^\s*(?:is|are|was|were|does|do (?:they|we|i|the|these|those|it|any)|did|has|why|how|when|who)\b/i.test(text) && !/^\s*(?:(?:is|are) there|how about)\b/i.test(text))
  || (/^\s*(?:what(?:'?s)?|which)\b/i.test(text) && !/\b(?:suggest|recommend|good|best|eat|have|order|get|options?|else)\b/i.test(text))
  || /\bkais[aie] (?:rahega|rahegi|hai|h)\b/i.test(text);

/** True when a request gives us something to search for, so no question is needed. */
export function hasDetail(text: string) {
  if (isQuestion(text)) return false;
  const f = parseRequest(text);
  return Boolean(f.query || f.cuisine || f.min_spice || f.max_spice || wantsAMeal(text) || placeIn(text));
}

/** With a full cart, anything asked as a question is one. "Can you add a brownie?" is a polite request. */
const POLITE = /^(?:can|could|will|would) (?:you|i|we|u)\b(?: please| pls)? (?:add|get|have|make|order|change|remove|swap|replace|give|send|take|cancel|clear|empty|put|increase|reduce|show|find)\b/i;
const isAsking = (text: string) => {
  const t = withoutGreeting(text);
  return !POLITE.test(t) && (asks(t) || /^(?:is|are|do (?:you|u|they|we|i|the|it)|does|will|would|can|could|should|shall|may|how about|what about|kya|any)\b/i.test(t) || /\bhai kya\b|\bkya hai\b|\bkitn[aei]\b|\bkab\b|\bis (?:it|this|that) (?!ok\b|okay\b|fine\b)\w|\?/i.test(t));
};

// ------------------------------------------------------------------ the cart

type Line = { dish_id: string; name: string; quantity: number; unit_price: number; spice_level: number; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; allergens: string[] };
type Dish = { dish_id: string; name: string; price: number; spice_level: number; rating: number; veg_type: string; allergens: string[]; eta_minutes: number };
type Pick = { dish: Dish; quantity: number; more?: boolean };
type Filters = Omit<ReturnType<typeof parseRequest>, 'quantity' | 'query'>;

const listed = (items: { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
const title = (name: string) => name.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const fits = (d: { name: string; veg_type: string }, want: { words: string[]; kind?: Kind }) => has(d.name, want.words) && (!want.kind || (want.kind === 'veg' ? d.veg_type === 'veg' : d.veg_type === 'nonveg'));
const has = (name: string, words: string[]) => { const n = nameWords(name); return words.every((w) => n.includes(w)); };
const label = (d: { name: string; kind?: Kind }) => `${d.kind && !d.name.startsWith(d.kind) ? `${d.kind} ` : ''}${d.name}`;
const NEGATIVE = /\b(?:don't|dont|do not|didn't|not|never|mat|nahi|nahin|nhi|no need|nothing|without)\b/;
/** True when the message says this and does not negate it in the same part of the sentence: "not too expensive" is no request for something cheaper. */
const says = (re: RegExp) => (t: string) => t.split(/[,.!?;]| but /).some((part) => {
  const m = part.match(re);
  return Boolean(m) && !NEGATIVE.test(part.slice(0, m!.index!)) && !/^[a-z ]{0,8}\b(?:nahi|nahin|nhi|mat)\b/.test(part.slice(m!.index! + m![0].length));
});

/** The same, with the "not" close by: "not paneer again lol, anything else" does ask for something else. */
function near(re: RegExp) { return (t: string) => says(re)(t) || t.split(/[,.!?;]| but /).some((part) => { const m = part.match(re); return Boolean(m) && NEGATIVE.test(part.slice(0, m!.index!)) && !NEGATIVE.test(part.slice(0, m!.index!).trim().split(' ').slice(-3).join(' ')); }); }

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
  // A yes to "should I leave nuts out?" is read as "no nuts".
  const words = heard(history);
  const words0 = [...words];
  const cart = await call('view_cart', {});
  const { brand, app, text: plain } = withoutBrand(words.at(-1)!);
  // "Yes, order from Swiggy" is no clear yes to this order, so it must not turn into one.
  const named = brand && !(cart.items?.length && agreesTo(plain, cart)) ? brand : undefined;
  const told = history.map((m, i) => (m.role === 'user' ? { ...m, text: ((x) => (i < history.length - 1 || named ? withoutBrand(x).text : x))(words.shift()!) } : m));
  const aside: Aside = { lifted: [], unsure: [], still: '' };
  // "Zomato is cheaper" is a remark about them. It does not ask for a cheaper dish.
  const remark = named && !read(plain).dishes.length && CHEAPER(plain) && /\b(?:is|are|has|have|was|gives?|charges?|hai|pe|par|mein|me)\b/i.test(plain) && !/\b(?:something|anything|kuch|koi|option|dish)\b/i.test(plain);
  let reply = remark ? '' : await respond(told, call, cart, aside);
  if (reply.startsWith('Order **')) return reply;
  const now: Line[] = (await call('__cart', {})).items ?? [];
  // "Butter chicken then. Is it very spicy?" gets the order, and the answer before it.
  if (aside.question && reply.startsWith('Here\'s your order')) {
    const fresh = now.filter((n) => !(cart.items ?? []).some((b: Line) => b.dish_id === n.dish_id));
    // The dish named in the same message, else the new one. When neither is clear, every dish in the cart gets its answer.
    const named = now.filter((n) => aside.about?.some((d) => has(n.name, d.words)));
    reply = `${(named.length ? named : fresh.length ? fresh : now).map((d) => fact(d, aside.question!)).join(' ')}\n\n${reply}`;
  }
  if (named) {
    if ((ONLY_BRAND.test(plain) && !changes(cart.items ?? [], now, reply)) || /^(?:$|I didn’t get that|I can’t answer that|What are you in the mood)/.test(reply)) reply = now.length ? `Your cart still has ${listed(now)}. Say **check out** when it is right.` : 'What would you like to eat? You can name a dish, a cuisine or a budget.';
    reply = `${app ? `I can’t order through ${named}. This is Twiggy, a demo with made-up restaurants.` : `${named} isn’t here, because the restaurants in this demo are made up.`}\n\n${reply}`;
  }
  // "Pure veg please", and later a chicken dish by name. That is allowed, but never without a word.
  const askedVeg = readChat(words0.slice(0, -1)), vegBefore = askedVeg.diet ?? askedVeg.picks.diet;
  const meat = vegBefore && vegBefore !== 'nonveg' && !/\bfor me\b|\bmere liye\b/i.test(words0.at(-1)!) && !readChat(words0).fine.meat ? now.filter((n) => !dietAllows(n, vegBefore) && !(cart.items ?? []).some((b: Line) => b.dish_id === n.dish_id)) : [];
  if (meat.length) aside.lifted.push(`You asked for ${vegBefore === 'veg' ? 'veg' : vegBefore} food earlier, and ${and(meat.map((i) => `**${i.name}**`))} ${meat.length > 1 ? 'are' : 'is'} not. Say **remove it** if you still want ${vegBefore === 'veg' ? 'veg' : vegBefore} only.`);
  const note = [...aside.lifted.filter((x) => !reply.includes(x)), changes(cart.items ?? [], now, reply)].filter(Boolean).join(' ');
  // A food that may be a limit is asked about until there is an answer, also one that waited behind another question.
  const held = heldBack(history, worthAsking);
  const asked = (a: string) => history.some((m) => m.role === 'assistant' && askedAbout(m.text)?.includes(a.replace(/_/g, ' ')));
  const foods = [...new Set([...aside.unsure.filter((a) => !asked(a)), ...unanswered(history), ...held.allergens])];
  const holding = now.filter((i) => foods.some((a) => dishHasAllergen(i, a)));
  const fresh = foods.length > 0 && foods.every((a) => aside.unsure.includes(a) && !asked(a));
  // The same for a diet. Asked for the first time, or again when the cart has a dish that breaks it.
  const left = foods.length ? undefined : unansweredDiet(history);
  const breaks = left ? now.filter((i) => !fitsDiet(i, left)) : [];
  const first = foods.length ? undefined : held.diet ?? (aside.diet && !history.some((m) => m.role === 'assistant' && askedAboutDiet(m.text) === aside.diet) ? aside.diet : undefined);
  const question = foods.length ? (fresh ? askAbout(foods) : `You mentioned ${allergyNames(foods)} earlier${holding.length ? `, and ${and(holding.map((i) => `**${i.name}**`))} has it` : ''}. ${askAbout(foods).replace(/^.*?\. /, '')}`)
    : breaks.length ? `You mentioned ${left} food earlier, and ${and(breaks.map((i) => `**${i.name}**`))} ${breaks.length > 1 ? 'are' : 'is'} not ${left}. ${askAboutDiet(left!).replace(/^.*?\. /, '')}`
      : first ? (first === aside.diet ? askAboutDiet(first) : `You mentioned ${first} food earlier. ${askAboutDiet(first).replace(/^.*?\. /, '')}`) : '';
  // One question in a reply. No order is offered while ours is open. Behind another question ("replace it?", "which one?") ours waits.
  let rest = question ? reply.replace(INVITES, '').replace(A_LIST_ASKS, CHOOSE) : reply; // a list may stay, but it asks nothing then
  const waits = Boolean(question) && rest.replace(OPEN_ENDED, '').includes('?');
  if (question && !waits) rest = /^(?:$|I didn’t get that|I can’t answer that|What are you in the mood)/.test(rest) ? (now.length ? `Your cart has ${listed(now)}.` : '') : rest.replace(OPEN_ENDED, '').trim();
  // Once is enough: the next message about the same food gets only its answer.
  const still = /still leaving out/.test(reply) || history.some((m) => m.text.includes(aside.still)) ? '' : aside.still;
  // "Anything non veg?" ends it. That is said, when there is nothing else to show for it.
  if (aside.liftedKind && /^(?:I didn’t get that|I can’t answer that|What are you in the mood)/.test(rest)) rest = `OK, not only veg any more.${now.length ? ` Your cart still has ${listed(now)}.` : ''}${waits || question ? '' : ' What would you like? You can name a dish or a budget.'}`;
  // Said on the first reply that relies on a kind of food that was asked for earlier, and again when nothing of that kind fits.
  let keeping = '';
  if (aside.kept && (await call('__me', {})).diet === 'nonveg' && !statedConstraints(words0).diet?.match(/veg|egg|jain/)) {
    const line = KEEPING[aside.kept];
    if (line && (NOTHING_FOUND.test(reply) ? !/ that is |(?:veg|vegan|Jain) \*\*/.test(reply) : !history.some((m) => m.role === 'assistant' && m.text.includes(line)))) keeping = line;
  }
  return [note, still, keeping, still ? rest.replace(/^I didn’t get that, so I haven’t changed anything\.\s*/, '') : rest, waits ? '' : question].filter(Boolean).join('\n\n');
}
const fitsDiet = (i: Line, diet: string) => (diet === 'vegan' ? i.veg_type === 'veg' && !dishHasAllergen(i, 'dairy') : dietAllows(i, diet === 'vegetarian' ? 'veg' : diet as Diet));
/**
 * For a reply that a model wrote: the question to add when a dish in the cart has a food, or breaks a diet, that came up in words the app is not sure of.
 * The note in the prompt is only a hint. This question makes the next yes answer the limit, so no order can be placed past it.
 */
export function doubtAbout(history: History, chat: { unsure: string[]; unsureDiet?: string }, items: { name: string; veg_type: Line['veg_type']; allergens: string[]; jain_friendly?: boolean }[]): string {
  const with_ = (bad: { name: string }[]) => and(bad.map((i) => `**${i.name}**`));
  const foods = [...new Set([...chat.unsure, ...unanswered(history), ...heldBack(history, worthAsking).allergens])].filter((a) => items.some((i) => dishHasAllergen(i, a)));
  if (foods.length) return `You mentioned ${allergyNames(foods)}, and ${with_(items.filter((i) => foods.some((a) => dishHasAllergen(i, a))))} has it. ${askAbout(foods).replace(/^.*?\. /, '')}`;
  const diet = chat.unsureDiet ?? unansweredDiet(history);
  const breaks = diet ? items.filter((i) => !fitsDiet(i as Line, diet)) : [];
  return breaks.length ? `You mentioned ${diet} food, and ${with_(breaks)} ${breaks.length > 1 ? 'are' : 'is'} not ${diet}. ${askAboutDiet(diet!).replace(/^.*?\. /, '')}` : '';
}
/** What to say next to the answer: a limit that this message ended, one that it may have ended, and foods that may be a new one. */
type Aside = { lifted: string[]; unsure: string[]; diet?: string; still: string; question?: string; about?: Named[]; kept?: Food; liftedKind?: boolean };
/** Words that invite a yes to the order. */
const INVITES = /\s*(?:Shall I place it\?(?: Reply \*\*yes\*\* to confirm\.)?|Reply \*\*yes\*\* to place it, or tell me what to change\.|Do you still want to order\? Reply \*\*yes\*\* to go ahead\.)/g;
/** Questions that only ask what comes next. A question of ours takes their place. */
const OPEN_ENDED = / ?(?:What are you in the mood for\?(?: You can name[^\n]*)?|What would you like(?: to eat| instead)?\?(?: You can name[^\n]*)?|Would you like something else[^?\n]*\?|Which dish(?: or cuisine)? would you like(?: instead)?\?(?: You can[^\n]*| or name[^\n]*)?)/g;
const A_LIST_ASKS = /Which one would you like\?(?: You can also name another dish\.)?/g;
/** "Prawns" on its own is a wish. "Prawns and me, bad idea" may be a limit. */
const worthAsking = (text: string) => HARMED.test(text) || read(text).t.split(' ').length > 3;
const KEEPING: Partial<Record<Food, string>> = { veg: 'Keeping it veg.', eggless: 'Keeping it eggless, with no meat.', vegan: 'Keeping it vegan.', jain: 'Keeping it Jain.' };
const NOTHING_FOUND = /I couldn|safe match|I found (?:nothing|no )|No restaurant|has no /;

/** What is left of "do you have Starbucks" and "order something from KFC". */
const ONLY_BRAND = /^(?:(?:do|does|is|are|have|got|can|could|will|you|u|i|we|get|there|any|anything|something|some|order|from|it|please|pls|me|kuch|hai|h|kya|se|mangwa\w*|manga\w*|do|de|want|the|a|available|near|nearby|here)\b\W*)*$/i;

/** Only what was asked, in one sentence. The menu is the only source, so Genie never says that something is safe. */
function fact(d: Line, question: string): string {
  const q = question.toLowerCase();
  const name = `**${d.name}**`;
  const contains = d.allergens.length ? `The menu says that ${name} contains ${allergyNames(d.allergens)}.` : `The menu lists no allergens for ${name}.`;
  const said: string[] = [];
  if (/\b(?:spic|teekh|mirch|mild|hot\b)/.test(q)) said.push(`${name} has spice level ${d.spice_level} of 5.`);
  if (/\b(?:veg|vegetarian|meat|non-?veg)\b/.test(q)) said.push(`${name} is ${{ veg: 'vegetarian', egg: 'made with egg', nonveg: 'non-vegetarian' }[d.veg_type]}.`);
  if (!said.length || /\b(?:egg|anda|contain|allerg|nut|peanut|kaju|cashew|badam|almond|dairy|milk|doodh|cheese|cream|gluten|wheat|soy|fish|prawn|shrimp)/.test(q)) said.push(contains);
  return said.join(' ');
}

const ASK_IT = /^(.*?\S)(?:\s*[.,!;?]+\s*|\s+(?=(?:and|aur|but|also|btw)\s))(?:(?:and|aur|but|also|btw|just|quick question)\s+)*((?:(?:is|are|does|do|has|have|will|kya)\s+(?:it|this|that|they|these|those|both|ye|yeh|wo|woh)\b|(?:zyada |bahut |jyada )?(?:teekh[aie]|spicy|veg)\s+(?:hai|to|toh)\b)[^.?!,]*\??)\s*$/is;
/** "Butter chicken, is it spicy?" is only a question. With "then", "add", a number or a sentence of its own it is an order as well. */
const ORDERS = /\b(?:then|add|want|order|get|have|take|give|send|please|pls|chahiye|de ?do|dena|dedo|mangwa\w*|manga\w*|lao|bhej\w*|phir|(?:for|ke liye) (?:me|us|\d))\b/i;
/** "Butter chicken then. Is it very spicy?" orders a dish and asks about it. The question must not be read as a wish for something spicy. */
/** "Tell me about the vada. Does it have nuts?" is not an order yet. */
const NOT_YET = /\b(?:tell me|know (?:more )?about|(?:thinking|wondering|curious) (?:about|of)|not sure|maybe|might|before (?:i|we)|if (?:i|we)|should (?:i|we)|heard|(?:what|how) about)\b/i;
function splitQuestion(text: string): { text: string; question?: string; onlyAsks?: boolean; about?: Named[] } {
  const [, first, question] = text.match(ASK_IT) ?? [];
  if (!first || !/\b(?:spic|teekh|mirch|mild|hot\b|veg|egg|meat|anda|contain|allergen|nuts?\b|peanut|kaju|dairy|milk|gluten|soy\b)/i.test(question) || HARMED.test(question) || /\b(?:i|me|my|we|us|she|he|her|him|mujhe|hum)\b/i.test(question) || isAsking(first)) return { text };
  const { dishes } = read(first);
  if (!dishes.some((d) => d.act === 'want' || d.act === 'add')) return { text };
  if (NOT_YET.test(first)) return { text, onlyAsks: true };
  return dishes.some((d) => d.act === 'add' || (d.act === 'want' && (d.n || ORDERS.test(first) || /^\s*[.!]/.test(text.slice(first.length))))) ? { text: first, question, about: dishes.filter((d) => d.act === 'want' || d.act === 'add') } : { text, onlyAsks: true };
}

// ------------------------------------------------------------ what was asked

const REPLACE = /replace it with (.+) from \*\*(.+?)\*\*\?/;
const AGAIN = /^order (TWG-[0-9A-F]{8}) again[.!]?$/i;
const SWAP_ORDER = /replace it with (.+) from your order \*\*(TWG-[0-9A-F]{8})\*\*\?/;
/** A tap on "Order again", or the answer to our question about it. Rules handle these, also when an AI model is there: it must be exactly that order. */
export const repeatsOrder = (said: string, lastReply: string) => AGAIN.test(said.trim())
  || (SWAP_ORDER.test(lastReply) && (takesIt(read(said).t) || /^no,? keep my cart\W*$/i.test(said.trim())));
const LISTED = 'Which one would you like?';
/** In its place when a list is shown and there is a question of ours to answer. */
const CHOOSE = 'You can choose by number or name.';
const showsList = (reply: string) => reply.includes(LISTED) || reply.includes(CHOOSE);
const OFFER = /(?:closest safe option is|Would you like) (?:\d+ × )?\*\*(.+?)\*\* from \*\*(.+?)\*\*/;
/** One row of a numbered list: the dish, the restaurant and the rating. */
const ROW = /^\d\. \*\*(.+?)\*\* from \*\*(.+?)\*\*, ₹[\d,]*\d(?:, rated ([\d.]+))?/gm;
const LIMIT = /Would you like \d+\? Say \*\*(.+?)\*\*/;
const HOW_MANY = 'How many of each?';
/** A no, also inside "yeah no" or "yes, keep my cart". */
const REFUSES = /\b(?:no|nope|nah|nahi|nahin|nhi|keep|cancel|rehne|mat|don't|dont|not|never|leave|wait|ruko)\b/;
const refuses = (t: string) => REFUSES.test(t.replace(/\bno (?:problem|issues?|worries)\b|\bwhy not\b/g, ' '));

/** A yes to a dish we offered. It cannot place an order, so it may be put more freely than a yes to the order. */
const TAKE = new Set(('yes yess yep yeah yup y ya haan haa han ha ok okay okk sure go ahead do it that this one the it please pls plz thanks thank you ji theek thik hai add replace swap want like take get give have me i ill would will '
  + "i'll i'd let's lets wo woh ye yeh wala wali wahi chalo chalega de dedo do kar kardo karo order place confirm fine good great perfect cool works for us hmm instead then so and my is same bhej bhejo mangwa mangwao done sounds with proceed cart alright").split(' '));
const takesIt = (t: string) => {
  const words = t.replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean);
  return words.length > 0 && words.every((w) => TAKE.has(w)) && !/^(?:is|do you|will)\b/.test(t) && !(/\bmy\b/.test(t) && !/^(?:yes|yeah|yep|haan?|sure)\b|\b(?:replace|swap)\b/.test(t))
    && /\b(?:yes+|yep|yeah|yup|y|ya|haan?|haa|ok+|okay|sure|go ahead|do it|add|replace|swap|want|like|take|wahi|chalega|perfect|great|theek|thik|done|that|confirm|order (?:it|this|that|now))\b/.test(t);
};
const CHEAPEST = says(/\b(?:cheapest|sabse (?:sasta|saste|kam))\b/);
const CHEAPER = says(/\b(?:cheaper|less expensive|(?:too|very|so) (?:expensive|costly|much|pricey)|costly|mehnga|sasta|saste|cheapest)\b/);
const DEAR = says(/\b(?:too|very|so) (?:expensive|costly|much|pricey)\b|\bcostly\b|\bmehnga\b/);
const MILDER = says(/\b(?:less spicy|milder|mild (?:one|it|1|wala|wali)|too spicy|not so spicy|kam (?:teekha|mirch|spicy))\b/);
const HOTTER = says(/\b(?:spicier|more spicy|(?:aur|zyada) teekha)\b/);
/** "Which one is milder?" asks for a comparison and changes nothing. */
const WHICH = /\b(?:which|kaun ?s[aie]|kon ?s[aie]|difference|farak|fark)\b/;
const FASTER = says(/\b(?:faster|quicker|sooner|fastest)\b/);
/** "Something else that's cheap" sorts by price, and does not have to be cheaper than the last one. */
const CHEAP = says(/\b(?:cheap|budget friendly|affordable)\b/);
const OTHER = near(/\b(?:(?:something|anything) (?:else|different)|other options?|(?:another|different) (?:option|dish|one)|show me (?:another|more|other)|what else|kuch aur|koi aur|kuch dusra|not this(?: one)?|1 more (?:option|dish))\b/);
const NO_MORE = /\bno changes?\b|\bnothing (?:else|more)\b|\bthat'?s (?:all|it)\b|\bthats (?:all|it)\b|\bbas\b(?! ?\d)|(?:don't|dont|do not|no) (?:want|need)[a-z ]* (?:else|more)\b|\bkuch (?:aur )?nahi\b|\baur (?:kuch )?nahi\b/;
const STOP = /\bnever ?mind\b|\bnvm\b|\b(?:come|get) back later\b|\b(?:bye|maybe later|some other time|another time|next time|not today|later actually)\b|\bforget (?:it|that|about it)\b|\bnot now\b|\brehne d[oe]\b|\bleave it\b|\bdrop it\b|(?:don't|dont|do not) (?:order|place|want)|\b(?:nahi|nahin) (?:chahiye|karna)\b|\border mat\b|\bmat karo\b/;
/** A complaint about the total. */
const OVER = /\b(?:over|above|exceeds?|more than|crosses|zyada|jyada|bahar)\b.*\bbudget\b|\bbudget\b.*\b(?:over|above|exceed\w*|zyada|jyada|bahar|cross\w*)\b/i;
/** "What else is there?" asks for ideas and keeps the cart. "Something else" and "not this, anything else" are wishes to swap. */
const MORE_IDEAS = /^(?!.*\b(?:not|no|nahi|don['’]?t|instead|change|swap|replace)\b).*(?:\bwhat(?:['’]s| is)? else\b|\banything else\b.*(?:\?|\b(?:good|nice|there|tasty|here|available)\b)|\bother options?\b.*\?)/is;
const CLEAR = says(/\b(?:clear|empty) (?:all|everything|it all|sab)\b|\b(?:clear|empty|reset)\b.*\bcart\b|\bstart (?:over|again|fresh)\b|\bcart khali\b|\bcancel (?:all|everything|it all|the cart|sab)\b|\b(?:remove|delete) (?:all|everything|sab)\b|\bsab (?:hata|cancel|nikal)|\b(?:remove|delete|cancel) (?:the |my )?(?:whole|full|entire) (?:order|cart)|\bwhole (?:order|cart|list) (?:hata|cancel|remove|nikal)/);
const REMOVE = says(/\b(?:remove|delete|take out|hata|hatao|nikal|nikalo)\b/);
const CANCEL = says(/\bcancel\b/);
const IS_CANCELLED = /^\W*(?:(?:so|and|ok|okay|hey|genie|wait) )*(?:(?:is|was) (?:my|the|that) order cancell?ed|has (?:my|the|that) order been cancell?ed|did (?:you|u) cancel (?:it|(?:my|the|that) order)|(?:did )?(?:my|the) order (?:get )?cancell?ed|(?:(?:my|mera) )?order cancel ho (?:gaya|gya)(?: kya)?)(?: (?:or not|yet))?\W*$/i;
const STATUS: Record<string, string> = { PLACED: 'placed and not cancelled', ACCEPTED: 'accepted by the restaurant and not cancelled', PREPARING: 'being cooked', OUT_FOR_DELIVERY: 'on its way', DELIVERED: 'already delivered' };
const KEPT = 'I haven’t cancelled anything. Say **clear my cart** if you don’t want it.';
const CHANGE = says(/\b(swap|instead|replace|change)\b/);
/** "No", "not yet" and "wait" answer "Shall I place it?" with a no. */
const NO_WORDS = new Set("no nope nah nahi nahin nhi na not yet wait ruko ruk jao hold on abhi thanks thank you later maybe actually now sorry sec second minute moment hmm yaar bhai arre pls please ok okay let lets me think thinking lemme sure just a i ill i'll will decide check checking first with everyone my wife husband friend friends ask it".split(' '));
const saysNo = (t: string) => { const w = t.replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean); return w.length > 0 && w.every((x) => NO_WORDS.has(x)) && /\b(?:no|nope|nah|nahi|nahin|nhi|not|wait|ruko|hold on|later|think|thinking|ask|check|checking|decide)\b/.test(t); };
/** Is any of this real, and what does it cost? "Is this real paneer?" is about a dish. */
const REAL = new RegExp([
  '\\b(?:is|are) (?:this|these|it|they|the|your|those)(?: [a-z]+){0,2} (?:real|fake|made[ -]?up|genuine|a demo)(?: (?:or .*|restaurants?|places?|app|site|data|food|orders?|ones?))?\\W*$', '\\b(?:real|fake|asli|nakli) (?:restaurants?|places?|khana|orders?|app|delivery|money)\\b',
  '\\b(?:really|actually|sach ?m[ue]c?h?|sach me[in]*|sachi)\\b.*\\b(?:deliver\\w*|come|arrive|aayega|ayega|aaega|milega)\\b', '\\bwill (?:i|we) (?:be|get) charged\\b', '\\b(?:do|have|need) (?:i|we)?(?: have| need)? ?to pay\\b', '\\bhow (?:do|can|will) (?:i|we) pay\\b',
  '\\b(?:upi|cod|cash on delivery|paytm|gpay|phonepe|(?:credit|debit) card)\\b',
].join('|'));

/** Restaurants get no notes from this app, so Genie must not pretend that it passed one on. */
const NOTE = /\b(?:no|without|less|extra|more|kam|zyada|bina|double) (?:onions?|garlic|chutney|sauce|spice|salt|sugar|ice|oil|coriander|dhaniya|mayo|cheese|gravy|cutlery|butter|ghee|cream)\b|\b(?:onions?|pyaaz|garlic) (?:mat|nahi|kam)\b|\bring the bell\b|\bcall (?:me|when)\b|\bwell done\b|\bcrispy\b|\b(?:jaldi|hurry|asap)\b/;
/** "Suggest some dinner" wants to choose. "Dinner for two under 600" leaves the choice to Genie. */
const IDEAS = /\b(?:suggest\w*|recommend\w*|ideas?|options?|batao|bataiye|(?:what|whats|wats|what's|wat's)(?: is| are)? (?:good|nice|best|there)|what (?:should|can|do) (?:i|we) (?:eat|have|get|order)|kya (?:khau|khaun|khaye|khaen|mangau|mangaun|mangwau|order kar\w*)|help me (?:choose|pick|decide)|(?:can'?t|cant|cannot) decide|show me)\b/;
const THANKS = /^(?:(?:ok|okay|great|cool|nice|perfect) )*(?:thanks|thank you|thx|shukriya|dhanyavad)\b/;
const NTH = '(?:first|1st|pehla|pehli|second|2nd|dusra|dusri|third|3rd|teesra|teesri)';
/** "2", "the second one": which row of a list was picked, or 0. */
export const pickedRow = (text: string) => Number(text.toLowerCase().trim().match(PICKED)?.[1]) || (FIRST.test(read(text).t) ? order(read(text).t) : 0);
/** "The first one", but not "hold on a second" or "first let me ask". */
const FIRST = new RegExp(`\\b${NTH} (?:it|1|one|option|wala|wali|dish)\\b|^(?:(?:ok|okay|yes|the|mm+|hmm+|please|pls) )*${NTH}(?: (?:please|pls|hi|x ?\\d+))*$`);
/** "2" or "option 2" after a numbered list. */
const PICKED = /^(?:(?:ok|okay|yes|the|option|number|no|#) ?)*([1-3])(?: (?:please|pls|wala|it|one))*$/;

/** "Is Spice Junction 13 open?", "check if dosa junction is open", "spice junction 13 khula hai". */
const OPEN = /^(.*\b(?:is|are|isn['’]?t|if|does) )?(?:the )?(.+?)(?: (?:place|restaurant|is|still|even|currently|right now|now))* (?:open|closed|close(?! to| by)|khul[aei]|band hai)\b/is;
/** "Is it open?" means the restaurant that the chat is about. "Are you open?" and "is anything open?" name none. */
const THERE = /^(?:it(?:['’]?s)?|they(?:['’]?re)?|(?:this|that)(?:['’]?s)?|(?:this |that )?(?:restaurant|place|shop|kitchen))$/i;
const NOWHERE = /^(?:you|u|we|i|my|your|any\w*|all|every\w*|there|still|now|restaurants|places|kitchen|shop|some\w*|(?:the )?orders?|offer|what\w*|which\w*|who)\b/i;
/** Words that ask for more than the opening hours. */
const DO_THIS = /\b(?:order|add|get|give|buy|make|change|swap|replace|remove|cancel|clear|want|need|chahiye|mangwa\w*|place it|book|send|from)\b/i;

/** The reply to "not yet". The order stays in the cart, and an explicit "ok, place it" after this counts. */
export const PAUSED = 'OK, I haven’t ordered anything.';
/** "Actually no, he's not coming" takes back the last change of a number. */
const UNDO = /\bundo\b|\bgo back\b|\brevert\b|\bpehle jaisa\b|\b(?:is|are|'s|'re)n?(?:'t| not)(?: (?:coming|joining|eating|hungry)| anymore)?[ .!]*$|\bnot (?:coming|joining)\b|\bnahi aa (?:raha|rahi|rahe)\b/;
const DOUBLE = /\bdouble (?:it|that|them|kar|karo|kardo|the|my)\b|§\d+ (?:ko )?double\b|\bdugna\b/;
const PLACED = /^Order \*\*(.+?)\*\* is placed/;
const NO_NOTES = 'I can’t pass notes to the kitchen or the rider in this app, so please tell the restaurant yourself.';

/** "Veg wala 2" and "the veg one" mean the dish in the cart with that word in its name, if there is only one. */
function inCartWords(text: string, items: Line[]) {
  return text.replace(/\b(?:the )?(non[ -]?veg|veg) (?:wala|wali|wale|one)\b/gi, (all, kind: string) => {
    const veg = kind.toLowerCase() === 'veg';
    const named = items.filter((i) => nameWords(i.name).includes('veg'));
    const lines = items.length < 2 ? [] : veg && named.length === 1 ? named : items.filter((i) => (i.veg_type === 'veg') === veg);
    const only = items.length === 1 && veg === (items[0].veg_type === 'veg') ? items : lines;
    return only.length === 1 ? baseName(only[0].name) : all;
  });
}

const SORT = /\b(chicken|egg|mutton|paneer|fish|prawn|veg)\b(?: (?:wala|wali|wale|one)\b)?/gi;
const HEAD = new Set(['biryani', 'roll', 'thali', 'curry', 'noodle', 'salad', 'rice', 'dosa']);
/** After "biryani for 3", a message with only "chicken", or "veg or chicken?", is about that biryani. */
function bySort(text: string, before: History, items: Line[]) {
  const sorts = [...text.matchAll(SORT)];
  if (!sorts.length || text.split(/\s+/).length > 8 || !read(text).dishes.every((d) => d.act === 'want' && d.words.length === 1 && d.words[0].match(SORT))) return text;
  const since = before.slice(before.findLastIndex((m) => m.role === 'assistant' && PLACED.test(m.text)) + 1).filter((m) => m.role === 'user').flatMap((m) => read(m.text).dishes);
  const head = since.findLast((d) => d.act !== 'drop' && d.words.length === 1 && HEAD.has(d.words[0]))?.words[0];
  const stated = statedConstraints([text]);
  if (!head || stated.diet || stated.allergens?.length || sorts.every(([, x]) => items.some((i) => nameWords(i.name).includes(x.toLowerCase())))) return text;
  const alone = sorts.length === 1;
  if (alone && isAsking(text) && !/^\W*\w+\W*$/.test(text)) return text;
  const instead = alone && items.length === 1 && nameWords(items[0].name).includes(head) && !/\?|\d|\b(?:add|also|too|bhi|aur|and|more|extra|plus|one more)\b/i.test(text);
  return text.replace(SORT, (_, sort) => `${instead ? 'make it ' : ''}${sort} ${head}`);
}

/** "No roti? ok then add 2 chole bhature" ends with a request. The question before it needs no answer. */
function afterQuestion(text: string) {
  const at = text.lastIndexOf('?');
  const rest = text.slice(at + 1).trim();
  return at > 0 && rest && read(rest).dishes.some((d) => d.act !== 'keep') && !isAsking(rest) ? rest : text;
}

/** "Skip the vada pav, only bhaji. Total?" is a change, and the order that follows answers the question. */
function beforeQuestion(text: string) {
  const [, first, tail] = text.match(/^(.+[.,!])\s*([^.,!?]*\?+)$/s) ?? [];
  if (!first || !/\b(?:total|how much|kitn[ae]|bill|time|how long|ok|okay|right|theek|done)\b/i.test(tail) || isAsking(first)) return text;
  const r = read(first);
  return r.count || r.only || r.swap || r.dishes.some((d) => d.n !== undefined || d.act === 'drop' || d.act === 'add') ? first : text;
}

async function respond(history: History, call: Call, cart: any, next: Aside): Promise<string> {
  const before = history.slice(0, -1);
  const mine = before.filter((m) => m.role === 'user').map((m) => m.text);
  // After a tap on "up to ₹456", the request before it is read again, with that one limit changed.
  const loosened = sameBut(history);
  const said = history.at(-1)!.text;
  const split = splitQuestion(beforeQuestion(afterQuestion((loosened?.wish ?? said).trim())));
  next.question = split.question;
  next.about = split.about;
  const text = bySort(inCartWords(split.text, cart.items ?? []), before, cart.items ?? []);
  const lastReply = loosened ? '' : before.findLast((m) => m.role === 'assistant')?.text ?? '';
  const items: Line[] = cart.items ?? [];
  const r = read(text, 1500, mine.join('. ').toLowerCase());
  const t = r.t;
  const f = parseRequest(text, r);
  if (loosened) for (const x of [f, r]) Object.assign(x, loosened.change);
  /** The message that the price came from, which says whether it is for each plate. */
  const priced = loosened?.priced ?? text;
  const { quantity: _, query: __, ...filters } = f;
  // "Raita nahi hai?" asks for it, and does not take it out.
  if (/\?/.test(text) && r.dishes.length === 1 && /§0 (?:nahi|nahin|nhi) (?:hai|h|mil\w*)\b/.test(t)) r.dishes[0].act = 'want';
  const wanted = r.dishes.filter((d) => d.act === 'want' || d.act === 'add');
  const saved = await call('__saved', {}); // limits from an earlier chat about this cart
  /** The kind of food that was asked for, and holds for what is looked for now. */
  const food = foodKind(history, saved.kind);
  const isFood = (d: { veg_type: string; jain_friendly?: boolean; allergens: string[] }) => !food || (food === 'egg' ? d.veg_type === 'egg' : d.veg_type === 'veg' && (food !== 'jain' || d.jain_friendly !== false) && (food !== 'vegan' || !d.allergens.includes('dairy')));
  const vegFood: Kind | undefined = food && food !== 'egg' ? 'veg' : undefined;
  const meatEater = Boolean(food) && (await call('__me', {})).diet === 'nonveg';
  /** "veg " before a dish that was not found, so that nobody thinks there is none at all. */
  const ofKind = (name: string) => (meatEater && vegFood && !/\b(?:veg|jain|vegan)/i.test(name) && !name.toLowerCase().split(' ').some((w) => MEAT_NAME.test(w)) ? (food === 'jain' ? 'Jain ' : food === 'vegan' ? 'vegan ' : 'veg ') : '');
  /** A search that leans on a kind the message does not say is told in the reply. */
  const relies = () => { if (vegFood && r.kind !== 'veg' && !/\b(?:veg\w*|jain|egg ?less)\b/i.test(text)) next.kept = food; };
  const restaurant = placeIn(text);
  // "Masala dosa from Chaat Hub 1" is not the dosa from Sweet Corner 85 that is in the cart.
  const elsewhere = Boolean(restaurant && cart.restaurant && !cart.restaurant.name.toLowerCase().startsWith(restaurant.toLowerCase().trim()));
  const lineFor = (d: Named) => (elsewhere && r.dishes.includes(d) && (d.act === 'want' || d.act === 'add') ? undefined : items.findLast((l) => fits(l, d)));
  const last = current();
  const chat = readChat([...mine, loosened ? said : text], '', saved);
  next.unsure = worthAsking(text) ? chat.unsure : [];
  next.liftedKind = !foodKind(history, saved.kind) && Boolean(foodKind(history.slice(0, -1), saved.kind));
  // While a food is in doubt, or its question has no answer, nothing with it is offered.
  const doubted = [...new Set([...next.unsure, ...unanswered(history), ...heldBack(history, worthAsking).allergens])];
  if (doubted.length) { const plain = call; call = (name, args) => plain(name, /^(?:search_restaurants|get_menu)$/.test(name) ? { ...args, exclude_allergens: doubted } : args); }
  next.diet = chat.unsureDiet;
  const left = chat.still.allergens.filter((a) => !next.unsure.includes(a));
  if (left.length) next.still = `I’m still leaving out ${allergyNames(left)}, as you asked. If that has changed, say **${allergyNames(left)} ${left.length > 1 ? 'are' : 'is'} fine**.`;
  else if (chat.still.diet) next.still = `I’m still keeping this order ${chat.still.diet === 'veg' ? 'vegetarian' : chat.still.diet}, as you asked. If that has changed, say **I eat meat**.`;
  const blocked = items.filter((i) => chat.others.some((a) => dishHasAllergen(i, a)));
  const waiting = blocked.length ? `Your cart has ${listed(items)}. I can’t order it yet, because ${and(blocked.map((i) => `**${i.name}**`))} ${blocked.length > 1 ? 'contain' : 'contains'} ${allergyNames(chat.others.filter((a) => blocked.some((i) => dishHasAllergen(i, a))))}.`
    : last ? `Your order of ${listed(items)} for ${rupees(cart.total)} is still waiting. Reply **yes** to place it, or tell me what to change.` : '';
  const then = waiting && `\n\n${waiting}`;
  // Next to an offer of another dish, a yes could mean either. So it is not a way to place the order here.
  const aside = last && !blocked.length ? `\n\nYour cart still has ${listed(items)} for ${rupees(cart.total)}. Say **check out** when it is right.` : then;

  // ---------------------------------------------------------------- helpers

  /** The dish the chat is about: the one named or changed last, not simply the last line of the cart. */
  /** What "it" means. A warning counts only the first time: after "and one chikki", "make it 2" is about the chikki. */
  function current(): Line | undefined {
    for (let i = before.length - 1; i >= 0 && items.length > 1; i--) {
      const m = before[i];
      const names = m.role === 'assistant'
        ? [...m.text.matchAll(/I (?:swapped \*\*.+?\*\* for (?:a different )?|changed )\*\*(.+?)\*\*|\*\*([^*]+)\*\* contains/g)].filter((x) => !x[2] || !before.slice(0, i).some((e) => e.role === 'assistant' && e.text.includes(x[0]))).map((x) => items.find((l) => l.name === (x[1] ?? x[2])))
        : read(m.text).dishes.filter((d) => d.act !== 'drop').map(lineFor);
      const found = names.filter((l): l is Line => Boolean(l));
      if (found.length) return found.at(-1);
    }
    return items.at(-1);
  }
  const tooMany = (name: string) => `One order can have up to ${MAX_QUANTITY} of a dish. Would you like ${MAX_QUANTITY}? Say **${MAX_QUANTITY} ${baseName(name).toLowerCase()}**.`;
  /** Puts dishes from one restaurant in the cart. `replace` empties a cart from another restaurant, so the user must have agreed to that. */
  const put = async (picks: Pick[], replace = false) => {
    const once: Pick[] = [];
    for (const p of picks) { const same = once.find((x) => x.dish.dish_id === p.dish.dish_id && !x.more === !p.more); if (same) same.quantity += p.quantity; else once.push({ ...p }); }
    for (const [i, p] of once.entries()) {
      const added = await call('add_to_cart', { dish_id: p.dish.dish_id, quantity: p.quantity, mode: p.more ? 'add' : 'set', replace_cart: (replace && i === 0) || undefined });
      const theirs = added.error ? chat.others.filter((a) => dishHasAllergen(p.dish as any, a)) : [];
      if (theirs.length) return `**${p.dish.name}** contains ${allergyNames(theirs)}, so I can’t add or change it while the whole order has to be free of that. Say **${allergyNames(theirs)} ${theirs.length > 1 ? 'are' : 'is'} fine for the rest of us** if they won’t eat it, and then ask me again.`;
      if (added.error) return added.error.message as string;
    }
    return '';
  };
  const remove = async (lines: Line[]) => { for (const l of lines) await call('add_to_cart', { dish_id: l.dish_id, quantity: 0, mode: 'set' }); };
  const show = async (note = '') => {
    const order = await preview(call, chat.others);
    // "For 3 people, 600 max" about a dish that costs more than that: change the number, and say it goes over.
    const max = f.max_price && !r.dishes.length && !EACH.test(priced) ? f.max_price : toldMax;
    const over = max ? Number(order.match(/\*\*Total ₹([\d,]+)/)?.[1].replace(/,/g, '')) - max : 0;
    return [note, order, over > 0 && `That is ${rupees(over)} over your ${rupees(max!)}. Say **something cheaper** to change it.`].filter(Boolean).join('\n\n');
  };
  /** The price that the chat last gave for a dish: "**Idli Sambar** from **Sweet Corner 85**, ₹286", "**Idli Sambar** costs ₹286". */
  const priceSaid = (name: string, place: string) => {
    const [n, p] = [name, place].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`\\*\\*(?:\\d+ × )?${n}\\*\\*(?: from \\*\\*${p}\\*\\*)?[^*₹\\n]{0,40}₹([\\d,]+)`, 'g');
    return Number(before.filter((m) => m.role === 'assistant').flatMap((m) => [...m.text.matchAll(re)]).at(-1)?.[1].replace(/,/g, '')) || undefined;
  };
  /** One restaurant can sell the same dish name at several prices. The one that the chat showed is meant. */
  const find = async (name: string, place: string, price = priceSaid(name, place)): Promise<Dish | undefined> => {
    const [spot] = (await call('search_restaurants', { query: `${name} ${place}`, limit: 1 })).restaurants ?? [];
    const same = (spot?.matching_dishes ?? []).filter((d: any) => d.name === name) as Dish[];
    if (!price || !same.length || same.some((d) => d.price === price)) return same.find((d) => d.price === price) ?? same[0];
    const list = (await call('get_menu', { restaurant_id: spot.restaurant_id })).dishes ?? [];
    return list.find((d: any) => d.name === name && d.price === price && d.safe_for_you) ?? same[0];
  };
  /** "for two under ₹600" limits the whole order, not each plate. */
  const perPlate = (want: Filters, said: string, plates: number): Filters => (want.max_price && plates > 1 && !EACH.test(said)
    ? { ...want, max_price: Math.floor(want.max_price / plates) } : want);
  /** "3 veg and 1 egg biryani": with several dishes, the word veg belongs to one of them. */
  const kindOf = (d?: Named): Kind | undefined => (d?.words.some((w) => MEAT_NAME.test(w)) ? undefined : vegFood) ?? d?.kind ?? (r.dishes.length > 1 ? undefined : r.kind);
  const search = async (query: string | undefined, want: Filters, limit: number, kind: Kind | undefined) => {
    if (kind === 'veg') relies();
    const found = await call('search_restaurants', { ...want, query: [query, restaurant].filter(Boolean).join(' ') || undefined, limit, veg_only: kind === 'veg' || undefined });
    const all = (found.restaurants ?? []).flatMap((p: any) => p.matching_dishes.map((d: any) => ({ ...d, r: p }))) as (Dish & { r: any })[];
    const options = kind === 'veg' ? all.filter(isFood) : all;
    return { found, options: kind === 'nonveg' ? options.filter((d) => d.veg_type === 'nonveg') : options };
  };
  // Nobody means a dessert when they ask for lunch, or for something cheaper than a dal, unless they say so.
  const mealsFirst = (a: any, b: any) => Number(a.r.cuisine === 'Desserts') - Number(b.r.cuisine === 'Desserts');
  let menu: any;
  /** Dishes from the restaurant the cart is already from, so nothing has to be dropped. */
  const fromHere = async (words: string[], want: Filters, kind: Kind | undefined, unsafe = false) => {
    if (!cart.restaurant || want.max_eta_minutes) return [];
    if (kind === 'veg' && !unsafe) relies();
    menu ??= await call('get_menu', { restaurant_id: cart.restaurant.restaurant_id });
    if (menu.error || !menu.restaurant.is_open || (want.cuisine && want.cuisine !== menu.restaurant.cuisine)) return [];
    return (menu.dishes as (Dish & { safe_for_you: boolean; blocked_because: string[] })[]).filter((d) => (unsafe ? !d.safe_for_you : d.safe_for_you) && fits(d, { words, kind }) && !items.some((i) => i.dish_id === d.dish_id) && (unsafe || kind !== 'veg' || isFood(d))
      && d.price <= (want.max_price ?? Infinity) && d.spice_level >= (want.min_spice ?? 0) && d.spice_level <= (want.max_spice ?? 5))
      .sort((a, b) => b.rating - a.rating).map((d) => ({ ...d, r: menu.restaurant }));
  };
  const offerText = (d: any, instead = '') => `${instead}The closest safe option is **${d.name}** from **${d.r.name}** for ${rupees(d.price)}, about ${d.eta_minutes} minutes away. Would you like that instead?`;
  const whyNot = (found: any) => { const x = found.excluded_for_safety?.examples?.[0]; return x ? `: ${x.dish} ${x.reason}` : ''; };
  /** The search says why when it can: closed, over the price or the time, or a cuisine that this city does not have. */
  const reason = (found: any) => (found.warnings ?? []).filter((w: string) => /is closed and|safe match|^No restaurant in/.test(w)).join(' ');
  const platesWanted = () => Math.max(1, wanted.length ? wanted.reduce((n, d) => n + (d.n ?? r.people ?? 1), 0) : r.people ?? 1);
  /** The restaurant they named. `text` says what is wrong with it: closed, or not in this city. */
  const visit = async (name: string) => {
    const found = await call('search_restaurants', { query: name, include_closed: true, limit: 5 });
    const same = (p: any) => p.name.toLowerCase().replace(/ \d+$/, '') === name.toLowerCase().replace(/ \d+$/, '') && (!/\d$/.test(name) || p.name.toLowerCase() === name.toLowerCase());
    const places = (found.restaurants ?? []).filter(same);
    const shut = reason(await call('search_restaurants', { query: name }));
    const open = places.filter((p: any) => p.is_open);
    return { places: open, text: open.length ? '' : / is closed /.test(shut) ? shut : found.match === 'full' ? `**${title(name)}** has nothing that fits your diet and allergies.` : `I couldn't find a restaurant called **${title(name)}** in ${found.city}.` };
  };
  /** The same. When the user gave one amount for several plates, the answer is about that amount, not about one plate. */
  const why = (found: any, plates = platesWanted()) => {
    const cheapest = reason(found).match(/cheapest safe match is (.+?) from (.+?), at ₹(\d+)/);
    return f.max_price && plates > 1 && cheapest && !EACH.test(priced)
      ? `The cheapest safe match is **${cheapest[1]}** from **${cheapest[2]}**, and ${plates} of them cost ${rupees(plates * Number(cheapest[3]))}. That is over your ${rupees(f.max_price)}.` : reason(found);
  };
  const tipFor = (found: any, plates: number, kind: Kind | undefined) => (kind === 'nonveg' ? '' : loosenTip(found.loosen, plates, EACH.test(priced)));
  const none = async (found: any, names: string[], plates = platesWanted(), kind = vegFood ?? r.kind) => {
    const said = why(found, plates) || `I couldn't find ${names.length ? `${names.map((n) => `${ofKind(n)}**${title(n)}**`).join(' or ')} in ${found.city}` : 'a safe match'}${f.max_price ? ` for ${rupees(f.max_price)}` : ''}${whyNot(found)}.`;
    const tip = tipFor(found, plates, kind);
    const all = [said, tip].filter(Boolean).join(' ');
    if (last) return `${all} Your cart still has ${listed(items)}. You can name another dish.`;
    const ideas = await suggest();
    return ideas.includes(LISTED) ? `${all}\n\n${ideas}` : `${all} Would you like something else${reason(found) || tip ? '' : ', such as a different dish or a higher budget'}?`;
  };
  const askReplace = (picks: Pick[], place: string) =>
    `Your cart has ${listed(items)} from **${cart.restaurant.name}**, and one order can only come from one restaurant. Should I replace it with ${and(picks.map((p) => `**${p.quantity} × ${p.dish.name}**${p.dish.price ? ` at ${rupees(p.dish.price)}${p.quantity > 1 ? ' each' : ''}` : ''}`))} from **${place}**?`;
  const choose = async (name: string, place: string, quantity: number, gone = 'Which dish would you like?', price?: number) => {
    const dish = await find(name, place, price);
    if (!dish) return `**${name}** isn’t available any more. ${gone}`;
    if (quantity > MAX_QUANTITY) return tooMany(name);
    if (last && cart.restaurant.name !== place) return askReplace([{ dish, quantity }], place);
    return (await put([{ dish, quantity }])) || show();
  };

  /** The earlier message that asked for food, for "something cheaper" and for how many when an offer is accepted. */
  const request = before.findLast((m) => m.role === 'user' && hasDetail(m.text) && !tweaks(read(m.text).t));
  const asked = request ? read(request.text) : undefined;
  // "4 log hai, 1500 total" still counts for a dish named two messages later, until an order is placed.
  const told = before.slice(before.findLastIndex((m) => m.role === 'assistant' && PLACED.test(m.text)) + 1).filter((m) => m.role === 'user').map((m) => read(m.text));
  const toldPeople = last ? undefined : told.findLast((x) => x.people)?.people;
  const toldMax = f.max_price ? undefined : told.findLast((x) => x.max_price && !x.each)?.max_price;
  const askedFor = asked?.dishes.find((d) => d.act !== 'drop' && d.act !== 'keep');
  const offer = lastReply.match(OFFER);
  const swapAll = lastReply.match(REPLACE);
  const refused = refuses(t);

  // --------------------------------------------- the answer to our question
  // A yes here is about the dish we named, never about the order before it.

  /** "Yes, spicy is fine for me" and "yes replace it with the gulab jamun" both accept what we named. */
  const agrees = (names: string) => !refused && (takesIt(t) || (/^(?:yes|yeah|yep|haan?|sure)\b/.test(t) && !/\bbut\b/.test(t) && !r.count && !tweaks(t)) || (CHANGE(t) && wanted.length > 0))
    && wanted.every((d) => d.words.every((w) => nameWords(names).includes(w)));
  const tapped = history.at(-1)!.text.trim().match(AGAIN)?.[1];
  if (tapped) return reorder(tapped.toUpperCase());
  const redo = lastReply.match(SWAP_ORDER);
  const mayCancel: any[] = /\bcanc/i.test(history.at(-1)!.text + lastReply) ? [...((await call('__orders', {})).orders ?? [])].reverse() : []; // the oldest first
  // "Cancel" after "should I replace it?" keeps the cart. It is about that question and maybe a placed order, so the cart is not offered in the same reply.
  if (last && (redo || swapAll) && /\bcanc/.test(t) && !wanted.length && !isAsking(text) && !/\b(?:cart|all|everything|sab|twg\w*|don'?t|not|never|mat)\b/.test(t)) {
    const open = mayCancel.some((o) => o.can_cancel);
    if (clearRequest(history.at(-1)!.text.replace(/^\W*(?:no|nope|nah|nahi)\b/i, '')) || (!open && /\border\b/.test(t))) {
      if (open) return `OK, I kept your cart. ${which()}`;
      const late = mayCancel.findLast((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
      return late ? `${tooLate(late)} I kept your cart.` : 'OK, I kept your cart. Nothing was ordered.';
    }
  }
  if (redo) {
    // A number is a new amount only when the order is one dish. Without one, the amount in our question stands.
    const one = redo[1].match(/^\*\*(\d+) × [^*]+\*\*$/)?.[1];
    const amount = one ? r.count?.n || Number(one) : undefined;
    // "How much is that?" and "will that empty my cart?" are about the order we asked about, not the cart. So we ask again.
    if (last && isAsking(text) && !r.dishes.length) {
      const goes = /\b(?:empty|clear|remove|replace|lose|delete|gone|khali|hat)\w*\b/.test(t);
      if (goes || (/\b(?:how much|cost|price|total|bill|amount|kitn[ae])\b/.test(t) && !/\b(?:cart|my order)\b/.test(t))) {
        const again = await reorder(redo[2], amount);
        return goes && SWAP_ORDER.test(again) ? `Yes. If you say yes, ${listed(items)} would go. Nothing has changed so far. ${again}` : again;
      }
    }
    if (agrees(redo[1]) && (one || !r.count)) return reorder(redo[2], amount, true);
    if (last && r.count && !r.dishes.length && !refused) return `I haven’t changed anything. Say yes first, then tell me the new amount. ${askAgainOrder(redo[1], redo[2])}`;
  }
  if (swapAll && (agrees(swapAll[1]) || (r.count?.how === 'set' && !r.dishes.length && !refused))) {
    const picks: Pick[] = [];
    for (const m of swapAll[1].matchAll(/\*\*(\d+) × (.+?)\*\*/g)) {
      const dish = await find(m[2], swapAll[2]);
      if (!dish) return `**${m[2]}** isn’t available any more, so I kept your cart.${then}`;
      picks.push({ dish, quantity: r.count?.n || Number(m[1]) });
    }
    return (await put(picks, true)) || show();
  }
  if (offer && (agrees(offer[1]) || (r.count?.how === 'set' && r.count.n > 0 && !r.dishes.length && !refused))) {
    return choose(offer[1], offer[2], r.count?.n ?? wanted[0]?.n ?? (Number(lastReply.match(/Would you like (\d+) × \*\*/)?.[1]) || (askedFor?.n ?? asked?.people ?? 1)));
  }
  // "Cancel my order" is no answer to "replace it?" while a placed order can still be cancelled. The part about placed orders answers it.
  const meansPlaced = /\bcanc/.test(t) && /\b(?:order|twg)/.test(t) && ((await call('__orders', {})).orders ?? []).some((o: any) => o.can_cancel);
  const cancelsAll = /\bcanc/.test(t) && /\b(?:cart|all|everything|sab)\b/.test(t); // "cancel my cart" empties it, further down
  if (last && (swapAll || offer || redo) && refused && !meansPlaced && !cancelsAll && !wanted.length && !r.count && !isAsking(text) && !tweaks(t)) return show('OK, I kept your cart.');
  if (offer && !last && refused && !wanted.length && !tweaks(t) && !isAsking(text)) return r.count ? `Would you like ${r.count.n} × **${offer[1]}** from **${offer[2]}**? Reply **yes**, or name another dish.` : 'No problem. Which dish or cuisine would you like instead?';
  // "Will that empty my cart?" right after "Should I replace it?"
  if (last && swapAll && isAsking(text) && /\b(?:empty|clear|remove|replace|lose|delete|gone|khali|hat)\w*\b/.test(t)) return `Yes. If you say yes, ${listed(items)} would go. Nothing has changed so far. Should I replace it with ${swapAll[1]} from **${swapAll[2]}**?`;
  const limit = lastReply.match(LIMIT);
  if (limit && !r.dishes.length && (takesIt(t) || r.count?.how === 'set')) return respond([...before, { role: 'assistant', text: '' }, { role: 'user', text: r.count ? `${r.count.n} ${limit[1].replace(/^\d+ /, '')}` : limit[1] }], call, cart, next);
  if (showsList(lastReply) && !r.dishes.length) {
    const nth = Number(text.toLowerCase().trim().match(PICKED)?.[1]) || (FIRST.test(t) ? order(t) : 0);
    const row = [...lastReply.matchAll(ROW)][nth - 1];
    if (row) return choose(row[1], row[2], r.count && !PICKED.test(text.toLowerCase().trim()) ? r.count.n : plates(t) ?? asked?.people ?? 1);
    if (!last && !tweaks(t) && !hasDetail(text) && !f.max_price) {
      if (/\b(?:better|best|rated|rating|top)\b/.test(t)) {
        const [top] = [...lastReply.matchAll(ROW)].sort((a, b) => Number(b[3] ?? 0) - Number(a[3] ?? 0));
        if (top?.[3]) return `**${top[1]}** has the highest rating of these, ${top[3]} of 5. Would you like **${top[1]}** from **${top[2]}**?`;
      }
      if (/^(?:(?:hmm+|ok|okay|um+|mm+)[ ,]*)*(?:no|nope|nah|nahi)\b/.test(t)) return suggest();
      if (takesIt(t)) return 'Which one? Say **the first one**, **the second one** or **the third one**.';
    }
  }

  // "Say **add pav bhaji** if you want it", and they say "ok one of that too".
  const [, verb, tip] = lastReply.match(/Say \*\*(add|swap it for) (.+?)\*\* if you want it/) ?? [];
  if (tip && !r.dishes.length && !asks(text) && /\b(?:wo|woh|ye|yeh|that|it|this|isko|usko) (?:bhi|too|also|as well)\b|\b(?:add|include) (?:it|that|this|1|2|3)\b|\b(?:ye|wo|woh) (?:add|daal)\b|\b(?:wo|woh|ye|yeh|that) (?:wala|wali|it|1)\b/.test(t)) {
    const n = Number(t.match(/\b\d{1,2}\b/)?.[0]) || (verb === 'add' ? 1 : '');
    return respond([...before, { role: 'assistant', text: '' }, { role: 'user', text: `${verb} ${n} ${tip}` }], call, cart, next);
  }

  // ------------------------------------------------------ a yes to the order

  if (last && agreesTo(text, cart) && !asksCancel(lastReply)) { // a yes to "Do you want to cancel this order?" never buys the cart
    const state = await call('__pending_confirmation', {});
    if (!state.confirmation_id || !state.shown) return show(state.confirmation_id && lastReply.includes('Reply **yes** to') ? 'Your cart or profile changed since I showed you the order, so please check it again.' : '');
    const order = await call('place_order', { confirmation_id: state.confirmation_id, acknowledge_over_limit: state.asked_again || undefined });
    if (order.error?.code === 'SECOND_CONFIRMATION_REQUIRED') return `Just checking again: ${listed(items)} for ${rupees(cart.total)}. ${order.error.reasons.join(' ')} Do you still want to order? Reply **yes** to go ahead.`;
    if (STALE.includes(order.error?.code)) return show('Your cart or profile changed since I showed you the order, so please check it again.');
    if (order.error) return `I couldn't place it. ${order.error.message}`;
    return `Order **${order.order_id}** is placed with ${order.restaurant.name}. It should arrive in about ${order.eta_minutes} minutes.`;
  }

  if (!r.dishes.length && REAL.test(t)) return `This is a demo. The restaurants, dishes and riders are made up, so nothing is cooked, charged or delivered. Everything else works as in a real app, up to tracking your order.${then}`;

  if ((askedAbout(lastReply) || askedAboutDiet(lastReply)) && NO_LEAVE_IN.test(text)) return last ? show('OK.') : 'OK. What would you like?';

  // "Prawns + me = hospital" is no order for prawns: nothing with that food goes into the cart before the answer. What else the message asks for still counts.
  if (next.unsure.length) {
    const bad = (d: Named) => next.unsure.some((a) => dishHasAllergen({ name: d.name, allergens: [] }, a) || normalizeAllergens(d.words).includes(a));
    if (wanted.some(bad) || !wanted.length) {
      for (const all of [r.dishes, wanted]) all.splice(0, all.length, ...all.filter((d) => !bad(d)));
      if (!r.dishes.length) return '';
    }
  }

  // -------------------------------------------------------- limits come first
  // A new allergy or diet can make the cart unsafe, so check it now and not after the yes.

  const asking = isAsking(text);
  if (/\b(?:1|one|2|two|some) of (?:us|them)\b.*\b(?:veg|vegetarian|vegan|jain)\b/i.test(text) && !wanted.length) {
    const meat = items.filter((i) => i.veg_type !== 'veg');
    return meat.length ? `**${meat[0].name}** isn’t vegetarian. Name a veg dish to add for them, or say **I am vegetarian** to keep the whole order veg.` : `Everything in your cart is vegetarian so far.${then}`;
  }
  const stated = statedConstraints([text], mine.join('. ').toLowerCase());
  // A new allergy of the user takes an unsafe dish out right away, before anything else is answered.
  const mineNow = (stated.allergens ?? []).filter((a) => chat.allergens.includes(a) && !chat.others.includes(a));
  const unsafe = items.filter((i) => mineNow.some((a) => dishHasAllergen(i, a)));
  if (unsafe.length && (hasDetail(text) || asking || wanted.length)) {
    await remove(unsafe);
    return `I took ${and(unsafe.map((i) => `**${i.name}**`))} out of your cart because it doesn’t fit your diet or allergies.\n\n${await respond(history, call, await call('view_cart', {}), next)}`;
  }
  const limits = [...(stated.allergens ?? []).map((a) => `no ${a.replace('_', ' ')}`), ...(stated.diet ? [`${stated.diet} food only`] : [])].join(', ');
  const again = chat.fine.allergens.filter((a) => readChat(mine, '', saved).allergens.includes(a));
  const fine = again.length ? `OK, ${allergyNames(again)} ${again.length > 1 ? 'are' : 'is'} fine again.` : '';
  // "He'll eat at home, so drop the dal": the dal still has to go.
  const onlyThat = !r.dishes.length && !r.count && !r.swap && !CANCEL(t) && !asking;
  if (fine && onlyThat) return last ? show(fine) : `${fine} What would you like?`;
  if (fine) next.lifted.push(fine);

  // "I eat non-veg now", about a diet that was stated earlier in this chat or saved with the cart.
  const was = readChat(mine, '', saved).keep.diet;
  if (was && was !== 'nonveg' && onlyThat && (chat.fine.meat || chat.fine.diet) && !hasDetail(text)) {
    const now = { eggetarian: 'dishes with egg are fine now', veg: 'any vegetarian dish is fine now' }[chat.fine.diet as string] ?? 'meat, fish and egg are fine now';
    return last ? show(`OK, ${now}.`) : `OK, ${now}. What would you like?`;
  }
  // "Dairy is fine for my husband", "can I eat eggs in a brownie?": not a clear all-clear, so say that the limit holds.
  if (chat.held.length && !limits && !wanted.length && !hasDetail(text) && !tweaks(t)) return `I’m still leaving out ${allergyNames(chat.held)}. If that is fine for everyone in this order now, say **${allergyNames(chat.held)} ${chat.held.length > 1 ? 'are' : 'is'} fine**.${then}`;
  if (limits && !hasDetail(text) && !tweaks(t)) {
    const theirDiet = readChat([text]);
    if (last && /\bwhat (?:can|should|else)\b|\bsuggest\b|\b(?:something|anything|kuch)\b|\bsame (?:place|restaurant)\b/.test(t)) { const now = await preview(call, chat.others); return `Noted: ${limits}.${now.includes('contains') && now.includes('Your cart still has it') ? ` ${now}` : ''}\n\n${await more()}`; }
    if (last && !theirDiet.diet && !theirDiet.allergens.length) return `Noted: ${limits} for the next dish. Your cart stays as it is: ${listed(items)}. Say **what can they have** to see more from ${cart.restaurant.name}, or **check out**.`;
    const next = last ? await preview(call, chat.others) : /\bwhat (?:can|should|do)\b|\bsuggest\b/.test(t) ? await suggest() : 'What are you in the mood for?';
    return next.includes('as asked for this cart') ? next : `Noted: ${limits}.\n\n${next}`;
  }

  // Before the dishes, because "is Dosa Junction 7 open?" is not about a dosa.
  const opening = asking || !restaurant ? await isOpen() : '';
  if (opening) return opening;

  // ------------------------------------------------- placed orders and stops

  const live = (o: any) => !o.error && !['DELIVERED', 'CANCELLED'].includes(o.status);
  // "Is my order cancelled?" asks how the newest order stands. It cancels nothing, so it is answered before anything can.
  if (IS_CANCELLED.test(history.at(-1)!.text)) {
    const all: any[] = (await call('__orders', {})).orders ?? [], [o] = all; // the newest first
    if (all.length > 1) return `${all.slice(0, 3).map((x) => `Order **${x.order_id}** (${whatIn(x)}) is ${x.status === 'CANCELLED' ? 'cancelled' : STATUS[x.status]}.`).join('\n\n')}${aside}`;
    if (o) return `${o.status === 'CANCELLED' ? `Yes, order **${o.order_id}** is cancelled.` : `No, order **${o.order_id}** is ${STATUS[o.status]}.`}${aside}`;
  }
  if (/\b(?:anything|something|it|that|this|order|ho gaya|hua)\b.*\b(?:ordered|placed|booked|confirmed|done|order (?:hua|ho gaya))\b/.test(t) && asking) {
    const o = await call('track_order', {});
    return live(o) ? `Yes. Order **${o.order_id}** from ${o.restaurant.name} is placed.${then}` : `No, nothing is on its way.${then || ' Your cart is empty.'}`;
  }
  // A change right after the yes comes too late. It must not quietly start a second order.
  const placed = before.slice(-6).findLast((m) => m.role === 'assistant' && PLACED.test(m.text))?.text.match(PLACED)?.[1];
  if (placed && !last && lastReply.match(PLACED) && agreesTo(text, { items: [], total: 0 })) return `Order **${placed}** is already on its way, so there is nothing more to confirm.`;
  // Before that: "cancel the first order", "cancel both", or the answer to "Which one?".
  const stop = readCancel(history.at(-1)!.text, mayCancel, items, lastReply);
  if (stop.do === 'no') return `I haven’t cancelled anything. To cancel, say **cancel my order**. You can do that until the restaurant starts cooking.${then}`;
  if (stop.do === 'ask') return which();
  if (stop.do === 'part') return stop.order.can_cancel ? `Your order is already placed, with ${whatIn(stop.order)}. I can’t take one dish out, only cancel all of it. If you want that, say **cancel order ${stop.order.order_id}**.${aside}` : `${tooLate(stop.order)}${aside}`;
  if (stop.do === 'cancel') {
    const lines: string[] = [];
    let done = 0;
    for (const o of stop.orders) {
      const c = o.can_cancel ? await call('cancel_order', { order_id: o.order_id }) : undefined;
      if (c && !c.error) done++;
      lines.push(c && !c.error ? `Order **${o.order_id}** is cancelled: ${whatIn(o)}.` : tooLate(o));
    }
    const others = mayCancel.filter((o) => o.can_cancel && !stop.orders.includes(o));
    // No "reply yes" here: the next yes may be about the cancelling, so the order is shown again before one can place it.
    return `${lines.join('\n\n')}${!done && others.length ? ` Nothing else was cancelled.\n\n${which()}` : aside}`;
  }
  if (placed && !last && !asks(text) && (r.count || r.swap || r.dishes.some((d) => d.act === 'drop') || (r.dishes.length > 0 && /\b(?:make|change|wait|actually|instead|reduce|increase|only|not)\b/.test(t)))) {
    return `Order **${placed}** is already placed, so I can’t change it. Say **cancel my order** if the restaurant should stop, and then tell me what you want instead. You can also name a dish to start a second order.`;
  }
  if (THANKS.test(t) && !last) return 'You’re welcome! Tell me when you want something else.';
  if (/\b(track|where is|where's|wheres|status|kahan|when (?:will|is)|kab (?:aayega|aaega|tak))\b/.test(t) || (!last && !r.dishes.length && /\b(?:how long|how much time|kitn[ai] (?:time|der)|eta|late)\b/.test(t))) {
    const o = await call('track_order', {});
    if (o.error && last) return `You haven’t placed this order yet. Once you do, it takes about ${cart.eta_minutes} minutes.${then}`;
    return o.error ? o.error.message : `Order **${o.order_id}** from ${o.restaurant.name} is ${o.status.toLowerCase().replaceAll('_', ' ')}. About ${o.minutes_left} minutes left.`;
  }
  // "Cancel the idli" is about one dish. Everything else about cancelling is about a whole order, and it must be clear which one.
  if (/\bcancel/.test(t) && !r.dishes.length) {
    if (last && /^\W*(?:should i |do i )?cancel(?: (?:it|this|that|(?:the |my )?order))?\W*\?\s*$/i.test(text)) return `${KEPT}${then}`;
    if (!CANCEL(t) || /\b(?:how|can i|could i|what|if|why)\b/.test(t)) return `I haven’t cancelled anything. To cancel, say **cancel my order**. You can do that until the restaurant starts cooking.${then}`;
    if (!last) return mayCancel.length ? which() : 'Your cart is empty, and you have no order to cancel.';
    if (mayCancel.some((o) => o.can_cancel) && !/\b(?:this|cart)\b/.test(t)) return which();
    if (!clearRequest(history.at(-1)!.text)) return `${KEPT}${then}`; // a cart is emptied only on a clear request
    await remove(items);
    const way = mayCancel.findLast(live);
    return way ? `Nothing new was ordered. Your earlier order **${way.order_id}** is still on its way.` : 'Nothing was ordered.';
  }
  if (CLEAR(t) && !r.dishes.length && !asking) {
    if (!last) return 'Your cart is already empty.';
    await remove(items);
    return 'Nothing was ordered. What would you like?';
  }
  const undo = !r.dishes.length && UNDO.test(t) ? [...lastReply.matchAll(/I changed \*\*(.+?)\*\* from (\d+) to \d+/g)] : [];
  if (undo.length) {
    for (const [, name, n] of undo) { const l = items.find((x) => x.name === name); if (l) await call('add_to_cart', { dish_id: l.dish_id, quantity: Number(n), mode: 'set' }); }
    return show();
  }
  if (/^(?:(?:no|ok|please|pls|wait|oops)[ ,]*)*(?:undo|go back|revert|put (?:it|that|them) back|pehle jaisa|wapas (?:karo|rakho|dal\w*|daal\w*))\b/.test(t) && !r.dishes.length) {
    // The order as the chat showed it before the last change.
    const orders = before.flatMap((m) => { const place = m.role === 'assistant' && m.text.match(/order from \*\*(.+?)\*\*/)?.[1]; return place ? [{ place, rows: [...m.text.matchAll(/^- (\d+) × (.+?), ₹([\d,]+)/gm)].map((x) => [Number(x[1]), x[2], Number(x[3].replace(/,/g, '')) / Number(x[1])] as const) }] : []; });
    const now = items.map((i) => `${i.quantity} ${i.name}`).join();
    const back = orders.findLast((o) => o.rows.map(([n, name]) => `${n} ${name}`).join() !== now);
    if (!back?.rows.length) return `There is nothing to take back.${then}`;
    const picks: Pick[] = [];
    for (const [quantity, name, price] of back.rows) { const dish = await find(name, back.place, price); if (dish) picks.push({ dish, quantity }); }
    if (picks.length < back.rows.length) return `I can’t bring that order back, because a dish isn’t available any more.${then}`;
    return (await put(picks, true)) || (await remove(items.filter((i) => !picks.some((x) => x.dish.dish_id === i.dish_id))), show());
  }
  if (last && !r.dishes.length && NO_MORE.test(t)) return show();
  if ((STOP.test(t) || saysNo(t)) && !wanted.length && !r.dishes.length && !r.count) {
    return last ? `${PAUSED} Your cart still has ${listed(items)}. Say **check out** when you want it, or **clear my cart**.` : 'No problem, nothing was ordered. Tell me when you’re hungry.';
  }

  // --------------------------------------- questions never change the cart

  const compares = /\?/.test(text) && wanted.length > 0 && /\b(?:any good|good|kais[aie]|worth|rated|better|safe|healthy)\b/.test(t);
  if (WHICH.test(t) && !r.count && (tweaks(t) || /\b(?:mild|spicy|teekh|cheap|sast|best|better|rated|sahi|acch|achh|good|fast|difference|farak|fark)\w*/.test(t))) return compare();
  // "Fried rice me egg wala hai?" and "will it come in 30 minutes?" ask, whatever the first word is.
  const endsAsking = /\b(?:hai|hain|he|h|milega|milegi|milta|milti|hoga|hogi)(?: (?:na|kya))?\s*\?+$/i.test(text) || (offer && /\b(?:will|would) (?:it|this|that)\b/.test(t));
  if (r.either && !tweaks(t) && last && (asking || /\?/.test(text))) return either();
  if (split.onlyAsks) return answer();
  if (last ? asking && !tweaks(t) : isQuestion(text) || endsAsking || (compares && !r.either) || (offer && asking && !tweaks(t) && !wanted.length)) return answer();

  // A card on the home screen sends the dish, the restaurant and the price, because one restaurant can sell the same name at several prices.
  const [, name = '', place = '', price] = text.match(/^(.+) from (.+?) at ₹([\d,]+)$/) ?? [];
  if (price) {
    const dish = await find(name, place, Number(price.replace(/,/g, '')));
    if (dish && rupees(dish.price) === `₹${price}`) return items.some((i) => i.dish_id === dish.dish_id) ? show() : choose(name, place, 1, undefined, dish.price);
  }

  // ------------------------------------------------------------ past orders

  if (/\b(?:repeat|reorder)\b|\bsame (?:order|again|thing|as)\b|\border (?:it )?again\b|\bwohi wala\b/.test(t) && !r.dishes.length) {
    const o = await call('track_order', {});
    if (o.error) return 'You have no past orders yet. What are you in the mood for?';
    const n = Number(t.match(/\b\d{1,2}\b/)?.[0]) || undefined;
    if (n && n > MAX_QUANTITY) return tooMany(o.items[0].name);
    return reorder(o.order_id, n);
  }
  if (/\busual\b/.test(t) && !r.dishes.length) {
    const [dish] = (await call('__usual', {})).dishes ?? [];
    if (!dish) return 'You have no past orders yet, so I don’t know your usual. What are you in the mood for?';
    if (vegFood && dish.veg_type && !isFood(dish)) return `Your usual is **${dish.name}**, which isn’t ${food}, so I haven’t added it. Name it if you want it.`;
    const picks = [{ dish, quantity: f.quantity }];
    return last && cart.restaurant.name !== dish.restaurant ? askReplace(picks, dish.restaurant) : (await put(picks)) || show();
  }
  if (!r.dishes.length && FIRST.test(t)) {
    // The latest numbered list, else the dishes in the order the chat showed them.
    const replies = before.filter((m) => m.role === 'assistant').map((m) => m.text);
    const rows = [...(replies.findLast((x) => [...x.matchAll(ROW)].length > 1) ?? '').matchAll(ROW)].map((x) => [x[1], x[2]]);
    const shown = rows.length ? rows : replies.flatMap((m) => {
      const place = m.match(/order from \*\*(.+?)\*\*/)?.[1];
      return [...m.matchAll(new RegExp(OFFER, 'g'))].map((x) => [x[1], x[2]]).concat(place ? [...m.matchAll(/^- \d+ × (.+?), ₹/gm)].map((x) => [x[1], place]) : []);
    }).filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i);
    const choice = shown[order(t) - 1];
    if (choice) return choose(choice[0], choice[1], plates(t) ?? 1);
  }

  // ---------------------------------------------------------------- changes

  /** "Change the dosa to something cheaper" wants a dish back. "Remove the prawn, too costly" does not. */
  const trade = wanted.length === 0 && r.dishes.some((d) => d.act === 'drop' && !d.soft && lineFor(d)) && /\b(?:something|kuch|another|koi)\b/.test(t) && (tweaks(t) || r.swap === 'named');
  const leaves = !trade && r.dishes.some((d) => d.act === 'drop' && !d.soft && lineFor(d)); // "remove the prawn, too costly" is not a wish for a cheaper prawn
  if (last && DOUBLE.test(t) && r.dishes.length < 2) {
    const line = r.dishes[0] ? lineFor(r.dishes[0]) : items.length === 1 ? items[0] : undefined;
    if (!line) return `Which dish should I double? Your cart has ${listed(items)}.`;
    return (await put([{ dish: line as unknown as Dish, quantity: line.quantity * 2 }])) || show();
  }
  const counts = wanted.some((d) => d.n !== undefined && lineFor(d)); // "too costly, 1 fish fry only" says how many
  if ((trade || tweaks(t)) && !counts && !leaves && !wanted.some((d) => d.act === 'add') && (last || offer)) return tweak();
  if (r.count && !r.dishes.length && (last || !(f.max_price || r.people))) return count(r.count);
  // "Prawn is 500+?? Too much" is no order for the prawn.
  if (!last && wanted.length === 1 && wanted[0].n === undefined && DEAR(t)) {
    const { options } = await search(wanted[0].name, {} as Filters, 20, kindOf(wanted[0]));
    const [low] = options.filter((d) => has(d.name, wanted[0].words)).sort((a, b) => a.price - b.price);
    if (low) return `The cheapest ${baseName(low.name)} near you costs ${rupees(low.price)}. Would you like **${low.name}** from **${low.r.name}**?`;
  }
  if (r.dishes.length) return dishes();
  if (last && f.max_price === cart.total && OVER.test(text)) return tooDear();
  if (last && f.max_price && !f.cuisine && !wantsAMeal(text)) {
    if (cart.total <= f.max_price) return show(`Your order fits ${rupees(f.max_price)}.`);
    return tweak();
  }
  const note = NOTE.test(t) ? NO_NOTES : '';
  if (last && REMOVE(t)) {
    const holds = items.find((l) => l.allergens.some((a) => t.includes(a.split('_').at(-1)!) || (a === 'dairy' && /\b(?:milk|cheese|cream|butter)\b/.test(t))));
    if (holds) return `I can’t change how **${holds.name}** is cooked, and the menu says it contains ${holds.allergens.join(', ').replaceAll('_', ' ')}. Say **remove it**, or tell me what you can’t eat and I will leave it out.${then}`;
    if (lastReply.includes('I took **')) return show('I already took it out.');
    if (!/\b(?:it|that|this|last|isko|ise)\b/.test(t)) return items.length > 1 ? `Which dish should I take out? Your cart has ${listed(items)}.` : `I haven’t changed anything. Say **remove it** to take out **${last.name}**.`;
    await remove([last]);
    return items.length > 1 ? show() : '';
  }
  if (last && note) return show(note);
  if (/\bmake (?:it|that|them)\b/.test(t) && !f.cuisine) return last ? 'I can change the dish or how many you get, but not how it is cooked. Which dish would you like instead?' : 'Your cart is empty. Which dish would you like?';
  if (/\bkya (?:kya )?(?:accha |acha |achha |aur )?(?:milta|milega|milegi|hai)\b|\bwhat (?:do|all do) (?:they|you|u) have\b/.test(t)) return last ? more() : suggest();
  if (last && /\bwhat (?:can|else|should)\b/.test(t)) return more();
  if (last && CHANGE(t) && !hasDetail(text)) return 'Which dish would you like instead? You can also give me a cuisine or a budget.';
  if (last && /\bcheck ?out\b|\b(?:my|the|show) (?:order|cart)\b|\border (?:what|whatever|jo) (?:we|i|is|hai)\b|^(?:(?:ok|then|so|just) )*(?:order|place)(?: (?:please|pls|then))?[.!]?$/.test(t)) return show();
  if (!last && !restaurant && IDEAS.test(t)) return suggest();
  if (hasDetail(text)) return dishes();
  if (last && /\b(?:add|keep|take) (?:it|this|that|them)\b|\b(?:that'?s|its|it's|this is|looks) (?:fine|good|ok|okay|perfect|great)\b/.test(t)) return show();
  if (last) return `I didn’t get that, so I haven’t changed anything.${/I (?:changed|swapped|removed|took) /.test(lastReply) ? ' Say **undo** to take back the last change.' : ''}${aside}`; // it may have been a change, so a yes must not place the old order
  if (offer) return `I didn’t get that. Would you like **${offer[1]}** from **${offer[2]}**? Reply **yes**, or name another dish.`;
  if (f.max_price || r.people || CHEAPER(t) || CHEAP(t) || (OTHER(t) && showsList(lastReply)) || /\b(?:suggest|recommend|what else|close to (?:that|it)|kuch bhi|anything|surprise|(?:u|you) pick)\b/.test(t)) return suggest();
  return 'What are you in the mood for? You can name a dish, a cuisine, or a budget, such as "paneer biryani under ₹300".';

  // ---------------------------------------------------------------- actions

  function askAgainOrder(dishes: string, order_id: string) {
    return `Your cart has ${listed(items)} from **${cart.restaurant.name}**. Should I replace it with ${dishes} from your order **${order_id}**?`;
  }

  /** The dishes of an earlier order, all at once. Whatever differs from last time is said. */
  async function reorder(order_id: string, quantity?: number, replace?: boolean): Promise<string> {
    const o = await call('__again', { order_id, quantity, replace });
    if (o.error) return `${o.error.message} I haven’t changed anything.${items.length ? aside : ' What would you like instead?'}`;
    const notes: string[] = [
      ...o.left_out.map((x: any) => `I left out **${x.name}** because it ${x.why}.`),
      // Today's price comes first, because that is the one a later message means.
      ...o.items.filter((i: any) => i.price !== i.was).map((i: any) => `**${i.name}** costs ${rupees(i.price)} today. It was ${rupees(i.was)} in that order.`),
    ];
    const same = !notes.length && o.items.every((i: any) => i.quantity === i.was_quantity);
    if (o.live) notes.push('That order is still on its way, so this would be a second one.');
    // A number with several dishes could mean any of them, so it is not used, and that is said.
    const unused = Boolean(quantity) && o.items.length > 1;
    if (unused) notes.push(o.needs_replace ? 'That order has several dishes, so I would keep the amounts from last time. You can change one after that.' : `That order has several dishes, so I kept the amounts from last time. Tell me which dish should be ${quantity}.`);
    if (o.needs_replace) {
      const dishes = and(o.items.map((i: any) => `**${i.quantity} × ${i.name}**`));
      return [...notes, `That order costs ${rupees(o.total)} today.`, askAgainOrder(dishes, o.order_id)].join(' ');
    }
    if (same && !unused && !o.live) notes.unshift('Same dishes and same prices as last time.'); // one sentence less keeps the Yes on a small phone
    return show(notes.join(' '));
  }

  async function suggest() {
    const want = perPlate(filters, priced, platesWanted());
    const { found, options: all } = await search(food === 'egg' ? food : undefined, want, 20, vegFood ?? r.kind);
    const options = food === 'egg' ? all.filter(isFood) : all;
    const shown = before.filter((m) => m.role === 'assistant').map((m) => m.text).join('\n');
    const avoid = r.dishes.filter((d) => d.act === 'drop');
    if (CHEAPER(t) || CHEAP(t)) options.sort((a, b) => a.price - b.price);
    const three = options.sort(mealsFirst).filter((d) => !shown.includes(`. **${d.name}** from`) && !avoid.some((a) => fits(d, a)))
      .filter((d, i, all) => all.findIndex((x) => baseName(x.name) === baseName(d.name)) === i).slice(0, 3);
    if (!three.length) return [reason(found), tipFor(found, platesWanted(), r.kind), 'What are you in the mood for?'].filter(Boolean).join(' ');
    if (three.length === 1) return `I found one idea near you: **${three[0].name}** from **${three[0].r.name}** for ${rupees(three[0].price)}, rated ${three[0].rating}. Would you like **${three[0].name}** from **${three[0].r.name}**?`;
    return `Here are some well-rated dishes near you:\n\n${rows(three)}\n\n${LISTED} You can also name another dish.`;
  }

  /** What the menu says about a dish. It never says yes or no for the user when the menu does not. */
  async function facts(d: any, place: string) {
    const kind = { veg: 'vegetarian', egg: 'made with egg', nonveg: 'non-vegetarian' }[d.veg_type as string];
    const full = /\bjain/.test(t) && d.jain_friendly === undefined ? await find(d.name, place, d.unit_price ?? d.price) : d;
    const jain = /\bjain/.test(t) && full ? ` It is ${full.jain_friendly ? '' : 'not '}Jain-friendly.` : '';
    const silent = t.match(/\b(halal|kosher|calorie|organic|fresh|onion|garlic|sugar|oil)/)?.[1];
    return `**${d.name}** costs ${rupees(d.unit_price ?? d.price)}, is ${kind}, and has spice level ${d.spice_level} of 5.${d.rating ? ` It is rated ${d.rating}.` : ''}${jain} ${d.allergens.length ? `The menu says it contains ${d.allergens.join(', ').replaceAll('_', ' ')}.` : 'The menu lists no allergens for it.'}${silent ? ` It says nothing about ${silent === 'calorie' ? 'calories' : silent}.` : ''}`;
  }

  /** Asks which order to cancel, and says what cannot be cancelled any more. */
  function which() {
    const open = mayCancel.filter((o) => o.can_cancel);
    const cartToo = last ? `\n\nOr say **clear my cart** to empty the cart, which has ${listed(items)}.` : '';
    if (open.length) return `I haven’t cancelled anything yet. ${askWhich(open)}${cartToo}`;
    return mayCancel.length ? `${tooLate(mayCancel.findLast(live) ?? mayCancel.at(-1))}${cartToo}` : `You have no order to cancel.${then}`;
  }
  function tooLate(o: any) {
    const why = { CANCELLED: 'is already cancelled', DELIVERED: 'has been delivered, so it can no longer be cancelled', OUT_FOR_DELIVERY: 'is on its way, so it can no longer be cancelled' }[o.status as string] ?? 'is being cooked, so it can no longer be cancelled';
    return `Order **${o.order_id}** (${whatIn(o)}) ${why}.`;
  }

  /** "343? That is over my budget." Agree when it is, say by how much, and offer a way out. */
  function tooDear() {
    const over = cart.budget == null ? 0 : cart.total - cart.budget;
    return `The total is **${rupees(cart.total)}** for ${listed(items)}${over > 0 ? `, which is ${rupees(over)} over your ${rupees(cart.budget)} budget` : ''}. Say **something cheaper**, or **remove it**.${then}`;
  }

  async function answer(): Promise<string> {
    const offered = !last && offer ? `\n\nWould you like **${offer[1]}** from **${offer[2]}**?` : '';
    const inCart = wanted.length ? lineFor(wanted[0]) : undefined;
    const aboutFacts = /\b(?:spic|teekh|mirch|mild|veg|egg|nut|kaju|cashew|badam|almond|dairy|milk|doodh|cheese|cream|lactose|allerg|contain|gluten|soy|fish|jain|halal|kosher|calorie|organic|fresh|onion|garlic|sugar|oil|rate|rating|good|better|kais|safe|worth|healthy)\w*/.test(t);
    if (last && !wanted.length) {
      if ((!f.max_price || f.max_price === cart.total) && OVER.test(text)) return tooDear();
      if (f.max_price && !/\b(?:anything|something|kuch)\b/.test(t)) return `${cart.total <= f.max_price ? `Yes. The total is **${rupees(cart.total)}**` : `No. The total is **${rupees(cart.total)}**, which is ${rupees(cart.total - f.max_price)} more than ${rupees(f.max_price)}`} for ${listed(items)}.${then}`;
      if (/\b(?:how long|how soon|time|eta|der|minutes?)\b/.test(t)) return `It takes about **${cart.eta_minutes} minutes** once you order.${then}`;
      const n = Number(t.match(/\b\d{1,2}\b/)?.[0]);
      if (n && /\b(?:how much|cost|price|kitn[ae]|total)\b/.test(t)) return `${n} × ${last.name} would be **${rupees(n * last.unit_price)}**. I haven’t changed your cart.${then}`;
      if (/\b(?:total|how much|bill|amount|kitn[ae])\b/.test(t)) return `The total is **${rupees(cart.total)}** for ${listed(items)}.${then}`;
      if (/\bcart\b|\bmy order\b|\bordering\b/.test(t)) return `Your cart has ${listed(items)} from ${cart.restaurant.name}. I haven’t changed it.${then}`;
      if (/\b(?:can|should|could) \w+ (?:have|eat|get|try)\b|\bwhat (?:else|can|should)\b/.test(t)) return more();
    }
    if (!last && offer && !wanted.length && (f.max_price || r.max_eta_minutes || /\b(?:how long|how soon|time|eta|der|minutes?)\b/.test(t))) {
      const d = await find(offer[1], offer[2]);
      if (d && f.max_price) return `${d.price <= f.max_price ? 'Yes' : 'No'}. **${d.name}** costs ${rupees(d.price)}.${offered}`;
      if (d) return `${r.max_eta_minutes ? (d.eta_minutes <= r.max_eta_minutes ? 'Yes. ' : 'No. ') : ''}**${d.name}** takes about ${d.eta_minutes} minutes once you order.${offered}`;
    }
    if (!last && /\b(?:cart|my order|total|bill)\b/.test(t) && !wanted.length) return `Your cart is empty.${offered || ' What would you like?'}`;
    // "Is there a veg roll?" with a full cart gets an answer, and the cart stays.
    if (last && (wanted.length || f.cuisine) && !inCart) {
      const name = wanted[0] ? label(wanted[0]) : [r.kind === 'nonveg' ? 'non-veg' : r.kind ?? '', f.cuisine].filter(Boolean).join(' ');
      const words = wanted[0]?.words ?? [];
      const kind = kindOf(wanted[0]);
      const want = aboutFacts ? ({} as Filters) : filters;
      const [here] = await fromHere(words, want, kind);
      if (here) return `${aboutFacts ? await facts(here, cart.restaurant.name) : `${/\b(?:have|got|there|any|milega|milegi|available|sell|serve|hai)\b/.test(t) ? 'Yes. ' : ''}**${here.name}** costs ${rupees(here.price)} at ${cart.restaurant.name}.`} Say **add ${baseName(here.name).toLowerCase()}** if you want it.${aside}`;
      const [blocked] = words.length ? await fromHere(words, want, kind, true) : [];
      if (blocked) return `**${blocked.name}** ${(blocked as any).blocked_because.join(', ')}, so I can’t add it for you.${then}`;
      const { found, options } = await search(wanted[0]?.name, want, 5, kind);
      if (!options.length || found.match === 'partial') return `${reason(found) || `I couldn't find ${ofKind(name)}${name} in ${found.city}${whyNot(found)}.`}${then}`;
      return `${aboutFacts ? await facts(options[0], options[0].r.name) : `**${options[0].name}** costs ${rupees(options[0].price)}.`} It is from **${options[0].r.name}**, a different restaurant, so say **swap it for ${baseName(options[0].name).toLowerCase()}** if you want it instead.${aside}`;
    }
    if (!last && wanted.length) {
      const { found, options } = await search(wanted[0].name, {} as Filters, 1, wanted[0].kind);
      if (!options.length || found.match === 'partial') return none(found, [label(wanted[0])]);
      return `${await facts(options[0], options[0].r.name)} Would you like **${options[0].name}** from **${options[0].r.name}**?`;
    }
    const about: any = inCart ?? last ?? (offer ? await find(offer[1], offer[2]) : undefined);
    const known = aboutFacts || /\b(?:price|cost|how much|total|have|has|it)\b|^\W*§0 ?\?+$/.test(t);
    // "Does the veg one have nuts?" must not be answered with the facts of the mutton one.
    if (about && !inCart && r.kind && /\b(?:it|wala|wali|one|1)\b/.test(t) && !fits(about, { words: [], kind: r.kind })) return `Which dish do you mean? Name it, and I will tell you what the menu says.${then || offered}`;
    if (!about && aboutFacts && showsList(lastReply)) {
      const all = await Promise.all([...lastReply.matchAll(ROW)].slice(0, 3).map((x) => find(x[1], x[2])));
      return `${(await Promise.all(all.filter((d): d is Dish => Boolean(d)).map((d) => facts(d, '')))).join('\n\n')}\n\n${LISTED}`;
    }
    if (!about || !known || (!wanted.length && /\bcart\b/.test(t))) return `I can’t answer that in basic mode, and I haven’t changed anything. I can find dishes, change your cart, place an order after your yes, and track it.${then || offered}`;
    return `${await facts(about, offer?.[2] ?? cart.restaurant?.name)} I haven’t changed your cart.${then || offered}`;
  }

  /** is_open decides, and the hours are only shown. Says nothing when the message is about something else. */
  async function isOpen(): Promise<string> {
    const message = text.slice(-200);
    const [whole = '', asked = '', said = ''] = message.match(OPEN) ?? [];
    // "Add 2 idli if it's open", "Dosa Point was closed yesterday, so get me a dosa": the request matters more than the hours.
    const around = withoutPlaces(`${asked.replace(/\bcan you\b|\bplease\b/gi, ' ')} ; ${message.slice(whole.length)}`);
    const more = read(around);
    if (!whole || more.dishes.length || more.count || more.swap || DO_THIS.test(around) || DO_THIS.test(withoutPlaces(said))) return '';
    const name: string = THERE.test(said) ? cart.restaurant?.name ?? offer?.[2] ?? '' : said.replace(/[^a-z0-9 ]/gi, '');
    if (!name || NOWHERE.test(name)) return '';
    const found = await call('search_restaurants', { query: name, include_closed: true });
    const places = (found.restaurants ?? []).filter((p: any) => found.match === 'full' || name.toLowerCase().includes(p.name.toLowerCase()));
    const end = then || (offer ? `\n\nWould you like **${offer[1]}** from **${offer[2]}**?` : '');
    if (places.length) return places.map((p: any) => `**${p.name}** is ${p.is_open ? 'open' : 'closed and cannot take orders'}. Its listed hours are ${p.open_hours.replace('-', ' to ')}.`).join('\n') + end;
    // The search leaves out a place where this user can eat nothing. It still says when that place is closed.
    if (reason(found)) return reason(found) + end;
    if (found.match === 'full') return `**${title(name)}** ${/\d/.test(name) ? 'is open, but it ' : ''}has nothing that fits your diet and allergies.${end}`;
    return asked && found.city && name.split(' ').length < 5 ? `I couldn't find ${ofKind(name)}**${title(name)}** in ${found.city}.${end}` : '';
  }

  /** "Which one is milder?": compares what the chat listed last, and leaves the cart alone. */
  async function compare(): Promise<string> {
    const list = before.findLast((m) => m.role === 'assistant' && [...m.text.matchAll(ROW)].length > 1)?.text ?? '';
    const named = [...list.matchAll(ROW)].slice(0, 4);
    const both: { d: Dish; place: string }[] = [];
    if (wanted.length > 1) for (const w of wanted.slice(0, 4)) { const [x] = (await search(w.name, {} as Filters, 1, w.kind)).options; if (x) both.push({ d: x, place: x.r.name }); }
    const from = both.length > 1 ? both : named.length ? (await Promise.all(named.map(async (x) => ({ d: await find(x[1], x[2]), place: x[2] })))).filter((x) => x.d) as { d: Dish; place: string }[]
      : (await search(askedFor?.name, {} as Filters, 5, vegFood ?? r.kind ?? askedFor?.kind)).options.map((d) => ({ d, place: d.r.name as string }));
    if (from.length < 2) return `I have nothing to compare it with. Name two dishes, and I will compare them.${then}`;
    if (/\b(?:difference|farak|fark)\b/.test(t)) return `${(await Promise.all(from.slice(0, 3).map((x) => facts(x.d, x.place)))).join('\n\n')}\n\nWhich one would you like?`;
    const by = CHEAPER(t) || /\b(?:cheap|sast)/.test(t) ? 'price' as const : /\b(?:best|better|rated|sahi|acch|achh|good)/.test(t) ? 'rating' as const : /\b(?:fast|quick)/.test(t) ? 'eta_minutes' as const : 'spice_level' as const;
    const most = by === 'rating' || (by === 'spice_level' && !MILDER(t) && !/\b(?:mild|kam)/.test(t));
    const [top] = [...from].sort((a, b) => (most ? -1 : 1) * (a.d[by] - b.d[by]));
    const what = { price: `the cheapest, at ${rupees(top.d.price)}`, rating: `the best rated, ${top.d.rating} of 5`, eta_minutes: `the fastest, about ${top.d.eta_minutes} minutes`, spice_level: `the ${most ? 'spiciest' : 'mildest'}, spice level ${top.d.spice_level} of 5` }[by];
    const alike = askedFor && items.some((i) => has(i.name, askedFor.words)) && has(top.d.name, askedFor.words);
    return `**${top.d.name}** is ${what}. ${items.some((i) => i.dish_id === top.d.dish_id) ? `It is in your cart already.${then}` : alike ? `It costs ${rupees(top.d.price)}. Say **swap it for ${baseName(top.d.name).toLowerCase()}** if you want it.${aside}` : `Would you like **${top.d.name}** from **${top.place}**?`}`;
  }

  /** The dishes of "dosa or idli?": the ones in the cart, else from the cart's own restaurant, else from anywhere near. */
  async function choices() {
    const options: any[] = [];
    if (last) await fromHere([], {} as Filters, undefined); // reads the menu
    for (const d of wanted.slice(0, 3)) {
      const line = lineFor(d);
      const mine = line && menu?.dishes?.find((x: any) => x.dish_id === line.dish_id);
      const [near] = mine ? [{ ...mine, r: cart.restaurant }] : await fromHere(d.words, filters, kindOf(d));
      if (near) { options.push(near); continue; }
      const x = await search(d.name, filters, 1, kindOf(d));
      if (x.options[0] && x.found.match === 'full') options.push(x.options[0]);
    }
    return options;
  }
  async function either(options?: any[]): Promise<string> {
    options ??= await choices();
    return options.length > 1 ? `${rows(options, true)}\n\n${LISTED}` : answer();
  }

  /** What else the same restaurant sells. */
  async function more() {
    const list = (await fromHere([], {} as Filters, vegFood ?? r.kind)).filter((d) => food !== 'egg' || isFood(d)).filter((d, i, all) => all.findIndex((x) => baseName(x.name) === baseName(d.name)) === i).slice(0, 3);
    const left: Line[] = (await call('__cart', {})).items ?? []; // a new allergy may just have emptied it
    return `Which dish would you like? ${list.length ? `${cart.restaurant.name} also has ${and(list.map((d) => `${baseName(d.name)} (${rupees(d.price)})`))}. ` : ''}${left.length ? `Your cart still has ${listed(left)}.` : 'Your cart is empty now.'}`;
  }

  async function count({ n, how, each }: NonNullable<Reading['count']>): Promise<string> {
    if (!last) return 'Your cart is empty. Which dish would you like?';
    // "Ok add one" right after Genie put that dish in is a yes to it, not one more.
    const earlier = before.slice(0, -1).findLast((m) => m.role === 'assistant')?.text ?? '';
    if (how === 'more' && n === 1 && last.quantity === 1 && !/\b(?:more|aur|extra|another|increase)\b/.test(t) && lastReply.includes(last.name) && !earlier.includes(last.name)) return show();
    const clear = before.findLast((m) => m.role === 'user' && read(m.text).dishes.some((d) => d.act !== 'drop' && lineFor(d)));
    const several = !clear || new Set(read(clear.text).dishes.filter((d) => d.act !== 'drop').map(lineFor)).size > 1;
    if (items.length > 1 && several && !each && !items.some((i) => i.quantity === r.was) && how === 'set' && !lastReply.includes(HOW_MANY) && !/I (?:changed|swapped) \*\*/.test(lastReply)) {
      return `${HOW_MANY} Your cart has ${listed(items)}. You can say **${n} each**, or **make the ${baseName(last.name).toLowerCase()} ${n}**.`;
    }
    const wrong = items.filter((i) => i.quantity === r.was);
    const lines = each || lastReply.includes(HOW_MANY) ? items : wrong.length === 1 ? wrong : [last];
    const to = (l: Line) => Math.max(0, how === 'more' ? l.quantity + n : how === 'less' ? l.quantity - n : n);
    const over = lines.find((l) => to(l) > MAX_QUANTITY);
    if (over) return tooMany(over.name);
    for (const l of lines) await call('add_to_cart', { dish_id: l.dish_id, quantity: to(l), mode: 'set' });
    return lines.every((l) => to(l) === 0) && lines.length === items.length ? '' : show();
  }

  /** "Something else", "cheaper", "less spicy": the same request again, with one thing different. */
  async function tweak(): Promise<string> {
    // The dish they mean: the one they name, else the one we offered, else the one the chat is about.
    const pointed = r.dishes.map(lineFor).find(Boolean);
    if ((last && !trade && OTHER(t) && (/\b(?:add|also|bhi|too|aur bhi)\b/.test(t) || MORE_IDEAS.test(text))) || (offer && last && OTHER(t))) return more();
    const offered = offer && !pointed ? await find(offer[1], offer[2]) : undefined;
    const line = offered ? undefined : pointed ?? last;
    const now = line ? { name: line.name, price: line.unit_price, spice: line.spice_level, id: line.dish_id, eta: cart.eta_minutes, quantity: line.quantity }
      : offered ? { name: offered.name, price: offered.price, spice: offered.spice_level, id: offered.dish_id, eta: 60, quantity: askedFor?.n ?? asked?.people ?? 1 } : undefined;
    if (!now) return 'Which dish or cuisine would you like?';
    // "Something cheaper" keeps the rest of the earlier request: the dish, the cuisine and the budget.
    const base = request ? parseRequest(request.text) : undefined;
    // A limit that was loosened after that request stays loosened.
    const tapAt = before.findLastIndex((m) => m.role === 'user' && SAME_BUT.test(m.text.trim()));
    if (base && request && tapAt > before.indexOf(request)) Object.assign(base, sameBut(before.slice(0, tapAt + 1))?.change);
    const said = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
    const want: Filters = perPlate({ cuisine: base?.cuisine, max_price: base?.max_price, max_eta_minutes: base?.max_eta_minutes, min_spice: base?.min_spice, max_spice: base?.max_spice, ...said }, `${request?.text ?? ''} ${text}`, now.quantity);
    // Dishes already turned down in this chat are not offered again, and neither is the dish name that led to them.
    const down = before.flatMap((m, i) => (m.role === 'user' && OTHER(read(m.text).t) ? [before[i + 1]?.text.match(/I swapped \*\*(.+?)\*\* for/)?.[1] ?? before[i - 1]?.text.match(OFFER)?.[1] ?? ''] : [])).filter(Boolean).map(baseName);
    if (OTHER(t)) down.push(baseName(now.name));
    const named = wanted.find((d) => !lineFor(d)) ?? r.dishes.find((d) => !d.soft && lineFor(d));
    let words = named?.words ?? askedFor?.words;
    if (words && !has(now.name, words) && !named) words = undefined;
    if (words && !named && down.some((d) => has(d, words!))) words = undefined;
    if (trade && !CHEAPER(t) && !CHEAP(t)) words = undefined; // "something else instead of the dosa" is not another dosa
    const kind = vegFood ?? (food ? undefined : named?.kind ?? r.kind ?? (words ? askedFor?.kind : undefined));
    const cheaper = CHEAPER(t) || (!trade && !OTHER(t) && !MILDER(t) && !HOTTER(t) && !FASTER(t));
    if (cheaper) want.max_price = Math.min(want.max_price ?? Infinity, now.price - 1);
    if (MILDER(t)) { want.max_spice = now.spice - 1; want.min_spice = undefined; }
    if (HOTTER(t)) { want.min_spice = now.spice + 1; want.max_spice = undefined; }
    if (FASTER(t)) want.max_eta_minutes = now.eta - 1;
    const kept = line ? items.filter((i) => i !== line) : [];
    const impossible = (want.max_spice ?? 0) < 0 || (want.min_spice ?? 0) > 5 || (want.max_price ?? 1) < 1 || (want.max_eta_minutes ?? 1) < 1;
    let pick: any;
    for (const w of impossible ? [] : words && (!named || trade) ? [words, undefined] : [words]) {
      if (pick) break;
      const look = w ?? (food === 'egg' ? [food] : undefined);
      const options = (kept.length ? await fromHere(look ?? [], want, kind) : (await search(look?.join(' '), want, 20, kind)).options).filter(isFood);
      if (!w && !want.cuisine) options.sort(mealsFirst);
      if (CHEAPEST(t) || CHEAP(t)) options.sort((a, b) => a.price - b.price);
      pick = options.find((d) => d.dish_id !== now.id && !down.includes(baseName(d.name)) && !r.dishes.some((x) => x.soft && fits(d, x)) && (!w || has(d.name, w)));
    }
    // "Chicken, less spicy": there is no milder one, but it is still the chicken they want.
    if (!pick && !cheaper && wanted.length && !wanted.some(lineFor)) return dishes(`I found nothing ${MILDER(t) ? 'milder' : HOTTER(t) ? 'spicier' : 'faster'}.`);
    if (!pick) {
      const how = cheaper ? 'cheaper' : MILDER(t) ? 'milder' : HOTTER(t) ? 'spicier' : FASTER(t) ? 'faster' : 'else';
      // With a kind of food there may be something cheaper of another kind, so the sentence names the kind.
      const nothing = food === 'egg' ? `no ${how === 'else' ? 'other' : how} egg dish` : `nothing ${how}${food ? ` that is ${food === 'jain' ? 'Jain-friendly' : food}` : ''}`;
      if (offered) return `I found ${nothing} than **${now.name}**.${last ? then : ` Would you like **${offer![1]}** from **${offer![2]}**?`}`;
      return `I found ${nothing}${kept.length ? ` at ${cart.restaurant.name}, where the rest of your cart is from` : ''}, so **${now.name}** stays.${then}`;
    }
    if (!line) return offerText(pick, `Here is something ${cheaper ? 'cheaper' : 'different'}. ${last ? `Your cart still has ${listed(items)}. ` : ''}`);
    // Add first, then remove, so a refused dish never costs the one they had.
    const problem = await put([{ dish: pick, quantity: line.quantity }], !kept.length);
    if (problem) return problem;
    if (kept.length || pick.r.restaurant_id === cart.restaurant.restaurant_id) await remove([line]);
    return show();
  }

  /** True for a dish that Genie picked after "dinner for two" or "something cheaper". The user never named it. */
  function pickedByGenie(l: Line) {
    const at = before.findIndex((m) => m.role === 'assistant' && m.text.includes(`× ${l.name}, ₹`));
    const wish = before[at - 1];
    if (!wish || (!hasDetail(wish.text) && !tweaks(read(wish.text).t))) return false;
    return !before.some((m) => m.role === 'user' && read(m.text).dishes.some((d) => d.act !== 'drop' && fits(l, d)));
  }

  /** Adds, removes, swaps and counts the dishes that were named. */
  async function dishes(first?: string): Promise<string> {
    // "2 masala dosa", right after a list with one masala dosa: that one, at the price in the list.
    // Only when the other words of the message are in that row too. "Large", "without onion" and "no dairy" need a new look at the menu.
    const others = t.replace(/[^a-z]+/g, ' ').replace(/\b(?:the|a|an|one|two|three|four|five|x|plates?|please|pls|plz|i|want|like|would|will|have|take|get|me|give|ok|okay|yes|add|order|for|of|us)\b/g, ' ').split(' ').filter(Boolean);
    const row = !first && !last && !restaurant && r.dishes.length === 1 && wanted.length === 1 && !wanted[0].kind && showsList(lastReply) && !limits
      ? [...lastReply.matchAll(ROW)].filter((x) => has(x[1], wanted[0].words) && others.every((w) => `${x[1].toLowerCase()} `.match(new RegExp(`\\b${w.replace(/s$/, '')}s?\\b`)))) : [];
    if (row.length === 1) return choose(row[0][1], row[0][2], wanted[0].n ?? r.people ?? 1);
    const notes: string[] = first ? [first] : [];
    if (r.unsure) notes.push(`I wasn’t sure what “${r.unsure}” means, so I left that part out.`);
    if (NOTE.test(t)) notes.push(NO_NOTES);
    if (!last && /\b(?:to|in|with) (?:that|my|the|this|last|same) order\b/.test(t)) {
      const o = await call('track_order', {});
      if (live(o)) notes.push(`Order **${o.order_id}** is already placed, so this is a new order.`);
    }
    const going = new Map<Line, number>();
    if (r.count && last) going.set(last, r.count.how === 'more' ? last.quantity + r.count.n : r.count.how === 'less' ? Math.max(0, last.quantity - r.count.n) : r.count.n);
    let lost: number | undefined; // how many there were of a dish that is no longer in the cart
    for (const d of r.dishes.filter((x) => x.act === 'drop')) {
      const line = lineFor(d);
      if (d.soft) { if (line && !/\b(?:had|ate|was|were|khaya|yesterday|yday|last (?:time|night|week))\b/.test(t)) notes.push(`Your cart has **${line.name}**. Say **remove the ${d.name}** if you don’t want it.`); continue; }
      if (!line && d.fix) continue;
      if (!line) {
        const was = before.filter((m) => m.role === 'assistant').flatMap((m) => [...m.text.matchAll(/^- (\d+) × (.+?), ₹/gm)]).findLast((m) => has(m[2], d.words));
        lost ??= Number(was?.[1]) || undefined;
        if (last || !wanted.length) notes.push(`There is no ${d.name} in your cart.`);
        continue;
      }
      going.set(line, d.n ? Math.max(0, line.quantity - d.n) : 0);
    }
    if (last && r.swap === 'named' && !going.size && !wanted.length && /\b(?:something|anything)\b/.test(t)) return `${notes.join(' ')} ${await more()}`.trim();
    // "Wait, no, keep the paneer", right after it was taken out. It comes back in the same size.
    const exact = new Map<Named, string>();
    const back = r.dishes.filter((d) => d.act === 'keep' && !lineFor(d)).flatMap((d) => [...lastReply.matchAll(/(\d+) × ([^,.*]+)/g)].filter((m) => /I removed /.test(lastReply) && has(m[2], d.words)).slice(0, 1).map((m): Named => { const x: Named = { ...d, words: nameWords(m[2]), name: baseName(m[2].trim()).toLowerCase(), act: 'add', n: Number(m[1]) }; exact.set(x, m[2].trim()); return x; }));
    if (back.length) wanted.push(...back);
    // "Just the dosas" and "make it all dosa" leave nothing else in the cart.
    const stay = r.dishes.filter((d) => d.act !== 'drop');
    if (r.swap === 'all' || (r.only && wanted.every(lineFor))) for (const l of items) if (!stay.some((d) => fits(l, d))) going.set(l, 0);
    // "Tanu doesn't eat egg, change hers to paneer" is about the dish with egg.
    const hers = /\b(?:hers|his|theirs)\b/.test(t) ? items.find((l) => (stated.allergens ?? []).some((a) => dishHasAllergen(l, a)) || (stated.diet && stated.diet !== 'nonveg' && l.veg_type === 'nonveg')) : undefined;
    if (r.swap === 'current' && last && !wanted.some(lineFor)) going.set(hers ?? last, 0);
    if (r.swap === 'current' && items.length === 2 && wanted.length === 1 && wanted[0].n === undefined && lineFor(wanted[0])) for (const l of items) if (!fits(l, wanted[0])) going.set(l, 0);
    // "Dosa or idli?" was answered with a list, and now they name one. The other one goes.
    if (showsList(lastReply) && wanted.length === 1 && !r.count) {
      const listedHere = [...lastReply.matchAll(ROW)].map((x) => x[1]);
      if (listedHere.some((n) => has(n, wanted[0].words))) for (const l of items) if (listedHere.includes(l.name) && !fits(l, wanted[0])) going.set(l, 0);
    }
    // "Uske liye chole bhature kar do instead" changes one plate, not everybody's.
    const forOne = r.swap === 'current' && wanted.length === 1 && /\b(?:for (?:him|her)|uske liye|usko|for my \w+)\b/.test(t) && lineFor(wanted[0]) ? items.find((l) => !fits(l, wanted[0]) && l.quantity > 1 && l === last) ?? items.find((l) => !fits(l, wanted[0]) && l.quantity > 1) : undefined;
    if (forOne) { going.clear(); going.set(forOne, forOne.quantity - 1); wanted[0].n ??= 1; wanted[0].more = true; }
    // "Dinner for two", and then "masala dosa": that is the dinner, not a dish on top of the one Genie picked.
    const gives = !r.swap && wanted.length > 0 && !wanted.some((d) => d.act === 'add' || d.more || lineFor(d)) && !/\b(?:also|too|bhi|plus|extra|along with|saath|with (?:it|that|this))\b|^(?:and|n|aur|&)\b/.test(t) ? items.filter((l) => !going.has(l) && pickedByGenie(l)) : [];
    for (const l of gives) going.set(l, 0);
    const swapped = [...going.keys()].find((l) => going.get(l) === 0);
    const over = wanted.find((d) => (d.n ?? 1) > MAX_QUANTITY) ?? [...going].find(([, n]) => n > MAX_QUANTITY)?.[0];
    if (over || (!wanted.length && f.quantity > MAX_QUANTITY)) return tooMany(over?.name ?? 'of them');

    // Dishes that are in the cart already: a number changes them, and "add" means one more. Just naming one changes nothing.
    const fresh: Named[] = [];
    const counted: Pick[] = [];
    for (const d of wanted) {
      const line = elsewhere ? undefined : items.findLast((l) => fits(l, d) && going.get(l) !== 0);
      if (!line && last && d.n && /\bmake (?:the |my )?§/.test(t)) { notes.push(`There is no ${d.name} in your cart.`); continue; }
      if (!line) { fresh.push(d); continue; }
      const adds = d.more || d.act === 'add';
      if (d.n === undefined && !adds) continue;
      if (adds && line.quantity + (d.n ?? 1) > MAX_QUANTITY) return tooMany(line.name);
      counted.push({ dish: line as unknown as Dish, quantity: d.n ?? 1, more: adds });
    }
    const settle = async () => {
      for (const [l, n] of going) {
        const done = await call('add_to_cart', { dish_id: l.dish_id, quantity: n, mode: 'set' });
        if (done.error) return done.error.message as string;
      }
      return put(counted);
    };
    const kept = items.filter((i) => going.get(i) !== 0);
    const people = r.people ?? (wanted.length === 1 && !r.swap ? toldPeople : undefined);
    const quantityOf = (d?: Named) => d?.n ?? people ?? (d ? (r.swap || gives.length ? swapped?.quantity ?? lost ?? 1 : 1) : f.quantity);

    if (!fresh.length && r.dishes.length) {
      if (going.size || counted.length) {
        const problem = await settle();
        if (problem) return problem;
        return kept.length || counted.length ? show(notes.join(' ')) : notes.join(' ');
      }
      if (last) return show(notes.join(' '));
      if (r.dishes.some((d) => d.act === 'drop')) return suggest(); // "anything but dosa", "I hate paneer"
      return `${notes.join(' ') || 'Your cart is empty.'} ${offer ? `Would you like **${offer[1]}** from **${offer[2]}**?` : 'What would you like?'}`;
    }

    // "Butter chicken or chole bhature?" wants help with the choice.
    if (r.either) {
      const options = await choices();
      if (options.length > 1) return either(options);
      if (options.length === 1) return offerText(options[0], `I couldn't find ${and(wanted.filter((d) => !fits(options[0], d)).map((d) => `${ofKind(label(d))}**${title(label(d))}**`))}. `);
    }

    if (fresh.length === 1 && !last && /\b(?:not sure which|(?:which|what) (?:it|one|type|kinds?|dish)|kaun ?s[aie]|options?)\b/.test(t)) {
      const { options } = await search(fresh[0].name, filters, 20, kindOf(fresh[0]));
      const kinds = options.filter((d) => has(d.name, fresh[0].words)).filter((d, i, all) => all.findIndex((x) => baseName(x.name) === baseName(d.name)) === i).slice(0, 3);
      if (kinds.length > 1) return `${rows(kinds, true)}\n\n${LISTED}`;
    }

    // New dishes for a cart that keeps something have to come from the same restaurant.
    // "Rasmalai costs ₹151 at Sweet Co 111", and then "rasmalai hi de do": that one, not a dearer one from elsewhere.
    const shown = !kept.length && last && fresh.length === 1 && !restaurant ? (await fromHere(fresh[0].words, {} as Filters, kindOf(fresh[0]))).filter((d) => lastReply.includes(`**${d.name}**`)) : [];
    if (shown.length) return (await put([{ dish: shown[0], quantity: quantityOf(fresh[0]) }])) || (await settle()) || show(notes.join(' '));
    if (kept.length && fresh.length && !restaurant) {
      const picks: Pick[] = [];
      const missing: Named[] = [];
      for (const d of fresh) {
        const all = await fromHere(d.words, perPlate(filters, priced, quantityOf(d)), kindOf(d));
        const here = all.find((x) => x.name === exact.get(d)) ?? all[0];
        if (here) picks.push({ dish: here, quantity: quantityOf(d) }); else missing.push(d);
      }
      if (picks.length) {
        const problem = (await put(picks)) || (await settle());
        if (missing.length) notes.push(`${cart.restaurant.name} doesn’t have ${and(missing.map((d) => `**${title(label(d))}**`))} for you, so I left it out.`);
        return problem || show(notes.join(' '));
      }
      // They named everything they want, so look for one restaurant that has it all.
      if (kept.every((l) => wanted.some((d) => fits(l, d)))) fresh.splice(0, fresh.length, ...wanted);
    }

    // Leave out what nobody sells first, so that it does not take a share of the budget.
    const four = () => fresh.slice(0, 4).map(label);
    if (fresh.length > 4) notes.push(`I can look for four dishes at a time, so I left out ${and(fresh.slice(4).map((d) => `**${title(label(d))}**`))}. Say **add** and the name to add more.`);
    if (fresh.length > 1) {
      const sold = await call('search_restaurants', { dishes: four(), veg_only: vegFood && !fresh.some(meaty) ? true : undefined });
      const gone: string[] = sold.unavailable_dishes ?? [];
      if (gone.length && gone.length < fresh.length) {
        notes.push(`I couldn't find ${and(gone.map((g) => `${ofKind(g)}**${title(g)}**`))} in ${sold.city}, so I left it out.`);
        fresh.splice(0, fresh.length, ...fresh.filter((d) => !gone.includes(label(d))));
      }
    }
    const total = fresh.length ? fresh.reduce((n, d) => n + quantityOf(d), 0) : f.quantity;
    const limitsHere = perPlate(filters, priced, total);
    let picks: Pick[] = [];
    let place: any;
    if (fresh.length > 1 && restaurant) {
      const { places, text: problem } = await visit(restaurant);
      const elsewhere = `Say **${and(fresh.map((d) => `${quantityOf(d)} ${label(d)}`))}** without a restaurant name, and I’ll look everywhere near you.${last ? ` Your cart still has ${listed(items)}.` : ''}`;
      if (problem) return `${problem} ${elsewhere}`;
      const tables: { p: any; got: { d: Named; dish?: Dish }[]; blocked: any }[] = await Promise.all(places.slice(0, 3).map(async (p: any) => {
        const dishes: any[] = (await call('get_menu', { restaurant_id: p.restaurant_id })).dishes ?? [];
        const got: { d: Named; dish?: Dish }[] = fresh.slice(0, 4).map((d) => ({ d, dish: dishes.filter((x) => x.safe_for_you && fits(x, { words: d.words, kind: kindOf(d) }) && x.price <= (limitsHere.max_price ?? Infinity)).sort((a, b) => b.rating - a.rating)[0] }));
        return { p, got, blocked: dishes.find((x) => !x.safe_for_you && fresh.some((d) => fits(x, { words: d.words, kind: kindOf(d) }))) };
      }));
      const [best] = tables.sort((a, b) => b.got.filter((x) => x.dish).length - a.got.filter((x) => x.dish).length);
      const missing = best.got.filter((x) => !x.dish).map((x) => `**${title(label(x.d))}**`);
      if (missing.length === best.got.length) return `**${best.p.name}** has no ${missing.join(' or ')}${best.blocked || f.max_price ? ' that fits what you asked for' : ''}. ${elsewhere}`;
      if (missing.length) notes.push(`${best.p.name} has no ${missing.join(' or ')}${best.blocked || f.max_price ? ' that fits what you asked for' : ''}, so I left it out.`);
      picks = best.got.flatMap((x) => (x.dish ? [{ dish: x.dish, quantity: quantityOf(x.d) }] : []));
      place = best.p;
    } else if (fresh.length > 1) {
      if (vegFood) relies();
      const together = await call('search_restaurants', { ...limitsHere, dishes: four(), veg_only: vegFood && !fresh.some(meaty) ? true : undefined });
      if (together.error) return together.error.message;
      const [best] = together.restaurants;
      if (!best) return none(together, fresh.map(label), total);
      const missing: string[] = best.missing_dishes ?? [];
      const there = fresh.slice(0, 4).filter((d) => !missing.includes(label(d)));
      picks = there.map((d, i) => ({ dish: best.matching_dishes[i], quantity: quantityOf(d) }));
      place = best;
      if (missing.length) {
        const reason = together.excluded_for_safety.examples.find((e: any) => missing.some((m) => has(e.dish, m.replace(/^(?:veg|nonveg) /, '').split(' '))));
        notes.push(reason ? `I left out **${reason.dish}** because it ${reason.reason}.`
          : `No restaurant near you has all of these${f.max_price ? ' for that price' : ''}, and one order comes from one restaurant. I left out ${and(missing.map((m) => `**${title(m)}**`))}.`);
      }
    } else {
      const meal = wantsAMeal(text);
      const name = fresh[0]?.name;
      let { found, options } = await search(name, toldMax && !last ? { ...limitsHere, max_price: Math.floor(toldMax / total) } : limitsHere, meal ? 20 : 5, kindOf(fresh[0]));
      if (toldMax && !last && (!options.length || found.match === 'partial')) ({ found, options } = await search(name, limitsHere, meal ? 20 : 5, kindOf(fresh[0])));
      if (found.error) return found.error.message;
      if (meal && !f.cuisine && !name) options.sort(mealsFirst);
      const also = notes.length ? `${notes.join(' ')} ` : '';
      if (found.match === 'partial') options = options.filter((d) => !items.some((i) => i.dish_id === d.dish_id));
      // "Masala dosa from Dosa Junction 7", which has none: that is not the same as "there is none in the city".
      if (restaurant && name && (!options.length || found.match === 'partial')) {
        const { text: problem } = await visit(restaurant);
        const elsewhere = await call('search_restaurants', { ...limitsHere, query: name, limit: 5, veg_only: kindOf(fresh[0]) === 'veg' || undefined });
        const near = elsewhere.match === 'partial' ? undefined : (elsewhere.restaurants ?? []).flatMap((p: any) => p.matching_dishes.map((d: any) => ({ ...d, r: p }))).find((d: any) => !kindOf(fresh[0]) || fits(d, { words: [], kind: kindOf(fresh[0]) }));
        const said = `${also}${problem || `**${title(restaurant)}** has no ${label(fresh[0])}${f.max_price ? ' for that price' : ''}${whyNot(found)}.`} ${last ? `Your cart still has ${listed(items)}. ` : ''}`;
        if (near) return offerText(near, said);
        if (problem && !elsewhere.error) return `${said}${reason(elsewhere) || `I couldn't find ${ofKind(label(fresh[0]))}${label(fresh[0])} anywhere else in ${found.city} either.`} You can name another dish.`;
      }
      // "Chicken biryani, not too spicy", and every one is spicy: say so, and offer the one that comes closest.
      if (name && (f.max_spice || f.min_spice) && (!options.length || found.match === 'partial')) {
        const any = await search(name, { ...limitsHere, max_spice: undefined, min_spice: undefined } as Filters, 20, kindOf(fresh[0]));
        const [near] = any.found.match === 'partial' ? [] : any.options.sort((a, b) => (f.max_spice ? 1 : -1) * (a.spice_level - b.spice_level) || b.rating - a.rating);
        if (near) return offerText(near, `${also}The ${f.max_spice ? 'mildest' : 'spiciest'} ${label(fresh[0])} I can find has spice level ${near.spice_level} of 5. ${last ? `Your cart still has ${listed(items)}. ` : ''}`);
      }
      if (options.length && found.match === 'partial') return offerText(options[0], `${also}${[why(found, total) || `I couldn't find ${fresh[0] ? `${ofKind(label(fresh[0]))}${label(fresh[0])}` : 'that'} in ${found.city}${whyNot(found)}.`, tipFor(found, total, kindOf(fresh[0]))].filter(Boolean).join(' ')} ${last ? `Your cart still has ${listed(items)}. ` : ''}`);
      if (!options.length) return `${also}${await none(found, name ? [label(fresh[0])] : [], total, kindOf(fresh[0]))}`;
      if (found.excluded_for_safety.allergen) notes.push(`I left out ${found.excluded_for_safety.allergen} dish${found.excluded_for_safety.allergen > 1 ? 'es' : ''} because of allergies.`);
      picks = [{ dish: options[0], quantity: quantityOf(fresh[0]) }];
      place = options[0].r;
    }
    if (kept.length && place.restaurant_id !== cart.restaurant.restaurant_id) return [notes.join(' '), askReplace(picks, place.name)].filter(Boolean).join(' ');
    const same = last && place.restaurant_id === cart.restaurant.restaurant_id;
    const problem = (await put(picks, Boolean(last) && !same)) || (same ? await settle() : '');
    return problem || show(notes.join(' '));
  }
}

const tweaks = (t: string) => [CHEAPER, MILDER, HOTTER, FASTER, OTHER].some((is) => is(t));
type Food = 'veg' | 'eggless' | 'vegan' | 'jain' | 'egg';
/** Words that ask for more of the same: they keep what was asked for. */
const MORE_OF_IT = /\b(?:more (?:ideas|options|suggestions)|other (?:ideas|options)|(?:what|anything) else)\b/;
const MEAT_NAME = /^(?:chicken|mutton|lamb|fish|prawns?|crab|keema|rogan)$/;
const meaty = (d: Named) => d.words.some((w) => MEAT_NAME.test(w));
const NEGATED = /\b(?:no|not|never|none|nothing|without|avoid|skip|hates?|don['’]?t|doesn['’]?t|isn['’]?t|can['’]?t|cannot|nahi|nahin|nhi|mat)\b|n['’]t\b/;
/** "Not only veg", "it doesn't have to be veg", "anything is fine". */
const VEG_LIFTED = /\bnot (?:only|just|necessarily|strictly) veg|(?:\bnot|n['’]t|\bno need) (?:(?:have|need) to (?:be )?|(?:to )?be |only |just )*veg\b/;
const ANY_FINE = /\b(?:anything|everything) (?:is |will be )?(?:fine|ok|okay|works|chalega|goes|will do)\b/;
/** "Forget veg", "no more veg", "veg not needed". Not "no more veg biryani", which is about a dish. */
const VEG_DROPPED = /\b(?:forget(?: about)?|no more)(?: the)? veg(?:etarian)?(?: (?:thing|food|only))?\s*$|\bveg(?:etarian)? (?:is )?not (?:needed|required|necessary)\b/;
/** "My friend eats meat" and "do you have meat?" are no wish for it. */
const NOT_A_WISH = /\b(?:friend|wife|husband|brother|sister|mom|dad|he|she|they|others)\b.*\b(?:eats?|likes?|loves?)\b|\b(?:do|does) (?:you|u|they) (?:have|serve|sell)\b|\bis there\b/;
const MEAT_WISH = /\bnon[ -]?veg|\b(?:want|wants|eat|eats|like|love|craving|give|get|some|with|prefer|have|add|order)\b(?: [a-z]+){0,2} meat\b|\bmeat (?:is |would be )?(?:fine|ok|okay|good|great|please|pls|dish|option|food|works|chalega)\b|^\W*meat\W*$|\b(?:something|anything) meaty?\b/;
/**
 * The kind of food that was asked for. Veg, eggless, vegan and Jain hold for the whole chat, and with a cart for the next one (`kept`),
 * until meat or egg is wished for or veg is taken back. "Egg dinner" holds only while the next messages change that request.
 * This is no diet: a diet that was stated holds anyway, for every dish.
 */
export function foodKind(history: History, kept?: string): Food | undefined {
  let food = kept as Food | undefined;
  history.forEach(({ role, text }, i) => {
    if (role !== 'user' || SAME_BUT.test(text.trim())) return;
    const r = read(text), t = r.t, low = text.toLowerCase();
    const wanted = r.dishes.filter((d) => d.act === 'want' || d.act === 'add');
    const clauses = low.split(/[,.;!?]+| but /);
    const eggless = /\begg ?less\b/.test(low);
    if (clauses.some((c) => VEG_LIFTED.test(c) || VEG_DROPPED.test(c) || (MEAT_WISH.test(c) && !NEGATED.test(c) && !NOT_A_WISH.test(c)))
      || (ANY_FINE.test(low) && !/(?<!non[ -])\bveg/.test(low)) || readChat([text]).fine.meat) { food = undefined; return; }
    const goesOn = tweaks(t) || MORE_OF_IT.test(t);
    const opens = hasDetail(text) || IDEAS.test(t);
    const asked = isAsking(text) && !IDEAS.test(t); // "is there a chicken one?" is no wish yet
    const egg = wanted.some((d) => d.words.includes('egg'));
    // A meat or egg dish by name ends it. "Prawns and me, bad idea" is no wish for prawns.
    if (!asked && !HARMED.test(text) && (wanted.some(meaty) || (egg && !eggless))) { food = wanted.some((d) => d.words.join() === 'egg') ? 'egg' : undefined; return; }
    if (isQuestion(text) && !opens && !goesOn) return; // "is it veg?" asks, and changes nothing
    const negated = (word: RegExp) => clauses.some((c) => word.test(c) && NEGATED.test(c.slice(0, c.search(word))));
    const veg = (r.kind === 'veg' || (wanted.length > 0 && wanted.every((d) => d.kind === 'veg'))) && !negated(/\bveg/);
    const said = /\bjain\b/.test(low) && !negated(/\bjain\b/) ? 'jain' : /\bvegan\b/.test(low) && !negated(/\bvegan\b/) ? 'vegan' : eggless ? 'eggless' : veg ? 'veg' : undefined;
    if (said) food = said;
    else if (food === 'egg' && !asked && !goesOn && (opens || wanted.length) && !wanted.every((d) => d.act === 'add' || d.more) ) {
      // Naming a dish that the reply just showed is a pick from it, not a new request.
      const shown = [...(history[i - 1]?.text ?? '').matchAll(/\*\*(?:\d+ × )?(.+?)\*\*/g)];
      if (!wanted.length || !wanted.every((d) => shown.some((m) => has(m[1], d.words)))) food = undefined;
    }
  });
  return food;
}
const order = (t: string) => (/third|3rd|teesr/.test(t) ? 3 : /second|2nd|dusr/.test(t) ? 2 : 1);
const plates = (t: string) => Number(t.match(/\bx ?(\d{1,2})\b|\b(\d{1,2}) ?(?:x|plates?)\b/)?.slice(1).find(Boolean)) || undefined;
const rows = (dishes: any[], more = false) => dishes.map((d, i) => `${i + 1}. **${d.name}** from **${d.r.name}**, ${rupees(d.price)}, rated ${d.rating}${more ? `, spice level ${d.spice_level}` : ''}`).join('\n');
