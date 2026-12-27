/**
 * Reads a message for basic mode: which dishes, how many, and what to do with them.
 * It never touches the cart or the database, so every rule here is easy to test.
 *
 * Dish names are first replaced by marks: "idli instead of the masala dosa" becomes "§0 instead of the §1".
 * The rules then only deal with ordinary words. When a rule is not sure, it says nothing, and the cart stays as it is.
 */
import { withoutLimits } from './domain';

/** Every dish on the menus, without its size. A test compares this list with data/dishes.json. */
export const MENU = ['Mysore Masala Dosa', 'Chettinad Chicken', 'Rava Upma', 'Idli Sambar', 'Medu Vada', 'Masala Dosa', 'Lemon Rice', 'Veg Manchurian', 'Kung Pao Chicken',
  'Chilli Paneer', 'Schezwan Fried Rice', 'Egg Fried Rice', 'Veg Hakka Noodles', 'Paneer Biryani', 'Egg Biryani', 'Veg Dum Biryani', 'Mutton Biryani', 'Hyderabadi Chicken Biryani',
  'Pav Bhaji', 'Vada Pav', 'Pani Puri', 'Dabeli', 'Bhel Puri', 'Chicken Kathi Roll', 'Sprouts Chaat', 'Paneer Tikka Salad', 'Millet Khichdi', 'Grilled Chicken Bowl', 'Quinoa Salad',
  'Rasmalai', 'Fruit Custard', 'Peanut Chikki', 'Gulab Jamun', 'Chocolate Brownie', 'Jeera Rice', 'Chole Bhature', 'Dal Makhani', 'Aloo Paratha', 'Rogan Josh', 'Butter Chicken',
  'Paneer Butter Masala', 'Kadai Paneer', 'Veg Thali', 'Fish Fry', 'Crab Masala', 'Prawn Curry'];
/** Asked for often, but not on any menu. Knowing them lets Genie say so, not offer "butter chicken" for "butter naan". */
const OFF_MENU = new Set('naan roti chapati samosa pizza burger pasta momo lassi coffee tea chai juice soup raita papad sandwich maggi kebab korma kulfi poha uttapam pulao kheer jalebi ladoo'.split(' '));
/** Words that describe a dish. Alone they are not one: "less butter", "extra masala". */
const NOT_ALONE = new Set('butter masala lemon fried fry grilled bowl dum chilli pani'.split(' '));
/** Half a dish: "chicken curry" is one dish, although "dal rice" is two. */
const INGREDIENT = new Set('chicken paneer egg fish mutton prawn crab aloo'.split(' '));
/** Part of a dish name, but too general to search for. */
const LOOSE = new Set('veg nonveg peanut fruit'.split(' '));

export const singular = (w: string) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
export const nameWords = (name: string) => name.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/).filter(Boolean).map(singular);
export const baseName = (name: string) => name.replace(/ \([^)]*\)$/, '');
const MENU_WORDS = MENU.map(nameWords);
const VOCABULARY = new Set([...MENU_WORDS.flat().filter((w) => !LOOSE.has(w)), ...OFF_MENU]);

// ---------------------------------------------------------------- spelling

const SPELLING: Record<string, string> = { idly: 'idli', dhal: 'dal', daal: 'dal', panir: 'paneer', wada: 'vada', jamoon: 'jamun', chilly: 'chilli', chili: 'chilli', chana: 'chole', brinji: 'biryani' };
/** Ordinary words that are one letter away from a dish. */
const REAL_WORDS = new Set('better batter bitter butler button choice chose chosen close rolls doses dosed pasts paste pastas masks prawns burgers frying salary friend friends fries friday curious currently chicks thanks thank grill bowls bowel lemons coffees batters betters bitters bugger burner burners buster butlers carry carries chant chants chart charts chats cheat cheats chill chills choke chore chores coffer curly curvy fired freed juicy juicer juiced karma lasso mallet mullet miller milled pander papal pasty pawns roman romans samba spout'.split(' '));

/** Edit distance where swapping two neighbouring letters counts as one mistake. */
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const isDishWord = (w: string) => VOCABULARY.has(w) || VOCABULARY.has(singular(w));

/** "noodels" is noodles, and "biriyani" is biryani. Short words and real words stay as they are. */
export function fixSpelling(w: string): string {
  if (Object.hasOwn(SPELLING, w)) return SPELLING[w];
  if (w.length < 5 || w.length > 14 || isDishWord(w) || REAL_WORDS.has(w)) return w;
  const s = singular(w);
  let best = w, least = 3;
  for (const v of VOCABULARY) {
    // Short names are too close to ordinary words, so only a doubled letter is forgiven: "dossa", but not "chair" for "chai".
    if (v.length < 5) { if (s.replace(/(.)\1/g, '$1') === v) return v; continue; }
    const allowed = v.length >= 8 ? 2 : 1;
    if (v[0] !== s[0] || Math.abs(v.length - s.length) > allowed) continue;
    const n = distance(s, v);
    if (n <= allowed && n < least) { best = v; least = n; }
  }
  return best;
}

// ------------------------------------------------------------- dish names

/** "from Sweet Corner 85" names a restaurant. Its words and number are not a cuisine or a quantity. */
export const FROM = /\bfrom ((?:(?!under|below|within|for|in|max|any)[a-z']+ ){1,3}\d{1,3})\b/i;

const onMenu = (words: string[]) => MENU_WORDS.some((m) => words.every((w) => m.includes(w)));
const whole = (words: string[]) => (words.length === 1
  ? OFF_MENU.has(words[0]) || (onMenu(words) && !INGREDIENT.has(words[0]) && !NOT_ALONE.has(words[0]))
  : onMenu(words) && !words.every((w) => NOT_ALONE.has(w)));

/** "dal makhani jeera rice" is two dishes. "chicken curry" stays one, although no menu has it. */
function split(words: string[]): string[][] {
  if (words.length < 2 || onMenu(words)) return [words];
  for (let i = words.length - 1; i > 0; i--) {
    if (!whole(words.slice(0, i))) continue;
    const rest = split(words.slice(i));
    if (rest.every(whole)) return [words.slice(0, i), ...rest];
  }
  return [words];
}

/** Replaces every dish name by a mark. */
function markDishes(t: string) {
  const dishes: string[][] = [];
  const out = t.replace(/[a-z]+/g, fixSpelling).replace(/\bpao bhaji\b/g, 'pav bhaji')
    .replace(/[a-z]+(?:[ -]+[a-z]+)*/g, (run) => {
      const parts: string[] = [];
      let dish: string[] = [];
      const end = () => {
        const kept = dish.filter((w) => !LOOSE.has(w));
        if (kept.length && !kept.every((w) => NOT_ALONE.has(w))) for (const d of split(kept)) { parts.push(`§${dishes.length}`); dishes.push(d); }
        else parts.push(...dish);
        dish = [];
      };
      const words = run.split(/[ -]+/);
      words.forEach((w, i) => {
        const loose = LOOSE.has(w) && ((dish.length > 0) || isDishWord(words[i + 1] ?? ''));
        if (isDishWord(w)) dish.push(singular(w));
        else if (loose) dish.push(w);
        else { end(); parts.push(w); }
      });
      end();
      return parts.join(' ');
    });
  return { t: out, dishes };
}

// ---------------------------------------------------------------- reading

const NUMBERS: Record<string, number> = { zero: 0, one: 1, ek: 1, two: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };

export type Named = { words: string[]; name: string; n?: number; more?: boolean; act: 'want' | 'add' | 'drop' | 'keep' };
export type Reading = {
  /** The message in small letters, with § for dishes, digits for numbers, and without prices, times and allergies. */
  t: string;
  dishes: Named[];
  /** "swap it for a dosa" replaces the current dish. "dosa instead of idli" says itself which one goes. */
  swap?: 'current' | 'named';
  /** A number that is about the whole message and not about one dish: "make it 2", "4 each", "one more". */
  count?: { n: number; how: 'set' | 'more' | 'less'; each: boolean };
  people?: number;
  max_price?: number;
  max_eta_minutes?: number;
  kind?: 'veg' | 'nonveg';
};

const MONEY = '(?:₹|rs\\.?|inr)';
const AMOUNT = '(\\d[\\d,]{1,6})\\b';
const NOT_MONEY = '(?!\\s*(?:min|hour|hr|km|am\\b|pm\\b|baje|people|log\\b|plate|§))';
const PRICE = [
  new RegExp(`(?:under|below|less than|within|max|upto|up to|not more than|budget(?: is| of| to)?(?: only| just| now)*|only have)\\s*${MONEY}?\\s*${AMOUNT}${NOT_MONEY}`),
  new RegExp(`${MONEY}?\\s*${AMOUNT}\\s*(?:rupees?|rs|bucks)?\\s*(?:se kam|ke andar|ke under|max\\b|ka budget|budget|or less)`),
];
const OTHER_MONEY = new RegExp(`${MONEY}\\s*\\d[\\d,]*|\\d[\\d,]*\\s*(?:rupees?|rs\\b|bucks|/-)`, 'g');
const TIMES = /\b\d{1,3}\s*-?\s*(?:min|mins|minutes?|hours?|hrs?|ghante|am|pm|baje|o'?clock|kms?|metres?|meters?)\b|\b(?:at|around|till|until) \d{1,2}(?::\d\d)?\b(?!\s*(?:plates?|§))/g;

// Every word here ends in a space. Without that, "111111" could be split in endless ways, and one message could hang the server.
const FEW = '(?:(?:the|my|a|an|any|that|this|those|some|all|more|extra|of|also|ko|bhi|plates?|portions?|pieces?|pcs|x|×|\\d{1,3}) )*';
const CHAIN = `§\\d+(?:(?:,(?! \\d)| (?:and|aur|&|\\+|n|or|ya))? ${FEW}§\\d+)*`;
const DROP = '(?:remove|delete|drop|cancel|skip|leave(?: out)?|forget(?: about)?|take (?:out|off|away)|get rid of|minus)';
const HINDI_DROP = '(?:hata|nikal|cancel|remove|rehne d|chh?od|skip)[a-z]*';
const NOT = "(?:don't|dont|do not|never|not to|no need to)";
const KEEP = [`${NOT} (?:${DROP}|change|touch|swap|replace) ${FEW}(${CHAIN})`, `\\bkeep ${FEW}(${CHAIN})`, `(${CHAIN}) (?:ko )?(?:mat|nahi|nahin) ${HINDI_DROP}`];
const LEAVE = [
  `${NOT} (?:want|need|add|get|give|order|include|send|put|have)(?: me)? ${FEW}(${CHAIN})`, `\\b${DROP} ${FEW}(${CHAIN})`,
  `\\b(?:no|not|without|bina) ${FEW}(${CHAIN})(?! only)`, `(${CHAIN}) (?:ko |wala |wali )?(?:${HINDI_DROP}|nahi|nahin|nhi|mat)\\b`,
];
const VERB = '(?:swap|replace|change|switch|exchange)';
const INTO = '(?:to|with|for|by|into|and get|and add)';

/** Words that may stand around a number when the message is only about how many. Any other word, and it is not. */
const COUNT_WORDS = new Set(("make it that them this these those to for of us we are we're now only just no nope wait actually is fine ok okay yes yeah haan please pls people persons person ppl log hum plate plates portion portions "
  + 'de do dedo kar kardo karo qty quantity increase reduce decrease change set by total each both all dono sab more aur extra add less instead i want need give me get then hmm sorry the a in there '
  + "there's hai hain chahiye bas sirf hi but so oh arre yaar bhai order enough will be good and ji lo dijiye").split(' '));

/** Reads the first `limit` letters. Allergies are read elsewhere, from the whole message. */
export function read(text: string, limit = 1500): Reading {
  let t = withoutLimits(text.slice(0, limit).replace(/[’‘]/g, "'").replace(FROM, ' ').toLowerCase()).replace(/\bbowls? of\b/g, ' ');
  t = t.replace(/\b(?:one|1|ek) of (?:us|them|my [a-z]+)\b/g, ' ').replace(/\b(?:one|ek|1) (?:more |last |aur )?(?:thing|sec|second|minute|min|moment|question|baat|cheez)\b/g, ' ')
    .replace(/\banother one\b/g, '1 more').replace(/\banother(?= [a-z])(?! (?:dish|option|restaurant|place|thing|time|day))/g, '1 more').replace(/\b(?:a )?couple of\b/g, '2')
    .replace(/(?<=\b(?:that|this|which|first|second|third|last|other|cheaper|cheapest|spicy|spicier|milder|better|good|same|the|nice|any|no|veg|large) )one\b/g, 'it')
    .replace(new RegExp(`\\b(?:${Object.keys(NUMBERS).join('|')})\\b`, 'g'), (w) => String(NUMBERS[w]));

  const eta = Number(t.match(/(\d{1,3})\s*-?\s*(?:min|mins|minutes?)\b/)?.[1]) || undefined;
  t = t.replace(TIMES, ' ');
  let max_price: number | undefined;
  for (const re of PRICE) {
    const m = t.match(re);
    if (m) { max_price ??= Number(m[1].replace(/,/g, '')) || undefined; t = t.replace(m[0], ' '); }
  }
  t = t.replace(OTHER_MONEY, ' ');
  const kind = /\bnon[ -]?veg/.test(t) ? 'nonveg' as const : /\bveg(?:etarian)?\b(?! (?:wala |wali )?(?:nahi|nahin|nhi|mat)\b)/.test(t) ? 'veg' as const : undefined;

  const marked = markDishes(t.replace(/\b(x|×)(\d)/g, '$1 $2').replace(/(\d)(x|×)\b/g, '$1 $2'));
  // Hindi "do" is two, but only right before a dish or a counting word. "Can you do more chutney" is English.
  t = marked.t.replace(/(?<!\b(?:you|u|we|i|they|to|can|could|please|kar|de|bhej) )\bdo (?=(?:plates? |aur )?§|(?:aur|plates?|kar|de|kardo|dedo|do|hi)\b)/g, '2 ').replace(/\s*([&+])\s*/g, ' $1 ').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim();

  const people = Number(t.match(/\bfor (\d{1,2})\b(?! *§)/)?.[1] ?? t.match(/(?:\bwe are|\bwe're|\bhum|\bthere are) (?:now |only )?(\d{1,2})\b/)?.[1] ?? t.match(/\b(\d{1,2}) (?:people|persons?|ppl|log|logon|of us|guests)\b/)?.[1]) || undefined;

  // "dosa 2, idli 3" puts every number after its dish. Otherwise a number belongs to the dish that follows it.
  const order = t.match(/§?\d+/g) ?? [];
  const numbersLast = order.length > 2 && order.length % 2 === 0 && order.every((x, i) => x.startsWith('§') === (i % 2 === 0));
  const dishes: Named[] = marked.dishes.map((words, i) => {
    const before = numbersLast ? null : t.match(new RegExp(`(?<![\\d§])(\\d{1,3}) ?(?:x|×)? ?((?:(?:plates?|portions?|pieces?|pcs|servings?|cups?|glass|extra|aur|of|the|more|veg|large|regular|special|combo|spicy|hot|nice|good|small|big) )*)§${i}(?!\\d)`));
    const after = before ? null : t.match(new RegExp(`§${i} (?:(?:to|for|x|×|only|just|ko|ki|ka|ke|quantity|qty|plates?|-|bhi) )*(\\d{1,3})\\b ?(more|aur|extra)?${numbersLast ? '' : '(?! ?(?:(?:plates?|of|the|x) )*§)'}`));
    const n = before?.[1] ?? after?.[1];
    return { words, name: words.join(' '), n: n === undefined ? undefined : Number(n), more: /\b(?:more|aur|extra)\b/.test(before?.[2] ?? after?.[2] ?? '') || undefined, act: 'want' };
  });
  // "2 plates idli vada" is two of each.
  dishes.forEach((d, i) => { if (d.n === undefined && i && t.includes(`§${i - 1} §${i}`)) d.n = dishes[i - 1].n; });
  const every = t.match(/\b(\d{1,3}) (?:of )?each\b|\beach (\d{1,3})\b/);
  if (every) for (const d of dishes) d.n = Number(every[1] ?? every[2]);
  const marks = (s?: string) => [...(s ?? '').matchAll(/§(\d+)/g)].map((m) => dishes[Number(m[1])]);
  const setAct = (sources: string[], act: Named['act']) => {
    for (const s of sources) for (const m of t.matchAll(new RegExp(s, 'g'))) for (const d of marks(m[1])) d.act = act;
  };
  setAct([`\\b(?:add|also|plus|include) ${FEW}(${CHAIN})`, `(${CHAIN}) (?:also|too|bhi|as well)\\b`, `\\baur (?:ek |\\d+ )?(${CHAIN})$`], 'add');

  let swap: Reading['swap'];
  const goes = (re: string, out: number, into?: number) => {
    const m = t.match(new RegExp(re));
    if (!m) return;
    swap = 'named';
    for (const d of marks(m[out])) d.act = 'drop';
    if (into) for (const d of marks(m[into])) d.act = 'add';
  };
  goes(`(${CHAIN})[^§.]{0,12}(?:instead of|rather than|in place of) ${FEW}(${CHAIN})`, 2, 1);
  if (!swap) goes(`(?:instead of|rather than|in place of) ${FEW}(§\\d+)`, 1);
  if (!swap) goes(`(${CHAIN}) (?:ki|ke|ka) (?:jagah|badle|bajay)e? ${FEW}(${CHAIN})?`, 1, 2);
  if (!swap) goes(`\\b${VERB} ${FEW}(${CHAIN}) ${INTO} ${FEW}(${CHAIN})`, 1, 2);
  if (!swap) goes(`\\b${VERB} ${FEW}(${CHAIN}) ${INTO} (?:something|anything)`, 1);
  const negated = new RegExp(`${NOT} (?:make|${VERB})`).test(t);
  if (!swap && !negated && new RegExp(`\\b(?:${VERB}|make|turn) (?:it|that|this|them|(?:the |my )?order|everything)(?: ${INTO})? ${FEW}§|\\b${VERB} ${INTO} ${FEW}§|\\bback to ${FEW}§|§\\d+(?: [a-z]+)? instead\\b(?! of)`).test(t)) swap = 'current';
  if (swap !== 'named') setAct(LEAVE, 'drop');
  setAct(KEEP, 'keep');

  return { t, dishes, swap, count: dishes.length ? undefined : countOnly(t), people, max_price, max_eta_minutes: eta, kind };
}

function countOnly(t: string): Reading['count'] {
  const every = /\b(?:each|both|all|dono|sab|sabhi)\b/.test(t);
  if (/\b(?:don't|dont|not|never|mat)\b/.test(t)) return undefined;
  const make = t.match(/\b(?:make|set) (?:it|that|this|them|both|all)(?: both| all)? ?(?:(?:for|to|only|just) )*(\d{1,3})\b/);
  if (make) return { n: Number(make[1]), how: 'set', each: every };
  const numbers = t.match(/\d+/g) ?? [];
  if (numbers.length !== 1 || !(t.match(/[a-z']+/g) ?? []).every((w) => COUNT_WORDS.has(w))) return undefined;
  const n = Number(numbers[0]);
  if (/\b(?:reduce|decrease)\b.*\bby\b|\d+ less\b/.test(t)) return { n, how: 'less', each: every };
  if (/\d+ (?:more|aur|extra)\b|\baur \d+|\bincrease\b.*\bby\b|\badd \d+/.test(t)) return { n, how: 'more', each: every };
  return { n, how: 'set', each: every };
}

/** The dishes a request names, as phrases: "chicken biryani and two dosas" gives ["chicken","biryani"] and ["dosa"]. */
export const askedDishes = (text: string): string[][] => read(text, 4000).dishes.filter((d) => d.act === 'want' || d.act === 'add').map((d) => d.words);
