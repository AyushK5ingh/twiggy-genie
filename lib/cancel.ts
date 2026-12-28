import { nameWords } from './read';

/** Which placed order a message wants to cancel. A cancelled order cannot come back, so anything but a clear answer is a question. */
export type Placed = { order_id: string; status: string; can_cancel: boolean; restaurant: { name: string }; items: { name: string; quantity: number }[] };
export type Cancel<O extends Placed = Placed> =
  /** `none`: not about cancelling a placed order. `no`: a question, a maybe or a don't. `ask`: one of several, or not clear. `part`: one dish of an order that has more. */
  | { do: 'none' | 'no' | 'ask' } | { do: 'cancel'; orders: O[] } | { do: 'part'; order: O };

/** How Genie asks which order to cancel. The words in bold name the order by its number, so an answer still means the same one when time has passed. */
const CANCEL_LIST = 'Which one? These can still be cancelled:';
export const whatIn = (o: Placed) => `${o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from ${o.restaurant.name}`;
export const askWhich = (open: Placed[]) => `${CANCEL_LIST}\n\n${open.map((o, i) => `${i + 1}. ${whatIn(o)} (**cancel order ${o.order_id}**)`).join('\n')}`;

const WORD = /\bcanc(?:el|ell|le|al)\b/;
const QUESTION = /\b(?:how|what|why|when|if|whether|(?:can|could|may|should|shall) i|should|did|have you|has|is it|is my|was|were|too late|might|may|maybe|perhaps|shayad|thinking|think|considering|wondering|later|baad|tomorrow|almost|about to|going to|wanted|unless|until|till|before|after|or)\b/;
const POLITE = /^(?:can|could|will|would) (?:you|u) /;
const DONT = /\b(?:do not|dont|don't|never|not|no need to|mat|nahi|nahin|nhi|na)\b/;
/** Words that say nothing about which order. Any other word next to a description, such as "keep", "except" or "add", makes it unclear. */
const PLAIN = new Set(("cancel cancell cancle cancal order orders one ones the my that this it its them of from at by for please pls plz plzz kindly now asap quickly fast quick immediately right away just straight i want to would like id need you u can could will a an "
  + "karo kar kardo krdo karna karni kr do de dena dedo hai h ko ka ki wala wali wale waala waali ab jaldi toh to ok okay k yes yeah yep ya haan ha no nope oh wait sorry hey hi hello genie twiggy yaar bhai number no num thanks thank placed as well").split(' '));
/** In an unclear message about one single order, these still mean "not that one" or "not now". */
const SPARES = /\b(?:except|but|keep|other|others|another|only|rather|instead|rehne|chhod|chod|leave|sirf|half|part|some|partly|besides|apart|and|aur)\b/;
const NTH: [RegExp, number][] = [[/\b(?:first|1st|pehl[aei]|pahl[aei]|oldest)\b/g, 0], [/\b(?:second|2nd|du?s?r[aei]|doosr[aei])\b/g, 1], [/\b(?:third|3rd|teesr[aei]|tisr[aei])\b/g, 2], [/\b(?:fourth|4th|chauth[aei])\b/g, 3], [/\b(?:fifth|5th)\b/g, 4]];
const LAST = /\b(?:last|latest|newest|(?:most )?recent|aakhri|akhri)\b/g;
const ALL = /\b(?:both|all|everything|every|dono|donon|sab|saare|sare)\b/g;

/** `placed` holds the orders of the last minutes, the oldest first, also those that are cancelled or delivered. So "the first order" stays the same one. */
export function readCancel<O extends Placed>(message: string, placed: O[], cart: { name: string }[], lastReply: string): Cancel<O> {
  let s = ` ${message.toLowerCase().replace(/[’‘]/g, "'").replace(/\bif (?:possible|you can|u can)\b/g, ' ')} `;
  const says = WORD.test(s);
  const listed = says && !/\bone\b|\b(?:first|second|third|1st|2nd|3rd|last)\b/.test(s) ? [] : askedToCancel(lastReply, placed);
  if (!placed.length || (!says && !listed.length)) return { do: 'none' };
  // The answer to "Which one?" needs no "cancel".
  if (!says && /^\W*(?:no|nope|nah|none|neither|nothing|nahi|nahin|koi nahi|leave|keep|never ?mind|dont|don't)\b/.test(s.trim())) return { do: s.trim().split(/\s+/).length < 6 ? 'no' : 'none' };
  if (says && DONT.test(s)) return { do: (s.match(/\bcanc/g)?.length ?? 0) < 2 && /\b(?:do not|dont|don't|never|not|no need to)\b[^.,;!]*\bcanc|\bcanc\w+ (?:mat|na|nahi|nahin|nhi)\b/.test(s) && !SPARES.test(s) ? 'no' : 'ask' };
  const polite = POLITE.test(s.trim());
  if ((/\?/.test(s) && !polite) || QUESTION.test(s)) return { do: says ? 'no' : 'none' };

  // Take out everything that describes an order, and see what is left.
  const picked: O[][] = [];
  const take = (re: RegExp, orders: O[] | ((m: RegExpMatchArray) => O[])) => {
    const found = [...s.matchAll(re)];
    for (const m of found) picked.push(typeof orders === 'function' ? orders(m) : orders);
    s = s.replace(re, ' ');
    return found.length;
  };
  const ids = take(/\btwg-[0-9a-z]+\b/g, (m) => placed.filter((o) => o.order_id.toLowerCase() === m[0]));
  if (ids) return says && !left(s).length && picked.some((p) => p.length) ? { do: 'cancel', orders: [...new Set(picked.flat())] } : { do: 'ask' };
  const order = /\borders?\b/.test(s);
  const list = listed.length ? listed : placed;
  let places = 0;
  for (const name of new Set(placed.map((o) => o.restaurant.name.toLowerCase()))) {
    const near = placed.filter((o) => o.restaurant.name.toLowerCase() === name);
    places += take(new RegExp(`\\b${name.replace(/ (\d+)$/, '(?: $1)?')}\\b`, 'g'), near);
  }
  s = s.replace(/\b(order|it|that|this) (?:first|last)\b/g, '$1 §').replace(/^\s*(?:please )?first,? (?=(?:please )?cancel)/, ' § '); // "cancel my order first" is about the time
  let nths = 0;
  for (const [re, n] of NTH) nths += take(re, list.slice(n, n + 1));
  nths += take(/(?:#|\b(?:order|no|number|option) )([1-9])\b|^\s*([1-9])\s*$/g, (m) => list.slice(Number(m[1] ?? m[2]) - 1, Number(m[1] ?? m[2])));
  const last = take(LAST, list.slice(-1));
  const all = take(ALL, []);
  if (all) picked.length = 0;
  // Dish names. The size counts only as a part of a name that is there.
  const parts = (name: string) => new Set([...nameWords(name), ...name.toLowerCase().split(/[^a-z]+/).filter(Boolean)]);
  const known = new Set(placed.flatMap((o) => o.items.flatMap((i) => [...parts(i.name)])));
  const dish = left(s).filter((w) => known.has(w) || known.has(nameWords(w)[0]));
  const has = (names: string[]) => dish.every((w) => names.some((n) => parts(n).has(w) || parts(n).has(nameWords(w)[0])));
  const amount = Number(s.match(/\b(\d{1,2})\b/)?.[1]) || (dish.length && /\b(?:one|an?) (?!order|one)/.test(s) && !/\bthe\b/.test(s) ? 1 : undefined);
  if (dish.length) { s = s.replace(/\b\d{1,2}\b|[x×]/g, ' '); picked.push(placed.filter((o) => has(o.items.map((i) => i.name)))); }
  const rest = left(s).filter((w) => !dish.includes(w) && !(w === 'and' && (nths > 1 || dish.length > 1)));

  if (!picked.length && !all) {
    if (!says) return { do: 'none' };
    const live = placed.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
    if (cart.length) return { do: 'none' }; // the cart comes first, and there it is asked
    if (rest.length && SPARES.test(s)) return { do: 'ask' };
    if (live.length > 1) return { do: 'ask' };
    return { do: 'cancel', orders: live.length ? live : placed.slice(-1) };
  }
  if (rest.length) return { do: !says || (dish.length && !order && !all && picked.length === 1) ? 'none' : 'ask' };
  if (all) {
    if (picked.length) return { do: 'ask' };
    if (cart.length) return { do: order || listed.length ? 'ask' : 'none' };
    const open = list.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
    return open.length || list.some((o) => o.status === 'CANCELLED') ? { do: 'cancel', orders: open.length ? open : list } : { do: 'ask' };
  }
  // "The last one" with a full cart, or a dish that is in the cart too: it could be the cart.
  if (cart.length && !order && !places && !listed.length) return { do: dish.length && !cart.some((c) => has([c.name])) ? 'ask' : 'none' };
  if (dish.length && cart.some((c) => has([c.name]))) return { do: 'ask' };
  const several = nths > 1 && !last && !places && !dish.length;
  const both = several ? [...new Set(picked.flat())] : placed.filter((o) => picked.every((p) => p.includes(o)));
  if (several ? both.length !== nths : both.length !== 1) return { do: 'ask' };
  const [one] = both;
  // One dish of a placed order cannot be taken out. As the answer to "Which one?" a dish only says which order.
  if (dish.length && !listed.length && (one.items.length > 1 || (amount && amount < one.items[0].quantity))) return { do: 'part', order: one };
  return { do: 'cancel', orders: both };
}

const left = (s: string) => s.split(/[^a-z0-9§']+/).filter((w) => w && !PLAIN.has(w));

/** The orders that the last reply asked about, in the order it named them. Genie's own list has their numbers, a model names restaurants or dishes. */
export function askedToCancel<O extends Placed>(reply: string, placed: O[]): O[] {
  if (!reply.includes(CANCEL_LIST) && !/\bcancel\b[^.!?\n]*\?/i.test(reply)) return [];
  const at = (o: O) => { 
    const id = reply.indexOf(o.order_id);
    const alone = placed.filter((x) => x.restaurant.name === o.restaurant.name).length < 2;
    return id >= 0 ? id : reply.indexOf(alone ? o.restaurant.name : o.items[0].name.replace(/ \(.*$/, ''));
  };
  const named = placed.filter((o) => at(o) >= 0).sort((a, b) => at(a) - at(b));
  return new Set(named.map(at)).size === named.length ? named : [];
}
