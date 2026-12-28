/**
 * What counts as a yes to an order. Everything that can lead to `place_order` in the chat is decided here, in code:
 * what the user has to have seen, which question a yes can answer, and which words are a yes.
 * Each rule is a list of what is allowed. Anything that is not on a list is not a yes, and Genie asks again.
 */
import { baseName, isDish, nameWords } from './read';

type Cart = { items: { name: string; quantity: number }[]; total: number };

/** The question the app adds itself, so that a yes always has something clear to answer. */
export const INVITE = 'Reply **yes** to place this order, or tell me what to change.';

/** True when the reply names every dish in the cart and the total, so the user saw exactly this order. */
export const showsOrder = (reply: string, cart: { items: { name: string }[]; total: number }) => {
  const said = reply.replace(/,(?=\d)/g, '').toLowerCase();
  return new RegExp(`(?<!\\d)${cart.total}(?!\\d)`).test(said) && cart.items.every((i) => said.includes(baseName(i.name).toLowerCase()));
};

const lastQuestion = (reply: string) => (reply.split(/(?<=[.!?])\s+|\n+/).findLast((s) => /\?|\breply\W+yes\b/i.test(s)) ?? '').replace(/\*/g, '').trim();
const APP_LINE = /\breply yes to (?:confirm|place it|place this order|go ahead)\b/i;
const THE_ORDER = '(?:it|this|(?:this|the|your|my) order|the order now)';
const ORDER_QUESTION = new RegExp(`(?:^|[,:;—–-]\\s*|\\b(?:so|and|now|then|ok|okay|great) )(?:(?:shall|should|can|may) i (?:go ahead and |now )?|(?:do you|would you like me to|do you want me to|want me to|ready to|would you like to|do you still want to) (?:go ahead and )?)(?:(?:place|confirm|order|book) ${THE_ORDER}|place|order)(?: (?:now|for you))? ?\\?$|\\border (?:kar|place kar|laga) (?:doon|dun|du|dein|de)(?: kya)? ?\\?$`, 'i');
const OTHER_THINGS = /\b(?:instead|replace|swap|add|also|too|another|else|anything|something|remove|cancel|clear|empty|get|include|change|different|which|what|with (?:that|it)|make|double|extra|more|bhi|or (?:do|would) you)\b/i;

/** True when the last question can only mean "shall I place this order?". A yes to any other question places nothing. */
export const asksToOrder = (reply: string) => {
  const q = lastQuestion(reply);
  return APP_LINE.test(q) || (ORDER_QUESTION.test(q) && !OTHER_THINGS.test(q));
};
/** Loosely about the order: "Are you sure?", "Does this look right?". The app then adds the order and its own question. */
export const soundsLikeOrdering = (reply: string) => {
  const q = lastQuestion(reply);
  return asksToOrder(reply) || (!OTHER_THINGS.test(q) && /\b(?:place|confirm|are you sure|still want|go ahead|proceed|continue|check ?out|order (?:it|this|kar)|(?:looks?|sounds?|all) (?:right|good|ok|okay|correct)|is (?:this|that|it|everything) (?:right|ok|okay|correct|fine))\b/i.test(q));
};

/** Words of a reply that offers a dish, a swap or a cancellation. After it, "order that" and "go ahead" are about the offer. */
const OFFER_WORDS = /\?|\b(?:cancel|swap|switch|replace|add|instead|change|clear|empty|remove|also|another)\b|\bsay \W*(?!check out)\w/i;
function offers(reply: string, cart: Cart) {
  const said = reply.replace(/Say \*\*check out\*\* when you want it, or \*\*clear my cart\*\*\./, '');
  return OFFER_WORDS.test(said) || [...said.matchAll(/₹\s?([\d,]*\d)/g)].some(([, n]) => Number(n.replace(/,/g, '')) !== cart.total);
}
/**
 * The reply that a yes answers. That is the last one. Only when it neither asks nor offers anything, as in "there is no chai here",
 * a plain "ok, place it" may still mean the order shown before it.
 */
export function answeredReply(replies: string[], cart: Cart, said: string): string {
  const explicit = /\b(?:place|order|confirm|go ahead|go for it|book|send)\b/i.test(said);
  let i = replies.length - 1;
  while (explicit && i > 0 && !asksToOrder(replies[i]) && !offers(replies[i], cart)) i--;
  return replies[i] ?? '';
}

const NUMBER = '(?:₹|rs\\.?|inr)?\\s*(\\d[\\d,]{1,6})(?![\\d,]*\\s*(?:k?cal|calor|grams?|gm|g\\b|km|min|people|persons?|log\\b))';
const UP_TO = new RegExp(`\\b(?:under|below|less than|within|max(?:imum)?|up ?to|(?:not|no) more than|budget(?: is| of| to| hai)?(?: only| just| now)*)\\s*${NUMBER}|${NUMBER}\\s*(?:rupees?|rs|bucks)?\\s*(?:ke andar|ke under|se kam|tak\\b|max\\b|or less|(?:total |ka )?budget\\b)`, 'i');
/** A question, a complaint about the price, an old order, somebody else's money, or the price of one plate. */
const NO_BUDGET = /\?\s*$|^\W*(?:is|are|what|whats|which|any|do|does|did|kya|how|why|was|were)\b|\b(?:over|above|exceed\w*|zyada|jyada|too much|expensive|mehnga|why|was|were|last|yesterday|friend\w*|his|her|their|uska|uski|unka|each|per)\b/i;
/**
 * "Dosa for two under 700" lets this order go up to 700 without a second question, whatever the usual budget is.
 * It counts from the message until the order is shown. From then on it is saved with the cart, and ends with it.
 */
export function budgetSaid(history: { role: string; text: string }[]): number | undefined {
  const start = history.findLastIndex((m) => m.role === 'assistant' && asksToOrder(m.text)) + 1;
  for (const m of history.slice(start).reverse()) {
    const found = m.role === 'user' && !NO_BUDGET.test(m.text) && m.text.match(UP_TO);
    if (found) return Number((found[1] ?? found[2]).replace(/,/g, ''));
  }
}

// ------------------------------------------------------------ the user's words

const IT = '(?:it|this|that|§(?: order)?|(?:the|my|this|that|your) (?:whole |final )?(?:order|§))';
const NOW = '(?: (?:now|then|already|right now|right away|for (?:me|us)|as (?:it is|is|shown|above|mentioned(?: above)?)))*';
/** Clear orders to go ahead. A phrase counts as a whole, so "send it" is one and "send it to my uncle" is not. "§" stands for what is in the cart. */
const STRONG_PHRASES = ['yes', 'yes (?:thats|that is|its) (?:right|correct|it|fine|ok|good|perfect)', 'yes (?:right|correct|exactly)', 'yes same (?:address|place|order)', 'absolutely', 'definitely', 'bilkul', 'pakka', `i (?:do )?confirm(?:ed)?(?: ${IT})?`, 'am sure', 'i am sure', 'im sure',
  `(?:confirm|confirmed|place|order|book|send|deliver|get|bring|buy|ship|submit|complete|finali[sz]e|do) ${IT}${NOW}`, `(?:confirm|place) order${NOW}`, 'yes go', '(?:oh|hell) (?:ok )?yes', `yes (?:to )?(?:${IT}|all|everything)`, 'yes continue', '(?:yes )?for sure', 'yes pay', `(?:i|id|i would|we) (?:would )?like (?:${IT}|to (?:order|place|confirm)(?: ${IT})?)${NOW}`, 'confirm(?:ed)?', `(?:place|order|confirm|book|send)(?: (?:now|please|right now|right away|jaldi))+`, '(?:now|done|chalo|please|final|ok|yes) order', `(?:you may |please )?proceed(?: with ${IT})?`,
  `(?:please |just )*go ahead(?: (?:and|then))?(?: (?:with|please) ${IT}| (?:place|order|confirm|book|send)(?: ${IT})?)?${NOW}`, `i want (?:${IT}|to (?:go ahead|(?:order|place|confirm) ${IT}))${NOW}`, 'yes i want to (?:order|confirm)', `ill (?:have|take) ${IT}`, 'lock it in', 'make it happen', 'get it going', 'keep it going',
  `(?:(?:${IT}|order|place|confirm|final|book) )?(?:kar|laga|bhej|mangwa|manga) (?:do|de|dijiye|dijiyega|den|dena|dein|lo)(?: ${IT}| order)?`, `(?:${IT} |order |confirm |place )?(?:krdo|kardo|karo|karde|bhejo|bhejdo|mangwao|mangwalo|krdijiye)(?: ${IT}| order)?`, 'order (?:mangwa|laga|bhej|kar|maar do|de do)', '(?:same )?(?:ye|yeh|yahi|wahi) (?:chahiye|order)'];
/** These also end a chat, so next to a thank-you, a refused dish or "chalo" they are not enough. */
const WEAK_PHRASES = ['ok', 'okay', 'sure', 'alright', 'all right', 'perfect', 'done', 'final', 'theek(?: hai)?', 'all good', '(?:all |everything )?(?:looks|sounds) (?:good|great|perfect|right|correct|fine)', '(?:thats|this is|that is) (?:perfect|correct)', '(?:this|that) works', `(?:im|i am) (?:ok|good|fine) with ${IT}`, 'chalega', 'fine by me', 'everything correct', 'all correct', 'ji'];
/** Words that change nothing about the answer. */
const POLITE = ['please', 'now', 'right now', 'right away', 'ji', 'bhai', 'bhaiya', 'bhaiyya', 'yaar', 'yar', 'bro', 'man', 'dude', 'sir', 'maam', 'mam', 'madam', 'boss', 'guys', 'genie', 'beta', 'uncle', 'aunty', 'didi', 'dost', 'dear', 'jee', 'arre', 'jaldi(?: se)?', 'asap', 'quickly', 'quick', 'fast', 'hurry(?: up)?', 'ab', 'hai', 'just', 'ekdum', '§', 'wahi', 'yahi', 'and', 'then', 'fine', 'good', 'correct'];
/** Kind or loose words. They need a clear order to go ahead next to them: "great, thanks" and "chalo" also say goodbye. */
const KIND = ['thanks', 'thank you', 'nice', 'cool', 'chalo', 'anyway', 'great', 'awesome', 'amazing', 'excellent', 'very good', 'super', 'lovely', 'wonderful', 'acha', 'accha', 'achha', 'go on(?: then)?', 'nope', 'right', 'sahi hai'];
const any = (list: string[]) => [...list].sort((a, b) => b.length - a.length).join('|');
const phrase = (list: string[]) => new RegExp(`(?:^| )(?:${any(list)})(?= |$)`);
const STRONG = phrase(STRONG_PHRASES), GO = phrase([...STRONG_PHRASES, ...WEAK_PHRASES]);
const ONLY_YES = new RegExp(`^(?:(?:${any([...STRONG_PHRASES, ...WEAK_PHRASES, ...POLITE, ...KIND])})(?: |$))+$`);
const LOOSE = phrase(KIND);
/** Other ways to write the words above. "Check out" alone is no yes: the app promises to show the order once more after it. */
const SAME: [RegExp, string][] = [
  [/[👍👌✅]\p{Emoji_Modifier}?/gu, ' yes '], [/[😭😊🙂😀😁😄😃🙏❤🔥😋🤤👏🎉😍🥰✨🙌]\p{Emoji_Modifier}?\uFE0F?/gu, ' '], [/हाँ|हां|हा(?=\s|$)/g, ' yes '], [/जी/g, ' ji '], [/हो जाए?/g, ' theek '], [/ठीक है/g, ' theek hai '], [/कर (?:दो|दीजिए)/g, ' kar do '], [/ऑर्डर|आर्डर/g, ' order '], [/भेज (?:दो|दीजिए)/g, ' bhej do '], [/लगा (?:दो|दीजिए)/g, ' laga do '],
  [/['’]/g, ''], [/([a-z])\1{2,}/g, '$1'], [/\b(?:offcourse|ofcourse|ofc|of ?course)\b/g, 'yes'], [/\b(?:plese|plase|pleas|pleese)\b/g, 'please'], [/\b(?:plce|plac|palce)\b/g, 'place'], [/\bys\b/g, 'yes'], [/\bthe order in\b/g, 'the order'], [/\bho jaye?\b/g, 'theek'], [/\bdaal do order\b|\border daal do\b/g, 'laga do order'], [/\bsend the order(?: in)?\b/g, 'place the order'], [/\bky[ou]n? nahi\b(?=[ ,]+(?:zaroor|zarur|bilkul|kar|order))/g, 'yes'], [/\b(?:zaroor|zarur)\b/g, 'yes'], [/\bsure thing\b/g, 'yes'], [/\bgo on\b(?=\W*$)/g, 'go ahead'], [/\bbaba\b/g, ' '], [/सही है/g, ' sahi hai '], [/\b(?:ye+s+|yep|yeah+|yea|yup+|ya|y|haa+n+|haan?|han|ha|haanji)\b/g, 'yes'], [/\b(?:ok+|kk?|oke+y?|okie)\b/g, 'ok'], [/\bkr\b/g, 'kar'], [/\blets (?:do it|go|order(?: it)?)\b/g, 'go ahead'], [/\bof course\b/g, 'yes'], [/\b(?:thank u|ty|tysm)\b/g, 'thanks'], [/(?<=\S) ?[-–—:;()]+(?= |\w|$)/g, ' '], [/\bthik\b/g, 'theek'], [/\b(?:h|hain)\b/g, 'hai'], [/\b(?:pl+[sz]+|kindly)\b/g, 'please'], [/\b(?:ordr|oder|ordar|odr)\b/g, 'order'], [/\b(?:go for it|fire away)\b/g, 'go ahead'], [/\bsend it through\b/g, 'send it'], [/\bhit (?:that|the) button\b/g, 'place it'], [/\b(place|order|confirm|send) the same\b(?! again)/g, '$1 it'], [/^\W*please do\W*$/g, 'yes'], [/\bthx\b/g, 'thanks'], [/\b(?:can|could) you (?:please )?(?=(?:place|order|confirm|book|send) )/g, ''], [/(?<=\w ?,? )why not$/g, ''], [/\b(do|dijiye|karo|kardo|krdo|lo) na\b/g, '$1'], [/\bi(?:ll| will) take (?:it|this)\b/g, 'order it'], [/\b(?:id|i would) like to order (?:it|this)\b/g, 'order it'], [/\b(?:looks|sounds) (?:good|great|perfect) to me\b/g, 'looks good'], [/(?<=^yes\b.*)\bcheck ?out(?: now)?$/g, 'place order'],
];
/** Small talk that people put around a yes. It is left out before the rest is read, so on its own it is no yes. */
const SMALL_TALK = new RegExp(`\\b(?:${[
  '(?:(?:i ?a?m|we ?a?re|were) )?(?:so |very |really |just )*(?:starving|hungry|famished)(?: (?:here|now|yaar))?', '(?:(?:bahut|bohot|bht|badi|zor (?:ki|se)) )*(?:bhook|bhuk|bhukh) (?:lagi|lag rahi) (?:hai|h)', 'god bless(?: you)?', 'omg',
  '(?:(?:thats|its|this is) )?exactly (?:what|how) (?:i|we) (?:wanted|want|needed|need|asked for)', '(?:no|without)(?: more| other| any)? changes?(?: needed| required)?', 'no need to change(?: it| anything)?', '\\w+ ne (?:bhi )?yes (?:bol|keh|kar) (?:diya|di)', 'nothing else (?:is )?(?:needed|required)', 'everything (?:is|looks) (?:correct|right|good|fine|perfect)(?: to me)?', '(?:so|very) much', 'dont wait(?: for me)?', 'kitni ba+r puch\\w+', '(?:its )?been a long (?:day|week)(?: at (?:work|office))?', '(?:thats|this is) (?:right|(?:just |exactly )?what (?:i|we) (?:need|want))', 'you (?:may|can)(?: now)?(?= (?:place|order|confirm|go|send|book))',
].join('|')})\\b`, 'g');
const plain = (text: string) => SAME.reduce((t, [re, to]) => t.replace(re, to), text.toLowerCase()).replace(SMALL_TALK, ' ').replace(/\s+/g, ' ').replace(/^[ ,.!]+/, '').trim();
/** "Nothing else", "ok leave it", "bas itna hi": the answer to a side question. What follows is the answer to the order. */
const NOTHING_ELSE = /^(?:(?:no|ok|yes|theek hai|nah|nahi|koi baat nahi|koi na)[ ,.!]+)*(?:(?:i )?(?:dont|do not|no) (?:want|need)(?: for)? anything else|nothing else|(?:ok )?(?:leave|forget) (?:it|that)(?: then)?|koi na|koi baat nahi|never ?mind(?: that| then)?|(?:thats|that is) (?:all|it|everything)|bas(?: (?:itna|yahi|ye))?(?: hi)?|(?:kuch )?aur (?:kuch )?nahi(?: chahiye)?)[ ,.!]+(.+)$/;

/** Sound like a yes, but ask to check, doubt it, or end the chat. */
const NO_YES = [
  /^\W*(?:oh )?(?:ye+a+h*|ya|yes|sure|haa?n)[ ,]+(?:sure )?right\b(?! (?:now|away))/, // "yeah right" means no
  /^ha+[ ,]*ha(?!a?n)/, // laughing
  /\bbas (?:kar|kijiye)\w*/, // "bas karo" means "stop it"
  /^\W*(?:no,? )?(?:its|it is|it's) (?:ok|okay|fine|alright)\W*$/,
  /\bconfirm(?:ed)?\b[^,.!]*\b(?:right|correct|ok|okay|fine|good|with|first|if|whether|address|total|price)\b(?! (?:now|away))/, // "please confirm the order is right"
  /^\W*(?:oh|wow|just|sure)[ ,]+(?:great|perfect|sure|nice)\W*$/,
];

/**
 * True only for a clear go-ahead, because this can place an order. The whole reply has to be made of phrases that belong in a yes:
 * "yes but make it two" is a change, "ok never mind" is a no, and "send it to my uncle" is another order.
 */
export function isAffirmative(text: string): boolean {
  const raw = text.trim().toLowerCase().replace(/[’]/g, "'");
  if (NO_YES.some((re) => re.test(raw)) || /\?\s*$/.test(raw)) return false;
  let t = plain(raw);
  const rest = t.match(NOTHING_ELSE)?.[1];
  if (rest) return STRONG.test(rest.replace(/[.!, ]+/g, ' ').trim()) && isAffirmative(rest);
  // "Nice place" and "all good, thanks" are kind words, and the second one may well mean no.
  if (/(?<!\b(?:looks|sounds|all) )\b(?:good|nice|great|cool|lovely|fine) (?:order|place)\b(?! (?:it|this|the|now))|\b(?:this|that|the|its|is) place\b/.test(t)) return false;
  t = t.replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:ok )?go$/.test(t)) return true;
  if (/^hm+ /.test(t)) return STRONG.test(t) && isAffirmative(t.replace(/^hm+ /, '')); // "hmm ok" is not sure yet
  if (LOOSE.test(t) && !STRONG.test(t)) return false;
  if (/^do (?!it\b|this\b)|\bdo (?:kar|de|do|kardo)\b/.test(t)) return false; // Hindi for "make it two"
  return GO.test(t) && ONLY_YES.test(t);
}

/** The same, for a user who repeats what they saw: "haan order 4" when four are in the cart, or "order the dosa" when that is all there is. */
export function agreesTo(said: string, cart: Cart): boolean {
  // "Yes, 300 is fine" and "yes, both", when that is the total and when there are two dishes.
  const shown = said.replace(new RegExp(`(?:\\bfor |₹|\\brs\\.? ?)?(?<!\\d)${cart.total}(?!\\d)(?: (?:is|works)(?: (?:fine|ok|okay|good))?(?: (?:with|for|by) (?:me|us))?)?`, 'i'), ' ').replace(cart.items.length === 2 ? /\bboth\b/i : /(?!)/, ' ');
  if (shown !== said && !/[a-z]/i.test(shown)) return false; // "300" alone
  if (shown !== said) return agreesTo(shown, { ...cart, total: -1 });
  // "Confirmed, 1 jeera rice and 2 dal tadka": they read the whole order back, with every number right.
  let read = said.toLowerCase().replace(/\b(?:one|two|three|four|five|six)\b/g, (w) => String(['one', 'two', 'three', 'four', 'five', 'six'].indexOf(w) + 1));
  const all = cart.items.length > 1 && cart.items.every((i) => {
    const next = read.replace(new RegExp(`(?<![\\w-])${i.quantity} ?(?:x |plates? (?:of )?)?${baseName(i.name).toLowerCase()}s?\\b(?:\\s*(?:,|and|aur|&|\\+))?`), ' § ');
    return next !== read && (read = next, true);
  });
  if (all) return !/\d/.test(read) && isAffirmative(read);
  if (isAffirmative(said)) return true;
  // "OK, without naan. Order it", after hearing that there is no naan. The dish must not be in the cart, and "no onion" is a wish.
  const text = said.replace(/\b(?:without|no|skip|forget|leave) (?:the )?([a-z]+(?: [a-z]+)?)(?: only| then| hi)?(?=[.,!]|$)/gi, (all, dish: string) => (isDish(dish) && !cart.items.some((i) => nameWords(dish).some((w) => nameWords(i.name).includes(w))) ? '' : all));
  if (text !== said) return STRONG.test(plain(text).replace(/[.!, ]+/g, ' ').trim()) && isAffirmative(text.replace(/^[ .,!]+/, '').replace(/\s+([.,!])/g, '$1'));
  const [only] = cart.items;
  if (cart.items.length !== 1) return false;
  const names = baseName(only.name).toLowerCase().split(' ');
  const name = `(?:${names.map((_, i) => names.slice(i).join(' ')).join('|')})s?`;
  const again = text.toLowerCase().replace(new RegExp(`\\b(?:the )?(?:${only.quantity} (?:x |plates? (?:of )?)?${name}|${name}|${only.quantity}(?: plates?)?)(?= |$|[.,!])`), ' § ').replace(/\s+/g, ' ');
  return !/\d/.test(again) && isAffirmative(again);
}
