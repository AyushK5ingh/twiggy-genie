/**
 * Reads a message for basic mode: which dishes, how many, and what to do with them.
 * It never touches the cart or the database, so every rule here is easy to test.
 *
 * Dish names are first replaced by marks: "idli instead of the masala dosa" becomes "§0 instead of the §1".
 * The rules then only deal with ordinary words. When a rule is not sure, it says nothing, and the cart stays as it is.
 */
import { withoutLimits } from './limits';

/** Real brands and apps that people name out of habit. Everything here is made up, so Genie has to say so. */
const BRANDS: [RegExp, string][] = [
  [/kfc/, 'KFC'], [/mc ?donald['’]?s?|mcd|maccas/, 'McDonald’s'], [/domino['’]?s?(?! effect)/, 'Domino’s'], [/pizza hut/, 'Pizza Hut'], [/burger king(?!-| size)/, 'Burger King'], [/(?<!\b(?:near|at|by|the|outside|opposite) )subway(?! station)/, 'Subway'], [/starbucks/, 'Starbucks'],
  [/taco bell/, 'Taco Bell'], [/popeyes/, 'Popeyes'], [/dunkin(?:['’]? donuts)?/, 'Dunkin’'], [/baskin robbins/, 'Baskin Robbins'], [/haldiram['’]?s?/, 'Haldiram’s'], [/bikanervala/, 'Bikanervala'], [/sar?avana bhavan/, 'Saravana Bhavan'],
  [/(?:barbeque|bbq) nation/, 'Barbeque Nation'], [/behrouz/, 'Behrouz'], [/faasos/, 'Faasos'], [/wow!? ?momo(?!s)|(?<=\b(?:from|at) )wow!? ?momos/, 'Wow! Momo'], [/chaayos/, 'Chaayos'], [/ccd|cafe coffee day/, 'Cafe Coffee Day'], [/theobroma/, 'Theobroma'],
  [/swiggy/, 'Swiggy'], [/zomato/, 'Zomato'], [/uber ?eats/, 'Uber Eats'], [/eatsure|(?<=\b(?:from|on|via|through|using) )eat sure/, 'EatSure'], [/blinkit/, 'Blinkit'], [/zepto/, 'Zepto'],
];
const APPS = new Set(['Swiggy', 'Zomato', 'Uber Eats', 'EatSure', 'Blinkit', 'Zepto']);

/** "Burger from KFC" is about a burger. A message with a "no" in it is left alone, because it may be a limit. */
export function withoutBrand(text: string): { text: string; brand?: string; app?: boolean } {
  if (/\b(?:no|not|never|without|avoid|nothing|except|don['’]?t|can['’]?t|hate|allerg\w*|bina|nahi|nahin|nhi|mat)\b/i.test(text)) return { text };
  for (const [re, brand] of BRANDS) {
    const name = `(?:${re.source})`;
    const found = new RegExp(`(?:\\b(?:from|at|of|by|on|in|like|via|through|using) (?:the |a )?)?\\b${name}(?![a-z])(?:['’]s)?(?: (?:se|ka|ki|ke|par|pe|wal[aie]|jais[aie]|style|type|like)\\b)?`, 'i');
    if (found.test(text)) return { text: text.replace(found, ' ').replace(/\s+/g, ' ').replace(/ (?=[?.!,])/g, '').trim(), brand, app: APPS.has(brand) };
  }
  return { text };
}

/** Every dish on the menus, without its size. A test compares this list with data/dishes.json. */
export const MENU = ['Mysore Masala Dosa', 'Chettinad Chicken', 'Rava Upma', 'Idli Sambar', 'Medu Vada', 'Masala Dosa', 'Lemon Rice', 'Veg Manchurian', 'Kung Pao Chicken',
  'Chilli Paneer', 'Schezwan Fried Rice', 'Egg Fried Rice', 'Veg Hakka Noodles', 'Paneer Biryani', 'Egg Biryani', 'Veg Dum Biryani', 'Mutton Biryani', 'Hyderabadi Chicken Biryani',
  'Pav Bhaji', 'Vada Pav', 'Pani Puri', 'Dabeli', 'Bhel Puri', 'Chicken Kathi Roll', 'Sprouts Chaat', 'Paneer Tikka Salad', 'Millet Khichdi', 'Grilled Chicken Bowl', 'Quinoa Salad',
  'Rasmalai', 'Fruit Custard', 'Peanut Chikki', 'Gulab Jamun', 'Chocolate Brownie', 'Jeera Rice', 'Chole Bhature', 'Dal Makhani', 'Aloo Paratha', 'Rogan Josh', 'Butter Chicken',
  'Paneer Butter Masala', 'Kadai Paneer', 'Veg Thali', 'Fish Fry', 'Crab Masala', 'Prawn Curry'];
/** Asked for often, but not on any menu. Knowing them lets Genie say so, not offer "butter chicken" for "butter naan". */
const OFF_MENU = new Set('naan roti chapati samosa pizza burger pasta momo lassi coffee tea chai juice soup raita papad sandwich maggi kebab korma kulfi poha uttapam pulao kheer jalebi ladoo coke cola pepsi sprite water milkshake buttermilk chaas icecream fries omelette keema haleem nihari nuggets rajma sambhar'.split(' '));
/** Words that describe a dish. Alone they are not one: "less butter", "extra masala". */
const NOT_ALONE = new Set('butter masala lemon fried fry grilled bowl dum chilli pani'.split(' '));
/** Half a dish: "chicken curry" is one dish, although "dal rice" is two. */
const INGREDIENT = new Set('chicken paneer egg fish mutton prawn crab aloo'.split(' '));
/** A dish with one of these is never the veg one. */
const MEATS = new Set('chicken egg fish mutton prawn crab rogan'.split(' '));
/** Part of a dish name, but too general to search for. */
const LOOSE = new Set('veg nonveg peanut fruit'.split(' '));

export const singular = (w: string) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
export const nameWords = (name: string) => name.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/).filter(Boolean).map(singular);
export const baseName = (name: string) => name.replace(/ \([^)]*\)$/, '');
const MENU_WORDS = MENU.map(nameWords);
const VOCABULARY = new Set([...MENU_WORDS.flat().filter((w) => !LOOSE.has(w)), ...OFF_MENU]);

// ---------------------------------------------------------------- spelling

const SPELLING: Record<string, string> = { idly: 'idli', dhal: 'dal', daal: 'dal', panir: 'paneer', wada: 'vada', jamoon: 'jamun', chilly: 'chilli', chili: 'chilli', chana: 'chole', brinji: 'biryani', paner: 'paneer', biryni: 'biryani', birani: 'biryani', dosai: 'dosa', cofee: 'coffee', brwnie: 'brownie', noddle: 'noodle', noddles: 'noodle' };
/** Ordinary words that are one letter away from a dish. */
const REAL_WORDS = new Set('better batter bitter butler button choice chose chosen close rolls doses dosed pasts paste pastas masks prawns burgers frying salary friend friends fries friday curious currently chicks thanks thank grill bowls bowel lemons coffees batters betters bitters bugger burner burners buster butlers carry carries chant chants chart charts chats cheat cheats chill chills choke chore chores coffer curly curvy fired freed juicy juicer juiced karma makhana lasso mallet mullet miller milled pander papal pasty pawns roman romans samba spout'.split(' '));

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

/** "noodels" is noodles, and "biriyani" is biryani. Words of five letters stay as they are: "kadak" is not kadai, and Rohan is not a rogan josh. */
export function fixSpelling(w: string): string {
  if (Object.hasOwn(SPELLING, w)) return SPELLING[w];
  if (w.length < 5 || w.length > 14 || isDishWord(w) || REAL_WORDS.has(w)) return w;
  const s = singular(w);
  let best = w, least = 3;
  for (const v of VOCABULARY) {
    // Short names are too close to ordinary words, so only a doubled letter is forgiven: "dossa", but not "chair" for "chai".
    if (v.length < 5) { if (s.replace(/(.)\1/g, '$1') === v) return v; continue; }
    if (s.length < 6) continue;
    const allowed = v.length >= 8 ? 2 : 1;
    if (v[0] !== s[0] || Math.abs(v.length - s.length) > allowed) continue;
    const n = distance(s, v);
    if (n <= allowed && n < least) { best = v; least = n; }
  }
  return best;
}

// ------------------------------------------------------------- dish names

/** "from Sweet Corner 85" names a restaurant. Its words and number are not a cuisine or a quantity. */
/** Every restaurant in the data has a name like "Dosa Junction 7". People leave the number out. */
const PLACE = '(?:biryani|chaat|coastal|desi|dosa|dragon|green|grill|masala|royal|spice|sweet|tadka|tiffin|urban) (?:cafe|co|corner|darbar|express|house|hub|junction|kitchen|point)(?: \\d{1,3})?';
const FROM = new RegExp(`\\bfrom ((?:(?!under|below|within|for|in|max|any|a|an|the|your)[a-z']+ ){1,3}\\d{1,3})\\b|\\b(?:from|at) (?:the )?(${PLACE})\\b|\\b(${PLACE}) (?:se|wale? se)\\b`, 'i');
const ANY_PLACE = new RegExp(`\\b${PLACE}\\b`, 'gi');
/** The restaurant that this message wants to order from. */
export const placeIn = (text: string) => text.match(FROM)?.slice(1).find(Boolean);
/** The message without restaurant names: "Dosa Junction" is not a dosa, and "Sweet Corner" is not a dessert. */
export const withoutPlaces = (text: string) => text.replace(FROM, ' ').replace(ANY_PLACE, ' ');

/** "naan" or "masala dosa", but not "onion" and not a mere part of a dish, such as "butter" or "paneer". */
export const isDish = (name: string) => { const w = nameWords(name); return w.length > 0 && w.every(isDishWord) && !w.every((x) => NOT_ALONE.has(x) || INGREDIENT.has(x) || LOOSE.has(x)); };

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
  const dishes: { words: string[]; kind?: Kind }[] = [];
  const out = t
    .replace(/[a-z]+(?:[ -]+[a-z]+)*/g, (run) => {
      const parts: string[] = [];
      let dish: string[] = [];
      const end = () => {
        const kept = dish.filter((w) => !LOOSE.has(w));
        const kind = dish.find((w): w is Kind => w === 'veg' || w === 'nonveg');
        if (kept.length && !kept.every((w) => NOT_ALONE.has(w))) for (const words of split(kept)) { parts.push(`§${dishes.length}`); dishes.push({ words, kind }); }
        else parts.push(...dish);
        dish = [];
      };
      const words = run.split(/[ -]+/);
      words.forEach((w, i) => {
        const next = isDishWord(words[i + 1] ?? '');
        const loose = LOOSE.has(w) && (dish.length > 0 || next);
        if (next && (w === 'veg' || w === 'nonveg')) end(); // "veg" starts a new dish: "fried rice veg manchurian"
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

const NUMBERS: Record<string, number> = { zero: 0, one: 1, ek: 1, two: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, chhe: 6, saat: 7, aath: 8, das: 10, barah: 12, pandrah: 15, bees: 20, dozen: 12 };

export type Kind = 'veg' | 'nonveg';
/** `soft` is "I don't like idli": it is never offered. `fix` is a slip of the tongue: "dal, no wait, chole". */
export type Named = { words: string[]; name: string; kind?: Kind; n?: number; more?: boolean; act: 'want' | 'add' | 'drop' | 'keep'; soft?: boolean; fix?: boolean };
export type Reading = {
  /** The number that was wrong: "6 is too much, make it 4" is about the dish there are six of. */
  was?: number;
  /** The message in small letters, with § for dishes, digits for numbers, and without prices, times and allergies. */
  t: string;
  dishes: Named[];
  /** "swap it for a dosa" replaces the current dish. "dosa instead of idli" says itself which one goes. "Make it all dosa" replaces everything. */
  swap?: 'current' | 'named' | 'all';
  /** "Just the dosas": the rest of the cart may go. */
  only?: boolean;
  /** "Dosa or idli?" asks for a choice, not for both. */
  either?: boolean;
  /** Part of the message with a number that fits nothing. Genie says so, and does not guess. */
  unsure?: string;
  /** A number that is about the whole message and not about one dish: "make it 2", "4 each", "one more". */
  count?: { n: number; how: 'set' | 'more' | 'less'; each: boolean };
  people?: number;
  max_price?: number;
  /** The price is for one plate: "₹200 each". */
  each?: boolean;
  max_eta_minutes?: number;
  kind?: Kind;
};

const MONEY = '(?:₹|rs\\.?|inr)';
const AMOUNT = '(\\d[\\d,]{1,6})\\b';
const NOT_MONEY = '(?!\\s*(?:min|hour|hr|km|am\\b|pm\\b|baje|people|log\\b|plate|§))';
const PRICE = [
  new RegExp(`\\b(?:(?:for|at|around|about) )?${MONEY}?\\s*(\\d{3,5}|[5-9]\\d) ?(?:each|per (?:plate|person|head))\\b`),
  new RegExp(`(?:under|below|less than|within|max|upto|up to|not more than|budget(?: is| of| to)?(?: only| just| now)*|only have)\\s*${MONEY}?\\s*${AMOUNT}${NOT_MONEY}`),
  new RegExp(`${MONEY}?\\s*${AMOUNT}\\s*(?:rupees?|rs|bucks)?\\s*(?:se kam|ke andar|ke under|max\\b|ka budget|budget|or less)`),
  new RegExp(`\\bin ${MONEY}?\\s*(\\d{3,5})\\b${NOT_MONEY}|\\b(\\d{3,5}) (?:in )?total\\b`),
];
const OTHER_MONEY = new RegExp(`${MONEY}\\s*\\d[\\d,]*|\\d[\\d,]*\\s*(?:rupees?|rs\\b|bucks|/-)`, 'g');
const TIMES = /\b(?:for |at |by |around |till |until |before |after )?\d{1,2}(?:[:.]\d\d)? ?(?:am|pm|baje|tonight|today|tomorrow|sharp)\b|\b(?:for |at |by )?\d{1,2}:\d\d\b|\b\d{1,3}\s*-?\s*(?:min|mins|minutes?|hours?|hrs?|ghante|am|pm|baje|o'?clock|kms?|metres?|meters?)\b|\b(?:at|around|till|until) \d{1,2}(?::\d\d)?\b(?!\s*(?:plates?|§))/g;

// Every word here ends in a space. Without that, "111111" could be split in endless ways, and one message could hang the server.
const FEW = '(?:(?:the|my|her|his|their|uska|uski|a|an|any|that|this|those|some|all|more|extra|of|also|ko|bhi|plates?|portions?|pieces?|pcs|x|×|\\d{1,3}) )*';
/** "idli and vada": the words between them say that they belong together. A comma may also start a new wish: "no idli, dosa". */
const LINKED = `§\\d+(?: (?:and|aur|&|\\+|n|or|nor|ya) ${FEW}§\\d+)*`;
const CHAIN = `§\\d+(?:(?:,(?! \\d)| (?:and|aur|&|\\+|n|or|ya))? ${FEW}§\\d+)*`;
const DROP = '(?:remove|delete|drop|cancel|skip|leave(?: out)?|forget(?: about)?|take (?:out|off|away)|get rid of|minus|chh?odo?)';
const HINDI_DROP = '(?:hata|nikal|cancel|remove|rehne d|chh?od|skip)[a-z]*';
const NOT = "(?:don't|dont|do not|never|not to|no need to)";
const KEEP = [`${NOT} (?:${DROP}|change|touch|swap|replace) ${FEW}(${CHAIN})`, `\\bkeep ${FEW}(${CHAIN})`, `\\b(?:leave|let) ${FEW}(${LINKED}) (?:as|alone|like|there|be|stay)\\b`, `(${CHAIN}) (?:ko )?(?:mat|nahi|nahin) ${HINDI_DROP}`,
  `(?:\\b(?:eats|likes|loves)|\\b(?:i|we|they|kids|friends|parents|all) (?:eat|like|love)|(?:\\b(?:is|are|am)|'m|'re|'s) eating) ${FEW}(${LINKED})`]; // "my roommate eats egg" orders nothing, and "wanna eat pav bhaji" does
const LEAVE = [
  `${NOT} (?:want|need|add|get|give|order|include|send|put|have)(?: me)? ${FEW}(${CHAIN})`, `\\b${DROP} ${FEW}(${CHAIN})`,
  `\\b(?:no|not) ${FEW}(${LINKED})(?! only)`, `\\b(?:without|bina|neither) ${FEW}(${LINKED})`, `\\btake ${FEW}(${LINKED}) (?:out|off|away)\\b`, `(${CHAIN}) (?:ko |wala |wali )?(?:${HINDI_DROP}|nahi|nahin|nhi|mat)\\b`,
];
const DISLIKE = [
  `\\b(?:don't|dont|do not|didn't|didnt|did not|doesn't|never|not) (?:really |even |actually )?(?:like|love|enjoy|eat|ask(?:ed)? for|order|mean|say|feel like|in the mood for|a fan of) ${FEW}(${LINKED})`,
  `\\b(?:hate|dislike|sick of|tired of|bored of|bored with|fed up of|fed up with|enough of|no more) ${FEW}(${LINKED})`,
  `\\b(?:anything|something|everything|all|any(?: [a-z]+)?|kuch bhi) (?:but|except|other than|besides|apart from|not) ${FEW}(${LINKED})`, `\\b(?:except|other than|besides|apart from) ${FEW}(${LINKED})`,
  `(§\\d+) (?:was|were)\\b`, `\\b(?:had|ate|khaya|khayi) ${FEW}(${LINKED})`, `(§\\d+) (?:[a-z]+ ){0,2}(?:yesterday|yday|last (?:time|night|week))\\b`, `(${LINKED}) (?:pasand )?(?:nahi|nahin|nhi) pasand`,
];
const VERB = '(?:swap|replace|change|switch|exchange)';
const INTO = '(?:to|with|for|by|into|and get|and add)';

/** Words that may stand around a number when the message is only about how many. Any other word, and it is not. */
const COUNT_WORDS = new Set(("make it that them this these those to for of us we are we're now only just no nah nope wait actually is fine ok okay yes yeah haan please pls people persons person ppl log hum plate plates portion portions "
  + 'de do dedo kar kardo karo qty quantity increase reduce decrease change set by total each both all dono sab more aur extra add less x * instead i want need give me get then hmm sorry sry srry oops ops meant mean i meant my mistake galti bad qty than the a in there '
  + "there's hai hain chahiye bas sirf hi but so oh arre yaar bhai wala wali wale wo woh ye yeh order enough will be good and ji lo le lelo lena dijiye laga lagao bhejo bhej").split(' '));

const SORTS = '(?:chicken|egg|veg|nonveg|mutton|paneer|fish|prawn)';
const HEADS = '(?:biryani|fried rice|rice|rolls?|thali|curry|noodles?|salad)';

/** Evens out the many ways to write a time, a number or "put it in", so that the rules below see few forms. */
function plain(text: string) {
  // "1. masala dosa 2. idli" is a list, not two idlis. "Dosa (2)" and "dosa: 2" are two dosas.
  const plainNumbers = (/^\s*1[.)]\s.*\s2[.)]\s/s.test(text) ? text.replace(/(^|\s)\d{1,2}[.)]\s+(?=[a-z\d])/g, '$1, ') : text)
    .replace(/\(\s*x?\s*(\d{1,2})\s*x?\s*\)/g, ' $1 ').replace(/(?<=[a-z)]) ?[:=] ?(?=\d{1,2}\b)/g, ' ').replace(/(?<=[a-z]) ?[-–] ?(?=\d{1,2}\b(?! ?[a-z]))/g, ' ');
  let t = plainNumbers.replace(/\bnon[ -]?veg\b/g, 'nonveg').replace(/\bso?me?th[in]{1,2}g?\b/g, 'something').replace(/([a-z]{3,})(\d)/g, '$1 $2').replace(/(\d)([a-z]{4,})/g, '$1 $2').replace(/[a-z]+/g, fixSpelling)
    .replace(/\bpao bhaji\b/g, 'pav bhaji').replace(/\bchicken 65\b/g, 'chicken').replace(/\d+ ?%(?: (?:off|discount))?/g, ' ').replace(/\binstead of \d+\b/g, ' ')
    .replace(/\b(?:half a|half|aadha|aadhe) dozen\b/g, '6').replace(/\ba dozen\b/g, '12').replace(/\b(?:a )?couple of\b/g, '2')
    .replace(/\b(the|that|this) ([a-z]+) one\b/g, '$1 $2').replace(/\b(?:one|1|ek) (?:guy|person|friend|girl|boy|colleague|kid|banda)\b/g, ' ')
    .replace(/\b(?:one|1|ek) of (?:us|them|my [a-z]+)\b/g, ' ').replace(/\b(?:one|ek|1) (?:more |last |aur )?(?:thing|sec|second|minute|min|moment|question|baat|cheez)\b/g, ' ')
    .replace(/\banother one\b/g, '1 more').replace(/\banother(?= [a-z])(?! (?:dish|option|restaurant|place|thing|time|day))/g, '1 more')
    .replace(/(?<=\b(?:that|this|which|first|second|third|last|other|cheaper|cheapest|spicy|spicier|milder|better|good|same|the|nice|any|no|veg|egg|chicken|large) )one\b(?! (?:more|extra|aur|plate))/g, 'it')
    .replace(new RegExp(`\\b(?:${Object.keys(NUMBERS).join('|')})\\b`, 'g'), (w) => String(NUMBERS[w]))
    .replace(/\b(\d+) (?:nahi|nahin|nhi|no|nope)[ ,.]+(?:(?:sirf|only|just|bas) )?(\d+)\b/g, '$2') // "6 nahi 4"
    .replace(/\b\d+ (?:is |are |to |toh )?(?:bahut |way |thoda )?(?:zyada|jyada|kam|too (?:much|many|less|few)|galat|wrong)\b[a-z ]*[ ,.]+(\d+)\b/g, '$1') // "6 zyada ho gaya, 4 kar do"
    .replace(/\b(\d+) (?:of )?the (?:mild|cheap|spici|fast|bett|small|bigg)er(?: it)?\b/g, '$1 of it')
    .replace(/\bnot another (\d+)\b[ .,]*(?:(?:but|only|just) )*(\d+)(?: more)?\b/g, '$2') // "not another 6, just 2 more"
    .replace(/\bnot (\d+)\b[ .,]*(?:(?:but|it's|its|only|make it|just) )*(\d+)\b/g, '$2'); // "no no not 4, 3"
  // "3 chicken 1 veg biryani" is two biryanis, and so is "2 chicken biryani and 1 veg one".
  t = t.replace(new RegExp(`\\b(\\d+) (${SORTS})((?:,| and| n| aur| &)? )(\\d+) (${SORTS}) (${HEADS})\\b`, 'g'), '$1 $2 $6$3$4 $5 $6');
  const head = t.match(new RegExp(`\\b${HEADS}\\b`))?.[0];
  if (head) t = t.replace(new RegExp(`\\b(\\d+) (${SORTS}) it\\b`, 'g'), `$1 $2 ${head}`);
  return t;
}
/** "Daal do" means "put it in", and "puri list" means the whole list. Neither is food. */
const NOT_FOOD: [RegExp, string][] = [[/\bda+l ?(?:dena|dijiye|dijiyega|dijiega|diya|dun?ga)\b|\bda{2,}l ?(?:do|na|de)\b|(?<=\b(?:mein|me|bhi|ko|isko|ise|usko|aur|cart) )da+l ?do\b/g, 'add'], [/\bpu+ri (?=order|list|cart|cheez)/g, 'whole ']];

/** Reads the first `limit` letters. Allergies are read elsewhere, from the whole message. */
/** "Something to snack on with chai" asks for a snack. The chai is already there. */
const VAGUE = /\b(?:something|anything|snacks?|kuch|munch\w*|nashta|breakfast)\b/;
const COMPANY = /\b(?:(?:to|that) (?:go(?:es)?|have|eat) )?(?:along )?with (?:(?:my|a|an|some|the|evening|morning|hot|cup of) )*(?:chai|tea|coffee|cofee|lassi|juice|coke|cola|pepsi|sprite|milk|beer|drinks?)\b|\b(?:chai|coffee|tea) ke (?:saath|sath)\b/g;

export function read(text: string, limit = 1500, earlier?: string): Reading {
  let t = withoutLimits(withoutPlaces(text.slice(0, limit).replace(/[’‘]/g, "'")).replace(/\bw\/o\b/gi, 'without').toLowerCase(), earlier).replace(/\bbowls? of\b/g, ' ');
  for (const [re, to] of NOT_FOOD) t = t.replace(re, to);
  if (VAGUE.test(t)) { const rest = t.replace(COMPANY, ' '); if (rest !== t && !read(rest, limit, earlier).dishes.length) t = rest; }
  t = plain(t);

  const eta = Number(t.match(/(\d{1,3})\s*-?\s*(?:min|mins|minutes?)\b/)?.[1]) || undefined;
  t = t.replace(TIMES, ' ');
  let max_price: number | undefined;
  const onePlate = /\b(?:each|per (?:person|head|plate))\b/.test(t) || undefined;
  for (const re of PRICE) {
    const m = t.match(re);
    if (m) { max_price ??= Number((m[1] ?? m[2]).replace(/,/g, '')) || undefined; t = t.replace(m[0], ' '); }
  }
  t = t.replace(OTHER_MONEY, ' ');
  // Nobody orders 300 dosas, so "dosa for 300" and a plain "300" are prices.
  t = t.replace(/(?:\bfor |^\W*)(\d{2,5})\b(?! *(?:people|persons?|ppl|log|guests|of|plates?|[a-z]*§|[a-z]))/, (all, n) => (Number(n) >= 50 ? (max_price ??= Number(n), ' ') : all));
  const kind = /\bnonveg/.test(t) ? 'nonveg' as const : /\bveg(?:etarian)?\b(?! (?:wala |wali )?(?:nahi|nahin|nhi|mat)\b)/.test(t) ? 'veg' as const : undefined;

  const marked = markDishes(t.replace(/\b(x|×)(\d)/g, '$1 $2').replace(/(\d)(x|×)\b/g, '$1 $2'));
  // Hindi "do" is two, but only right before a dish or a counting word. "Can you do more chutney" is English.
  t = marked.t.replace(/(?<!\b(?:you|u|we|i|they|to|can|could|please|kar|de|bhej|hata) )\bdo (?=(?:plates? |aur )?§|(?:aur|plates?|kar|de|kardo|dedo|do|hi|log|logon)\b)/g, '2 ').replace(/\s*([&+])\s*/g, ' $1 ').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim();
  // "No, gulab jamun instead" and "no, 2 idli" name the dish that is wanted.
  t = t.replace(new RegExp(`\\b(?:no|nah|nahi)\\b,? (?=${FEW}§\\d+(?: [a-z]+)? instead\\b|\\d+ (?:plates? )?§)`, 'g'), '');

  const used = new Set<number>(); // where the numbers stand that have a meaning
  const number = (re: RegExp) => { const m = new RegExp(re.source, 'd').exec(t); if (m?.[1]) used.add(m.indices![1]![0]); return Number(m?.[1]) || undefined; };
  const people = number(/\bfor (?:the |all )?(\d{1,2})\b(?! *§)/) ?? number(/(?:\bwe are|\bwe're|\bhum|\bthere are) (?:now |only )?(\d{1,2})\b/) ?? number(/\b(\d{1,2}) (?:people|persons?|ppl|log|logon|of us|guests)\b/);

  // "dosa 2, idli 3" puts every number after its dish. Otherwise a number belongs to the dish that follows it.
  const order = t.match(/§?\d+/g) ?? [];
  const numbersLast = order.length > 2 && order.length % 2 === 0 && order.every((x, i) => x.startsWith('§') === (i % 2 === 0));
  const all: Named[] = marked.dishes.map(({ words, kind: sort }, i) => {
    const before = numbersLast ? null : new RegExp(`(?<![\\d§])(\\d{1,3}) ?(?:x|×)? ?((?:(?:plates?|portions?|pieces?|pcs|servings?|cups?|glass|extra|aur|of|the|more|veg|large|regular|special|combo|spicy|hot|nice|good|small|big) )*)§${i}(?!\\d)`, 'd').exec(t);
    const after = before ? null : new RegExp(`§${i} (?:(?:to|for|x|×|only|just|sirf|bas|hi|instead|de|do|dedo|dena|chahiye|dijiye|ko|ki|ka|ke|quantity|qty|plates?|-|bhi|wala|wali|wale|wapas|back|add|kar|karo|kardo) )*(\\d{1,3})\\b ?(more|aur|extra)?${numbersLast ? '' : '(?! ?(?:(?:plates?|of|the|x) )*§)'}`, 'd').exec(t);
    const at = (before ?? after)?.indices?.[1]?.[0];
    if (at !== undefined) used.add(at);
    let n = before || after ? Number((before ?? after)![1]) : undefined;
    const d: Named = { words, name: words.join(' '), n, act: 'want' };
    const kindHere = sort ?? (marked.dishes.length === 1 && !words.some((w) => MEATS.has(w)) ? kind : undefined); // "a chicken roll for my friend, I'm veg"
    if (kindHere) d.kind = kindHere;
    if (/\b(?:more|aur|extra)\b/.test(before?.[2] ?? after?.[2] ?? '')) d.more = true;
    // The word for more or less can also follow the dish: "ek dosa aur", "1 dosa less", "reduce the dosa by 1".
    const by = new RegExp(`§${i} (?:ko )?by (\\d{1,2})\\b`, 'd').exec(t);
    if (by) { n = d.n = Number(by[1]); used.add(by.indices![1]![0]); }
    if (new RegExp(`§${i} (?:bhi |ko )?(?:kam|less|fewer)\\b|\\b(?:reduce|decrease) (?:the |my )?§${i}(?!\\d)(?! to\\b)`).test(t)) { d.act = 'drop'; d.n = n ?? 1; }
    else if (new RegExp(`§${i} (?:aur|more|extra)\\b(?! (?:\\d|§|[a-z]+ §))`).test(t) || (by && /\bincrease\b/.test(t))) d.more = true;
    return d;
  });
  const lessen = new Set(all.filter((d) => d.act === 'drop'));
  // "2 plates idli vada" is two of each.
  all.forEach((d, i) => { if (d.n === undefined && i && t.includes(`§${i - 1} §${i}`)) d.n = all[i - 1].n; });
  const each = number(/(?<!§\d?)\b(\d{1,3}) (?:of )?each\b/) ?? number(/\beach (\d{1,3})\b/) ?? (all.length === 1 && all[0].n === undefined ? number(/\b(\d{1,3}) (?:in )?total\b/) : undefined);
  for (const d of all) {
    if (each) d.n = each;
    if (people && /\beach\b/.test(t)) d.n = (d.n ?? 1) * people;
  }
  const marks = (s?: string) => [...(s ?? '').matchAll(/§(\d+)/g)].map((m) => all[Number(m[1])]).filter(Boolean);
  const setAct = (sources: string[], act: Named['act'], soft = false) => {
    for (const s of sources) for (const m of t.matchAll(new RegExp(s, 'g'))) for (const d of marks(m[1])) if (!lessen.has(d)) { d.act = act; if (soft) d.soft = true; else delete d.soft; }
  };
  setAct([`\\b(?:add|also|plus|include) ${FEW}(${CHAIN})`, `(${CHAIN}) (?:also|too|bhi|as well|add)\\b`, `\\baur (?:ek |\\d+ )?(${CHAIN})$`], 'add');
  setAct(['(§\\d+) (?:bhi|ko) \\d+ (?:plates? )?kar'], 'want'); // "manchurian bhi 2 karo" sets it to two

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
  if (!swap) goes('(§\\d+)(?: wala| wali)?,? not (?:the )?(§\\d+)(?! only)', 2, 1); // "schezwan, not egg"
  const fixed = t.match(/(§\d+)[.,]* (?:oh |actually )?(?:no wait|wait no|no no|wait wait|sorry|no sorry)[ ,]*(?:make (?:it|that) |the )?(?:\d+ )?§/);
  if (!swap && fixed) { swap = 'named'; for (const d of marks(fixed[1])) { d.act = 'drop'; d.fix = true; } } // "dal makhani. No wait, chole"
  if (!swap) goes(`\\b${VERB} ${FEW}(${CHAIN}) ${INTO} (?:something|anything)`, 1);
  const negated = new RegExp(`${NOT} (?:make|${VERB})`).test(t);
  if (!swap && !negated && new RegExp(`\\b(?:${VERB}|make|turn) (?:(?:it|that|this|them|(?:the |my )?order) )?(?:all|everything|sab)(?: ${INTO})? ${FEW}§`).test(t)) swap = 'all';
  if (!swap && !negated && new RegExp(`\\b(?:${VERB}|make|turn) (?:it|that|this|them|hers|his|theirs|(?:the |my )?order)(?: ${INTO})? ${FEW}§|\\b${VERB} ${INTO} ${FEW}§|\\bback to ${FEW}§|§\\d+(?: [a-z]+){0,3} instead\\b(?! of)`).test(t)) swap = 'current';
  if (!swap && /§\d+ hi (?:de|do|dena|dedo|chahiye|lena|lunga|lungi|bhej|kar)\b/.test(t)) swap = 'all'; // "rasmalai hi de do" wants nothing but that
  if (swap !== 'named') setAct(LEAVE, 'drop');
  if (swap !== 'named') setAct(DISLIKE, 'drop', true);
  setAct(KEEP, 'keep');
  const goesOut = all.some((d) => d.act === 'drop');
  // "Remove the dosa, idli is fine" keeps the idli. "Remove everything except the dosa" keeps only the dosa.
  // "Remove her idli" is about one plate.
  all.forEach((d, i) => { if (d.act === 'drop' && d.n === undefined && new RegExp(`\\b(?:her|his|uska|uski) §${i}(?!\\d)`).test(t)) d.n = 1; });
  if (goesOut) setAct([`(${LINKED}) (?:is|are|to|toh) (?:fine|ok|okay|good|theek|perfect)\\b`], 'keep');
  if (/\b(?:remove|delete|drop|cancel|hata\w*)\b[^§]*\b(?:everything|all|sab|rest)\b[^§]*(?:except|but|other than|besides)/.test(t)) { swap = 'all'; for (const d of all) if (d.soft) { d.act = 'keep'; delete d.soft; } }
  // "No manchurian, chilli paneer instead": the dish that goes is named, so nothing else has to.
  if (swap === 'current' && goesOut) swap = 'named';

  // One line per dish: "1 dosa for me and 1 dosa for dad" is two.
  const dishes: Named[] = [];
  for (const d of all) {
    // "Dal makhani for her, so 2 chole 1 dal" names one dal.
    const same = dishes.find((x) => x.kind === d.kind && x.act === d.act && (x.name === d.name || ((x.n === undefined) !== (d.n === undefined) && (d.words.every((w) => x.words.includes(w)) || x.words.every((w) => d.words.includes(w))))));
    if (!same) dishes.push(d);
    else if (same.n !== undefined && d.n !== undefined && !each) same.n += d.n;
    else same.n ??= d.n;
  }

  const names = (s: string) => s.replace(/§(\d+)/g, (_, i) => all[Number(i)]?.name ?? '').trim();
  let count = dishes.length ? undefined : countOnly(t);
  // "Wait no. 6. Meera is fasting": one part of the message is only a number, and there is no other number.
  if (!count && !dishes.length && !/\?/.test(t) && (t.match(/\d+/g) ?? []).length === 1) count = t.split(/[.,;!]+/).map((x) => countOnly(x.trim())).find((c) => c?.how === 'set');
  let unsure: string | undefined;
  if (dishes.length) {
    // "Nah 2 is fine, but add vada pav x2": the first part is about the dish before this message.
    let from = 0;
    for (const part of t.split(/(?<=[,.;!?]| but| and) /)) {
      const loose = [...part.matchAll(/(?<![§\d])\d+/g)].filter((m) => !used.has(from + m.index));
      if (loose.length) {
        const c = part.includes('§') ? undefined : countOnly(part.replace(/[,.;!?]| but$| and$/g, ' ').trim());
        const [only] = dishes;
        if (c?.how === 'set' && dishes.length === 1 && only.act !== 'drop' && only.n === undefined && t.indexOf('§') < from) only.n = c.n; // "butter chicken then, one"
        else if (c) count = c; else unsure ??= names(part.replace(/[,.;!?]+$/, ''));
      }
      from += part.length + 1;
    }
  }
  const either = !swap && dishes.length > 1 && dishes.every((d) => d.act === 'want') && /§\d+ (?:or|ya|vs|versus) (?:the |a )?§/.test(t) && !/\b(?:add|order|get|give)\b/.test(t);
  const only = dishes.every((d) => d.act === 'want') && /\b(?:just|only|sirf|bas) (?:the |my )?§/.test(t);
  const meaty = kind === 'veg' && dishes.length === 1 && dishes[0].words.some((w) => MEATS.has(w));
  const was = Number(text.toLowerCase().match(/\b(\d{1,2}) (?:is |are |to |toh )?(?:bahut |way |thoda )?(?:zyada|jyada|kam|too (?:much|many|less|few)|galat|wrong)\b|\binstead of (\d{1,2})\b|\b(\d{1,2}) (?:nahi|nahin|nhi)[ ,.]+(?:\w+ )?\d/)?.slice(1).find(Boolean)) || undefined;
  return { t, was, dishes, swap, only: only || undefined, either: either || undefined, unsure, count, people, max_price, each: max_price ? onePlate : undefined, max_eta_minutes: eta, kind: meaty ? undefined : kind };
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
