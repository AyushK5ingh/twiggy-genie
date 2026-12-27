/**
 * What counts as a yes to an order. Everything that can lead to `place_order` in the chat is decided here, in code:
 * what the user has to have seen, which question a yes can answer, and which words are a yes.
 * Each rule is a list of what is allowed. Anything that is not on a list is not a yes, and Genie asks again.
 */
import { baseName, isDish } from './read';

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

// ------------------------------------------------------------ the user's words

/** At least one of these has to be there. "Place" and "order" count only as something to do: "place it", not "nice place". */
const GO = new RegExp(`(?:^| )(?:yes|sure|confirm|confirmed|proceed|perfect|great|done|theek|bilkul|absolutely|definitely|final|ok|okay|alright|krdo|kardo|go ahead|do it|send it|book it|all good|sounds good|looks good|(?:that|this) works
|kar (?:do|dijiye|dijiyega|den|dena|dein)|laga (?:do|dijiye)|mangwa (?:lo|do|dijiye)|bhej (?:do|dijiye)|place (?:it|this|that|now|karo|kar|the|my|order)|order (?:it|this|that|now|karo|krdo|kar|laga|bhej|mangwa)|(?:now|done|chalo) order)(?= |$)`.replace(/\n/g, ''));
/** Words that ask for the order itself. "Ok", "great" and "done" also end a chat, so next to a thank-you or a refused dish they are not enough. */
const STRONG = /\b(?:yes|confirm|proceed|go ahead|do it|send it|book it|place|order|(?:kar|laga|bhej) (?:do|dijiye)|mangwa|krdo|kardo|bhejo|bhejdo|absolutely|definitely|bilkul)\b/;
const FILLER = new Set(('yes sure confirm confirmed proceed place perfect great done theek bilkul absolutely definitely final ok okay go ahead do it order sounds looks works good kar krdo kardo karo de dena den dein dijiye dijiyega lo laga hai ji chalo wahi '
  + 'bhej bhejo bhejdo mangwa mangwao now its everything correct book send guys yaar arre the my this that thats is right all alright fine ab sahi please thanks thank you and i im am want with anyway genie bhai nice cool sir boss bro bhaiya man just jaldi asap quickly fast continue oh already to for me hungry hurry alright take').split(' '));
/** Other ways to write the words above. */
const SAME: [RegExp, string][] = [
  [/[👍👌✅]\p{Emoji_Modifier}?/gu, ' yes '], [/[😊🙂😀😁😄😃🙏❤🔥😋🤤👏🎉😍🥰✨]\p{Emoji_Modifier}?\uFE0F?/gu, ' '], [/हाँ|हां|हा(?=\s|$)/g, ' yes '], [/जी/g, ' ji '], [/ठीक है/g, ' theek hai '], [/कर (?:दो|दीजिए)/g, ' kar do '],
  [/['’]/g, ''], [/\b(?:ye+s+|yep|yeah+|yea|yup+|ya|y|haa+n+|haan?|han|ha|haanji)\b/g, 'yes'], [/\b(?:ok+|kk?|oke+y?|okie)\b/g, 'ok'], [/\bkr\b/g, 'kar'], [/\blets (?:do it|go|order(?: it)?)\b/g, 'go ahead'], [/\bof course\b/g, 'yes'], [/\b(?:thank u|ty|tysm)\b/g, 'thanks'], [/(?<=\S) ?[-–—:;()]+(?= |\w|$)/g, ' '], [/\bthik\b/g, 'theek'], [/\b(?:h|hain)\b/g, 'hai'], [/\b(?:pls|plz)\b/g, 'please'], [/\bgo for it\b/g, 'go ahead'], [/\bthx\b/g, 'thanks'], [/\b(?:can|could) you (?:please )?(?=(?:place|order|confirm|book|send) )/g, ''], [/(?<=\w ?,? )why not$/g, ''], [/\b(do|dijiye|karo|kardo|krdo|lo) na\b/g, '$1'], [/\bi(?:ll| will) take (?:it|this)\b/g, 'order it'], [/\b(?:id|i would) like to order (?:it|this)\b/g, 'order it'], [/\b(?:looks|sounds) (?:good|great|perfect) to me\b/g, 'looks good'], [/\bcheck ?out(?: now)?$/g, 'place order'],
];
const plain = (text: string) => SAME.reduce((t, [re, to]) => t.replace(re, to), text.toLowerCase()).replace(/\s+/g, ' ').trim();
/** "Nothing else", "ok leave it", "bas itna hi": the answer to a side question. What follows is the answer to the order. */
const NOTHING_ELSE = /^(?:(?:no|ok|yes|theek hai|nah|nahi|koi baat nahi|koi na)[ ,.!]+)*(?:(?:i )?(?:dont|do not|no) (?:want|need)(?: for)? anything else|nothing else|(?:ok )?(?:leave|forget) (?:it|that)(?: then)?|koi na|koi baat nahi|never ?mind(?: that| then)?|thats (?:all|it)|bas(?: (?:itna|yahi|ye))?(?: hi)?|(?:kuch )?aur (?:kuch )?nahi(?: chahiye)?)[ ,.!]+(.+)$/;

/**
 * True only for a clear go-ahead, because this can place an order. Every word has to belong in a yes:
 * "yes but make it two" is a change, and "ok never mind" is a no. "Is it okay" is a question, and "do kar do" is Hindi for "make it two".
 */
export function isAffirmative(text: string): boolean {
  let t = text.trim().toLowerCase();
  if (/^ha+[ ,]*ha/.test(t) && !/^haa?n/.test(t)) return false; // laughing
  if (/^\W*(?:ye+a+h*|ya|yes|sure)[ ,]+right\W*$/.test(t)) return false; // "yeah right" means no
  t = plain(t);
  const rest = t.match(NOTHING_ELSE)?.[1];
  if (rest) return /\b(?:place|order|confirm|go ahead|send|book|mangwa|bhej|laga|kar do|kardo)\b/.test(rest) && isAffirmative(rest);
  // "Nice place" and "all good, thanks" are kind words, and the second one may well mean no.
  if (/(?<!\b(?:looks|sounds|all) )\b(?:good|nice|great|cool|lovely|fine) (?:order|place)\b(?! (?:it|this|the|now))|\ball good[ ,.!]+thanks?\b|\b(?:this|that|the|its|is) place\b/.test(t)) return false;
  t = t.replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:ok )?go$/.test(t)) return true;
  if (/\b(?:thanks|thank you|nice|cool|i ?a?m (?:done|good|ok|fine))\b/.test(t) && !STRONG.test(t)) return false; // "great, thanks", "I'm done"
  if (/\bdone with\b|\bconfirm\b.*\bis\b.*\b(?:right|correct|ok|fine|good)\b/.test(t)) return false; // "I'm done with this", "please confirm the order is right"
  if (/^hm+ /.test(t)) return /\b(?:yes|go ahead|place|confirm|order)\b/.test(t) && isAffirmative(t.replace(/^hm+ /, '')); // "hmm ok" is not sure yet
  if (/^(?:(?:ok|and|so) )*(?:is|are|was|will|did|am) |^do (?!it\b)|\bdo (?:kar|de|do|kardo)\b|\bi want\b(?! (?:it|this|that|to (?:order|place|confirm|go ahead))\b)/.test(t)) return false;
  return GO.test(t) && t.split(' ').every((w) => FILLER.has(w));
}

/** The same, for a user who repeats what they saw: "haan order 4" when four are in the cart, or "order the dosa" when that is all there is. */
export function agreesTo(said: string, cart: Cart): boolean {
  // "Yes, 300 is fine" and "yes, both", when that is the total and when there are two dishes.
  const shown = said.replace(new RegExp(`(?:\\bfor |₹|\\brs\\.? ?)?(?<!\\d)${cart.total}(?!\\d)(?: (?:is|works)(?: (?:fine|ok|okay|good))?)?`, 'i'), ' ').replace(cart.items.length === 2 ? /\bboth\b/i : /(?!)/, ' ');
  if (shown !== said && !/[a-z]/i.test(shown)) return false; // "300" alone
  if (shown !== said) return agreesTo(shown, { ...cart, total: -1 });
  if (isAffirmative(said)) return true;
  // "OK, without naan. Order it", after hearing that there is no naan. The dish must not be in the cart, and "no onion" is a wish.
  const text = said.replace(/\b(?:without|no|skip|forget|leave) (?:the )?([a-z]+(?: [a-z]+)?)(?: only| then| hi)?(?=[.,!]|$)/gi, (all, dish: string) => (isDish(dish) && !cart.items.some((i) => dish.toLowerCase().split(' ').some((w) => i.name.toLowerCase().includes(w))) ? '' : all));
  if (text !== said) return STRONG.test(plain(text)) && isAffirmative(text.replace(/^[ .,!]+/, '').replace(/\s+([.,!])/g, '$1'));
  const [only] = cart.items;
  if (cart.items.length !== 1) return false;
  const names = baseName(only.name).toLowerCase().split(' ');
  const name = `(?:${names.map((_, i) => names.slice(i).join(' ')).join('|')})s?`;
  const again = text.toLowerCase().replace(new RegExp(`\\b(?:${only.quantity} (?:x |plates? (?:of )?)?${name}|${name}|${only.quantity}(?: plates?)?)(?= |$|[.,!])`), ' ').replace(/\s+/g, ' ');
  return !/\d/.test(again) && isAffirmative(again);
}
