import { nameWords } from './read';

/**
 * Which placed order a message cancels. A cancelled order cannot come back, so this does not try to understand every sentence.
 * It knows a short list of clear requests, matched as a whole. For everything else nothing is cancelled, and the user gets a button for each order.
 */
export type Placed = { order_id: string; status: string; can_cancel: boolean; restaurant: { name: string }; items: { name: string; quantity: number }[] };
export type Cancel<O extends Placed = Placed> =
  /** `none`: not about a placed order. `no`: a clear don't. `ask`: anything that is not clear. `part`: one dish of an order that has more. */
  | { do: 'none' | 'no' | 'ask' } | { do: 'cancel'; orders: O[] } | { do: 'part'; order: O };

export const whatIn = (o: Placed) => `${o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from ${o.restaurant.name}`;
/** The words in bold name each order by its number, so a tap or an answer still means the same one when time has passed. */
export const askWhich = (open: Placed[]) => `${open.length === 1 ? 'Do you want to cancel this order?' : 'Which order do you want to cancel?'}\n\n${open.map((o, i) => `${i + 1}. ${whatIn(o)} (**cancel order ${o.order_id}**)`).join('\n')}`;
const ROW = /^\d+\. .+ \(\*\*cancel order (\S+)\*\*\)$/gm;

const ABOUT = /\bcanc(?:el|ell|le|al)\b|\b(?:i want|get) (?:\w+ ){1,8}cancell?ed\W*$/;
const DONT = /\b(?:do not|dont|don't|never|not|won't|wont|no need to)(?: \w+){0,2} canc|\bcanc\w+(?: kar| karna| karo)? (?:mat|nahi|nahin|nhi|nai)\b|\b(?:mat|nahi|nahin|nhi|nai) canc/;
const YES = /^(?:(?:yes|yeah|yep|haan|ha|sure|ok|okay|yes please|yes sure|ok yes|ji haan|haan ji)(?: please| pls| cancel| do it| go ahead| kar do| cancel it| cancel kar do| please cancel it)*)$/;

const CANCEL = 'canc(?:el|ell|le|al)';
const DO = '(?:kar do|karo|kardo|krdo|kr do|kar de|kar dena|kar dijiye|karna|karna hai|karwa do)';
const POLITE = /^(?:please|pls|plz|kindly|ok|okay|yes|yeah|yep|haan|hey|hi|hello|genie|actually|also|just|sorry|oh|wait|then|now|can (?:you|u)|could (?:you|u)|i want to|i would like to|i'd like to|i need to|i have to|go ahead and) /;
const AFTER = / (?:please|pls|plz|now|right now|asap|immediately|right away|quickly|fast|jaldi|thanks|thank you|bhai|yaar|(?:it was )?(?:a |by )mistake|(?:i )?changed my mind|wrong address|ordered by mistake)$/;
const NTH = [['first', '1st', 'pehla', 'pehli', 'pahla'], ['second', '2nd', 'dusra', 'dusri', 'doosra', 'doosri'], ['third', '3rd', 'teesra', 'teesri'], ['fourth', '4th', 'chautha'], ['fifth', '5th']];
const ONE = '(?: (?:order|one|wala|wali|wala order|order wala|wali order))?';

/** True when the reply holds our own question, so a yes to it is about a placed order and never about the cart. */
export const asksCancel = (reply: string) => reply.search(ROW) >= 0;

// "cancel my order?" is a question, "can you cancel my order?" is not.
const tidy = (text: string) => ` ${text.replace(/\?\s*$/, (q) => (/^\W*(?:please )?(?:can|could) (?:you|u) /.test(text) ? '' : q)).replace(/twg-/g, 'twg').replace(/[.,!;:()"×-]+/g, ' ')} `.replace(/\s+/g, ' ').trim();
/** Without the polite words around it. */
function bare(s: string) {
  for (const re of [POLITE, AFTER]) for (let was = ''; was !== s;) { was = s; s = s.replace(re, ''); }
  return s;
}

const WHOLE = '(?:it|this|that|all|everything|sab|(?:(?:the|my) )?(?:(?:whole|full|entire) )?(?:order|cart))';
const EMPTY_IT = new RegExp(`^(?:${CANCEL}(?: ${DO})?(?: ${WHOLE})?|(?:${WHOLE}(?: ko)? )?${CANCEL}(?: ${DO})?)$`);
/** A clear request to cancel, matched as a whole: it may empty the cart. "Cancel charges" and "do you cancel orders" are not one. */
export const clearRequest = (message: string) => {
  const text = message.toLowerCase().replace(/[’‘]/g, "'");
  const end = text.match(/[.,?!]\s*(then\b[^?]*)$/)?.[1] ?? text; // "the place is closed? then cancel"
  return EMPTY_IT.test(bare(tidy(end).replace(/^(?:never ?mind|nvm) /, '')));
};

/** `placed` holds the orders of the last minutes, the oldest first, also those that are cancelled or delivered. */
export function readCancel<O extends Placed>(message: string, placed: O[], cart: { name: string }[], lastReply: string): Cancel<O> {
  const text = message.toLowerCase().replace(/[’‘]/g, "'");
  const list = listed(lastReply, placed);
  const says = ABOUT.test(text);
  if (!placed.length || (!says && !list.length)) return { do: 'none' };

  // Other letters and signs than these could mean anything.
  let s = tidy(text);
  const strange = /[^a-z0-9 ']/.test(s) || s.length > 120;
  if (!says) {
    if (/^(?:no|nope|nah|none|neither|nothing|nahi|nahin|koi nahi|leave|keep|never ?mind|don't|dont)\b/.test(s)) return { do: s.split(' ').length < 6 ? 'no' : 'none' };
    if (strange) return { do: 'none' };
    if (/^(?:ok|okay)$/.test(s)) return { do: 'ask' }; // may also mean "fine, nothing was cancelled"
    if (YES.test(s)) return list.length === 1 ? { do: 'cancel', orders: list } : { do: 'ask' };
  }
  s = bare(s);

  let which: string | undefined;
  if (!says) which = s;
  else if (!strange) {
    const m = s.match(new RegExp(`^${CANCEL}(?: ${DO})?(?: (.+))?$`)) ?? s.match(new RegExp(`^(.+?)(?: ko)? ${CANCEL}(?: ${DO})?$`)) ?? s.match(/^(?:i want|get) (.+) cancell?ed$/);
    if (m) which = m[1] ?? '';
  }
  const live = placed.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
  const order = /\borders?\b/.test(text);
  // Not clear. With a full cart and no word about an order it may well be about a dish in the cart, and there nothing is lost.
  const unclear: Cancel<O> = { do: says && DONT.test(text) && (text.match(/canc/g)?.length ?? 0) < 2 && !/[,;]|\b(?:but|and|other)\b/.test(text) ? 'no' : cart.length && !order ? 'none' : 'ask' };
  if (which === undefined || (says && DONT.test(text))) return unclear;
  which = which.replace(/^(?:the|my|this|that|mera|meri|mere|ye|yeh|wo|woh) /, '');

  // No description: only one order, and nothing in the cart that could be meant instead. After our own question it is the order we asked about.
  if (/^(?:|the|my|it|this|that|order|this one|that one|this order|that order)$/.test(which)) {
    if (!says) return { do: 'none' };
    if (cart.length && !list.length) return { do: 'none' };
    const those = list.length ? list : live;
    return those.length === 1 ? { do: 'cancel', orders: those } : { do: 'ask' };
  }
  const all = which.match(/^(?:(both|dono|donon)|all|everything|every order|sab|saare|sare)(?: (?:of them|(?:the |my )?orders?|of my orders))?$/);
  if (all) {
    if (cart.length) return { do: order || list.length ? 'ask' : 'none' };
    const those = list.length ? list : live;
    return those.length && (!all[1] || those.length === 2) ? { do: 'cancel', orders: those } : { do: 'ask' };
  }
  const id = which.match(/^(?:order )?twg([0-9a-z]+)$/);
  if (id) {
    const one = placed.find((o) => o.order_id.toLowerCase() === `twg-${id[1]}`);
    return one ? { do: 'cancel', orders: [one] } : { do: 'ask' };
  }

  // A place in the list. Without a list the orders are counted from the oldest, but only while nobody can count them in another way.
  const place = which;
  let nth = NTH.findIndex((l) => new RegExp(`^(?:${l.join('|')})${ONE}$`).test(place));
  const number = which.match(/^(?:(?:order|number|no|order number|order no|option) )?(\d)$/);
  if (number && (list.length || /[a-z]/.test(which))) nth = Number(number[1]) - 1;
  if (new RegExp(`^(?:last|latest|newest|most recent|aakhri|akhri)${ONE}$`).test(which)) nth = (list.length ? list : placed).length - 1;
  if (nth >= 0) {
    if (cart.length && !order && !list.length) return { do: 'none' };
    // A model may have written a list of its own, in another order.
    const one = list.length ? list[nth] : placed.every((o) => o.can_cancel) && !/^\s*(?:\d+[.)]|[-*•]) /m.test(lastReply) ? placed[nth] : undefined;
    return one ? { do: 'cancel', orders: [one] } : { do: 'ask' };
  }

  // A restaurant, a dish, or a dish from a restaurant.
  let near = live;
  for (const name of new Set(live.map((o) => o.restaurant.name))) {
    const from = name.toLowerCase().replace(/ (\d+)$/, '(?: $1)?');
    const at = which.match(new RegExp(`^(?:(.*?) ?(?:order |one )?from )?${from}(?: (?:ka|ki|wala|wali))?(?: order| one)?$`));
    if (at) { near = live.filter((o) => o.restaurant.name === name); which = at[1] ?? ''; break; }
  }
  which = which.replace(/^(?:order|one)$/, '').replace(/ (?:from|in) (?:my|the|this) (?:order|cart)$/, '');
  const dish = which.match(/^(?:(\d{1,2}|one|an?) (?:x )?)?(.+?)(?: (?:order|one|wala|wali|wala order|wali order))?$/);
  const words = which ? dish![2].split(' ').map((w) => nameWords(w)[0] ?? w) : [];
  const parts = (name: string) => [...nameWords(name), ...name.toLowerCase().split(/[^a-z]+/).filter(Boolean)];
  const has = (name: string) => words.length > 0 && words.every((w) => parts(name).includes(w));
  if (which) {
    // Also in the cart: after our own question too it is not clear which of the two is meant. "2 pav bhaji" is a new wish.
    if (cart.some((c) => has(c.name))) return { do: (order || (list.length && (says || !dish?.[1]))) && live.some((o) => o.items.some((i) => has(i.name))) ? 'ask' : 'none' };
    near = near.filter((o) => o.items.some((i) => has(i.name)));
  } else if (near === live) return unclear;
  if (!says && !near.length) return { do: 'none' };
  if (near.length !== 1 || (cart.length && !order && !list.length && which)) return { do: near.length || !cart.length || order ? 'ask' : 'none' };
  const [one] = near;
  const amount = dish?.[1] && which ? Number(dish[1]) || 1 : undefined;
  if (!says && amount) return { do: 'none' }; // "2 pav bhaji" is a new wish, not an answer
  // One dish of a placed order cannot be taken out. As the answer to "Which one?" a dish only says which order.
  if (which && !list.length && (one.items.length > 1 || (amount && amount !== one.items[0].quantity))) return { do: 'part', order: one };
  return { do: 'cancel', orders: [one] };
}

/** The orders in our own question, in its order. */
const listed = <O extends Placed>(reply: string, placed: O[]) => [...reply.matchAll(ROW)].flatMap(([, id]) => placed.filter((o) => o.order_id === id));

/** "Yes" to a model's own "Should I cancel the Pav Bhaji from Urban Junction 109?". Only the question itself counts, and it must be about one order. */
export function agreedToCancel<O extends Placed>(message: string, placed: O[], lastReply: string): O | undefined {
  const s = message.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const question = lastReply.split(/(?<=[.!?])\s+|\n+/).filter((q) => q.trim().endsWith('?')).at(-1)?.toLowerCase();
  if (!YES.test(s) || !question || !/\b(?:should|shall|can|may) i cancel\b|\b(?:do you want|would you like|want) (?:me )?to cancel\b/.test(question)) return;
  if (/\b(?:or|not|keep|leave|instead|except|but)\b|n't\b/.test(question)) return;
  const live = placed.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
  const named = (o: O) => [o.order_id, o.restaurant.name, ...o.items.map((i) => i.name.replace(/ \(.*$/, ''))].filter((n) => question.includes(n.toLowerCase())).length;
  const best = Math.max(0, ...live.map(named)), those = best ? live.filter((o) => named(o) === best) : live;
  return those.length === 1 && live.filter((o) => named(o)).length <= 1 ? those[0] : undefined;
}
