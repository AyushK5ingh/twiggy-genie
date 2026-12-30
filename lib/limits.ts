/**
 * Reads allergies and diets out of the user's own words, so the tools enforce them even when the profile does not list them.
 *
 * Adding a limit is loose and taking one away is strict. Many ways of saying "I can't have dairy" set the limit.
 * Only a plain statement by the right person lifts it: a question, a "maybe", or somebody else being fine with it never does.
 */
import { read } from './read';
import { type Constraints, type Diet, DIETS, normalizeAllergen, normalizeAllergens, SYNONYMS } from './domain';

// ------------------------------------------------------------- whose limit

const PEOPLE = '(?:wife|husband|partner|girlfriend|boyfriend|gf|bf|mom|mum|mummy|mumma|mother|amma|dad|papa|father|parents|in-?laws?|grand(?:ma|pa|mother|father|parents)|nani|nana|dadi|dada|uncle|aunt(?:y|ie)?|son|daughter|kids?|child|children|baby|toddler|beta|bete|beti|bacch?[aeo]n?|brother|sister|didi|cousin|nephew|niece|friends?|dost|family|guests?|roommates?|room ?mate|flatmates?|housemates?|neighbou?rs?|colleagues?|coworkers?|teammates?|boss|client)';
const THEM = `(?:he|she|him|her|his|they|them|their|others|rest|someone|somebody|usko|usse|unko|unhe|uske|unke|isko|${PEOPLE}|(?!mujh|hum|mere|sab|kis|jis)\\w+ ko)`;
const ME = "(?:i|i'?m|i'?ve|im|me|myself|we|we'?re|us|mujhe|mujhko|mujhse|mereko|hum|humko|hume|humein|main|mai)";
const WITH_ME = `(?:(?:me|i|we) and (?:my |our )?${PEOPLE}|${PEOPLE} and (?:me|i))`;
const PERSON = new RegExp(`\\b(?:(${WITH_ME})|(${ME})|(${THEM}))(?!\\w)`, 'g');
const SOMEONE = new RegExp(`\\b${THEM}\\b`);
/** Words before "is allergic" or "can't eat" that are no name. */
const NO_NAME = /^(?:it|its|this|that|these|those|there|which|what|who|one|food|foods|everything|everyone|everybody|dish|dishes|order|cart|place|menu|kitchen|restaurant|allergy|problem|doctor|stomach|and|but|also|because|cause|coz|really|actually|still|just|please|sorry|yaar|bhai|then|now|today|the|not|are|all|both|sab|log|with|for|thing|things|stuff|pure|only|strict|strictly|full|total|totally|completely|sirf|bas|matlab|dono|here|there|yahan|too|have|been|very|super|duper|quite|extremely|so|bit|little|kinda|pretty|rather|mild|severe|hyper|supposed|\w+(?<!emi|li|kel|sal|mol|bil|pol|hol|mil|el|al)ly|paneer|dal|dosa|idli|biryani|thali|rice|roti|naan|noodles|curry|salad|manchurian|pizza|cake|sambar)$/;
type Whose = 'me' | 'them' | 'both';
/** "My son is allergic to nuts, and so am I." */
const AND_ME = /^[^.!?;]{0,30}\b(?:so am i|so are we|as am i|me too|i am too|same (?:here|for me|with me)|(?:main|mai|mein|hum) bhi)\b/;
const sentenceStart = (text: string, at: number) => Math.max(...['.', '!', '?', ';'].map((c) => text.lastIndexOf(c, at - 1))) + 1;

const PERSON_AFTER = new RegExp(`^\\s*,?\\s*(?:for|with|in)\\s+(?:(${WITH_ME})|(${ME})|(?:the |my |our )?(${THEM}))\\b`);
const IS_ME = new RegExp(`^${ME}$`);
const LAST_WORD = /([a-z]{3,})(?:'s| is| has| got| gets| also| really| ko)*\s*$/;
/** "Neha has a peanut allergy", "sanas lactose intolerant": the name stands before the verb, or runs into it. */
const NAME_HAS = /\b([a-z]{3,})(?: (?:has|have|had|got|gets|is|was)(?: (?:an?|some|got|really|very|also|super|quite|severe|serious|bad|mild|big|major|proper|extremely|\w+ly))*|'s(?: (?:an?|got|really|very|also|super|quite|severe|extremely|\w+ly))*)\s*$/;
const ABOUT_A_PERSON = /^(?:'?s |allerg|(?:can|do|does|is|has|wo)n'?t|can|never|is|are|eats?|has|have|get|got|pure|veg|vegan|vegetarian|jain|egg[ei]t)/;

/** Whose limit a phrase is about: the person named last before the end of it, or right after it ("no nuts for my son"). */
function person(text: string, at: number, end: number): { whose?: Whose; name?: string } {
  const from = Math.max(sentenceStart(text, at), at - 200);
  const after = text.slice(end, end + 80).match(PERSON_AFTER);
  const last = after ?? [...text.slice(from, end).matchAll(PERSON)].at(-1);
  // "Sneha is allergic": no list knows every name, so any other word in that place is one. "I am severely allergic" names nobody.
  const words = text.slice(from, at);
  const has = after ? undefined : words.match(NAME_HAS)?.[1];
  const name = has ?? (after ? undefined : words.match(LAST_WORD)?.[1]);
  const named = name && (has || ABOUT_A_PERSON.test(text.slice(at, at + 20)) || (/[^s]s$/.test(name) && /^\w+ (?:allerg|intoleran)/.test(text.slice(at, at + 30))))
    && !NO_NAME.test(name) && !SYNONYMS[name] && !IS_ME.test(name) && !(last && from + last.index! + last[0].length >= at - 1);
  const whose = named ? 'them' : last && (last[1] ? 'both' : last[2] ? 'me' : 'them');
  const them = named ? name : whose === 'them' ? last![3].replace(/ ko$/, '') : undefined;
  // "Priya can't have milk, and she hates onion": she is Priya.
  const known = them && /^(?:he|she|him|her|his|uske|usko|isko)$/.test(them) ? text.slice(0, at).match(/\b([a-z]{3,}) (?:is|has|can'?t|cannot|doesn'?t|just)\b/)?.[1] ?? them : them;
  return { whose: whose === 'them' && AND_ME.test(text.slice(end, end + 60)) ? 'both' : whose, name: known };
}
const who = (text: string, at: number, end: number) => person(text, at, end).whose;

// ------------------------------------------------------------------ the words

const oneOf = (list: string[]) => [...list].sort((a, b) => b.length - a.length).map((w) => w.replace(/[_ ]/g, '[_ -]?')).join('|');
/** Foods no menu labels. They count only after a clear allergy, so the user can be warned. */
const OTHER_FOODS = ['red meat', 'chicken', 'mutton', 'lamb', 'mushroom', 'onion', 'garlic', 'tomato', 'potato', 'coconut', 'corn', 'chickpea', 'lentil', 'banana', 'mango', 'capsicum', 'bell pepper', 'brinjal', 'baingan', 'eggplant', 'aubergine', 'spinach', 'palak', 'carrot', 'cucumber', 'peas', 'cabbage', 'cauliflower', 'gobi', 'pineapple', 'strawberry', 'kiwi', 'honey', 'chocolate', 'cocoa', 'ginger', 'turmeric', 'coriander', 'beef', 'pork', 'msg', 'ajinomoto', 'food colou?r'];
/** Other things in a list such as "no onion, sugar or nuts". They must not hide the food after them. */
const ALSO_LISTED = ['meat', 'non[- ]?veg', 'sugar', 'salt', 'rice', 'spic(?:e|y)(?: foods?| stuff| things?)?', 'chill?i(?:es)?', 'masala', 'oil', 'jaggery', 'pyaa?z', 'lah?sun', 'aloo', 'tamatar', 'adrak', 'root veg\\w*', 'veg(?:gies|etables)', 'alcohol', 'colou?rs?', 'preservatives', 'junk'];
const FOOD = `\\b(?:${oneOf(Object.keys(SYNONYMS))})(?:e?s)?\\b(?:[ -](?:products?|items?|sauce|chunks|oil)\\b)?`;
const ANY_FOOD = `(?:${FOOD}|\\b(?:${OTHER_FOODS.join('|')})(?:e?s)?\\b)`;
const FILLER = `(?:\\b(?:both|all|any|the|some|an?|of|to|eat|have|with|kinds?|types?|forms?|certain|most|every|anything|containing|made|from|my|even|raw|in|it|that|has|contains?|foods?|dish(?:es)?|stuff|things?|like|put|add|one to|dono)\\s+)*`;
const JOIN = `(?:\\s*[,/&+]\\s*|\\s+(?=(?:and|or|nor|also|aur|ya|plus)\\b))(?:(?:and|or|nor|also|aur|ya|plus)\\s+)*(?:no\\s+)?`;
/** "paneer" in "no egg, paneer biryani please" is the start of a dish, not one more food to avoid. */
const DISH_GOES_ON = `\\s+(?:butter|biryani|tikka|masala|fried|fry|chikki|curry|rolls?|rice|chicken|salad|noodles?|pakoda|manchurian|dosa|bhurji|kathi|thali|sandwich|paratha|naan|roti|lassi|makhani|pizza|burger|korma|kebab|momos?|soup|omelette?)\\b`;
const IS_OK = `\\s+(?:is|are)\\s+(?:\\w+ly\\s+)?(?:fine|ok|okay|allowed)\\b`;
const ANY_LISTED = `(?:${ANY_FOOD}|\\b(?:${ALSO_LISTED.join('|')})\\b)`;
const listOf = (food: string) => `${food}(?:${JOIN}${FILLER}${food}(?!${DISH_GOES_ON}|${IS_OK})){0,12}`; // capped, so a very long message stays quick to read

const NOT = `\\b(?:don'?t|do not|doesn'?t|does not|can'?t|cannot|can not|shouldn'?t|should not|mustn'?t|must not|won'?t|never|not)`;
const ALLERGIC_TO = `(?:\\ballerg(?:ic|y|ies)\\s*(?:(?:to|with|against|towards)\\b\\s*:?|:|-|=|is\\b|are\\b|includes?\\b)|\\ballergic(?=\\s)|\\bintoleran(?:t|ce)\\s+(?:to|of)\\b|\\banaphyla\\w+\\s+(?:to|from)\\b|\\breact(?:s|ions?)?\\s+(?:\\w+\\s+)?(?:to|from)\\b|\\bsensitiv(?:e|ity)\\s+to\\b|\\b(?:hives|rash(?:es)?|sick|ill|vomit(?:s|ing)?|puke|throws? up|swells? up)\\s+(?:from|after|with|on|(?:when|if|whenever) (?:i|we|he|she|they) (?:eats?|ha(?:ve|s)|drinks?))\\b|(?<!\\b(?:you|u|why) )${NOT}\\s+(?:eat|have|digest|tolerate|take|consume|handle|touch|drink|eating|having|taking|allowed|(?:go|be|come|get|sit) (?:near|around|anywhere near))\\b|(?<!\\b(?:you|u|they|we|why) )(?:don'?t|doesn'?t|do not|does not) do\\b|\\b(?:not|n'?t) (?:supposed|meant|allowed|able) to (?:eat|have|take|touch|drink)\\b|\\bshould(?:n'?t| not) be (?:eating|having|drinking)\\b|\\b(?:told|asked|advised|ordered|warned) (?:me|us|him|her|them|my \\w+) not to (?:eat|have|take|drink|touch)\\b|\\b(?:stopped|quit) (?:eating|having)\\b|\\bgave up(?: (?:eating|having|on))?\\b|\\b(?:told|asked|advised|ordered|warned) (?:me|us|him|her|them|my \\w+)\\s+(?:to (?:stop|quit|give up|cut|leave|drop)|off)(?: (?:eating|having|drinking|taking))?\\b|\\b(?:have|has|had|need|needs) to (?:stop|quit|give up)(?: (?:eating|having|drinking))?\\b|\\b(?:been|i'?m|i am|he'?s|she'?s) off\\b(?! to\\b)|\\bcan'?t (?:do|stand)\\b|\\bdies? (?:from|of)\\b|\\b(?:don'?t think|doubt|not sure(?: if)?)\\s+(?:i|we|he|she|they|my\\s+\\w+)\\s+(?:can|could|should)\\s+(?:eat|have|take)\\b|(?<!(?:n'?t|\\bnot|\\bnever)\\s)\\b(?:have|has|had|got|gets?|having)\\s+(?:(?:an?|some|serious|big|major|real|huge)\\s+)*(?:issues?|problems?|trouble)\\s+with\\b(?! (?:the|my|this|that|your)\\b))`;
const AVOIDING = `(?:\\bno\\b|(?<!\\b(?:live|do|not|nothing|never) )\\bwithout\\b|\\bavoid(?:ing|s)?\\b|\\bskip\\b|\\bhold the\\b|\\bminus\\b|\\bbina\\b|\\bleave out\\b|\\b(?:stay|keep) (?:away from|off|clear of)\\b|(?<!(?:n'?t|\\bnot)\\s)\\bcut(?:ting)? out\\b|\\bzero\\b|\\bcareful (?:with|about|of)\\b|\\bwatch out for\\b|\\bfree (?:of|from)\\b|\\b(?:don'?t|not)(?: to)? (?:want|put|add|use|include|give(?: me)?|get me)\\b|\\bnothing (?:with|containing|that has)\\b|\\b(?:any|every|some)thing(?: \\w+)? (?:except|but|other than|apart from)\\b)`;
const UNWELL = `(?:puk\\w*|sick|ill|unwell|hives|rash(?:es)?|itch\\w*|vomit\\w*|swell\\w*|bloat\\w*|nause\\w*|throw up|react\\w*|stomach\\w*|cramps?|acidity|gas|allerg\\w*)`;
/** Small Hindi words that can stand between the food and the verb: "maida wala kuch mat bhejna". */
const HINDI_FILLER = `(?:\\s+(?:hi|wala|wali|wale|cheez|cheezein|kuch|bilkul|ekdum|dono|teeno|charo|saare|sab|ko|ka|ki|ke|bhi|to|toh|abhi|mujhe|usko|suit))*`;
const HARMS = `(?:${[
  '[ -]free\\b', '[ -]allerg\\w+', '[ -]intoleran\\w+', '[ -]sensitiv\\w+', '\\s+triggers?\\s+(?:my|his|her|our|an?)\\b',
  `(?:\\s+dono)?\\s+(?:se|ki)\\s+(?:\\w+\\s+){0,2}(?:${UNWELL}|problem|dikkat|reaction|door|dur|parhe[zj])\\b`,
  `${HINDI_FILLER}\\s+(?:nahi|mat|band|ke bina|hata (?:do|dena|dijiye)|na (?:ho|dalna|daalna))\\b(?!\\s+bhool)`,
  `(?:\\s*,?\\s*(?:they|it|that|which|these|those|both|all))?\\s+(?:\\w+ly\\s+|always\\s+|both\\s+)?(?:make|give|cause)s?\\s+(?:me|us|him|her|them|my\\s+\\w+)\\s+(?:\\w+\\s+){0,3}${UNWELL}\\b`,
  `${HINDI_FILLER}\\s+(?:chh?ud+wa\\w*|chh?od (?:diya|di|diye|rakh\\w*|chuk\\w*)|mana+ (?:hai|h|he|ki\\w*|kar\\w*)|(?:scene|lafda|locha) (?:hai|h|he|ho)|(?:problem|issue|dikkat|allergy) (?:hai|h|he) (?:mujhe|usko|use|unko|\\w+ ko))\\b`,
  `${HINDI_FILLER}\\s+(?:kha\\w*|let[aei]|peet[aei]|digest|hazam|pach\\w*|allowed)\\s+(?:hi\\s+)?(?:nahi|mat)\\b`,
  "\\s+(?:is|are)\\s+(?:\\w+\\s+)?(?:bad|terrible|horrible|awful|not good|no good|harmful|risky|dangerous|unsafe)\\s+for\\s+(?:me|us|him|her|them|my\\s+\\w+)\\b", "\\s+(?:is|are)n'?t\\s+(?:ok|okay|fine|allowed|safe|good\\s+for\\s+(?:me|us|him|her|them|my\\s+\\w+))\\b",
  "\\s+(?:isn'?t|aren'?t|is not|are not)(?=\\s*(?:$|[.,;!]))",
  '\\s+(?:upset|hurt)s?\\s+(?:my|his|her|our)\\b', '\\s+(?:brings? (?:out|on)|sets? off|flares? up)\\s+(?:my|his|her|our|an?)\\b', '\\s+(?:is|are)\\s+(?:\\w+ly\\s+)?(?:banned|forbidden|prohibited|restricted)\\b', "\\s*\\?\\s*(?:never|no way|not for me|can'?t|cannot|absolutely not|hospital|death)\\b",
  `${HINDI_FILLER}\\s+(?:touch|haath)(?:\\s+(?:bhi|tak))?\\s+nahi\\b`, `${HINDI_FILLER}\\s+off (?:hai|h|he)\\b`, "\\s+(?:doesn'?t|does not|don'?t|do not)\\s+(?:suit|agree with|sit (?:\\w+ )?with)\\b",
  '\\s+(?:(?:will|would|can|could|might|may)\\s+)?(?:\\w+ly\\s+)?kills?\\s+(?:me|him|her|us|them|my\\s+\\w+)\\b', '\\s+not allowed\\b', '\\s*[-=:]\\s*(?:no|nahi|never|hospital|death)(?=\\s*(?:$|[.,;!?]|for\\b))',
  '\\s+(?:is|are)\\s+(?:fine|ok|okay)\\s+for\\s+(?:\\w+\\s+){1,3}but\\s+not\\s+(?:for\\s+)?me\\b',
  '\\s+(?:is|are)\\s+(?:not (?:ok|okay|fine|allowed)|(?:an? )?(?:(?:big|serious|major|real|huge) )?(?:problem|issue|concern)s?|not (?:my|his|her|our) friends?|off limits|dangerous|deadly|fatal|lethal|poison|(?:still )?(?:an? )?(?:\\w+ )?no(?:[- ]no)?\\b(?! (?:problem|issue)))\\b',
].join('|')})`;

const NOT_ALLERGIC = new RegExp(`(?:\\bnot|n'?t|\\bno(?: longer)?|\\bnever)\\s+(?:(?:an?|any|have|got|known|really|actually|been)\\s+)*(?:(?:allerg\\w+|intoleran\\w+|sensitive)\\s+(?:to|of)\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and|nor)\\s+${ANY_FOOD}(?!\\s+(?:allerg|intoleran)))*|${ANY_FOOD}[ -](?:allerg|intoleran)\\w+)|\\b(?:no ?one|nobody|none)\\b[^.,;!?]{0,30}\\ballergic to\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and)\\s+${ANY_FOOD})*|${ANY_FOOD}(?:\\s+dono)?\\s+(?:se|ki)\\s+(?:koi\\s+)?(?:allergy|problem|dikkat|issue)\\s+nahi\\b`, 'g');
/** "I used to be allergic to eggs, but the doctor cleared me." */
const PAST = new RegExp(`\\b(?:used to be|was|were) (?:\\w+ly )?allergic to ${FILLER}${ANY_FOOD}[^.!?;]{0,60}?\\b(?:cleared|outgrew|outgrown|grew out|(?:fine|ok|okay|gone) now|not any ?more|not allergic)\\b`, 'g');
/** "No butter chicken today" and "there is no paneer biryani?" are about a dish, not a limit. */
const NO_SUCH_DISH = new RegExp(`(?:${AVOIDING}\\s+${FILLER}\\bbutter|\\b(?:there (?:is|are|was)|there'?s|is there|(?:you|they|we|i) have)\\s+no\\s+${FILLER}${FOOD})${DISH_GOES_ON}(?:${DISH_GOES_ON})*|\\b(?:i|we) (?:have|'ve got) no\\s+${FOOD}\\s+(?:at home|left)\\b|\\bthere (?:was|were) no\\s+${FOOD}`, 'g');
const THEIR_KITCHEN = 7; // the rule in NO_LIMIT about what they sell
const GUESTS = new RegExp(`\\b(?:${PEOPLE}|people|coming|joining|visiting)\\b`);
const NOT_ME_BUT_THEM = new RegExp(`(?:\\bnot|n'?t|\\bno)\\s+(?:\\w+\\s+){0,2}(?:allergic|intolerant)\\s+to\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and)\\s+${ANY_FOOD})*\\s*,?\\s*(?:but|though|par|lekin)\\s+(?:my |our )?\\w+(?:\\s+\\w+)?\\s+(?:is|are|has|does)\\b(?!\\s+(?:not|fine|ok))|\\b(?:i|we) can (?:eat|have)\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and)\\s+${ANY_FOOD})*\\s*,?\\s*(?:but|though|par|lekin)\\s+(?:my |our )?\\w+(?:\\s+\\w+)?\\s+(?:can'?t|cannot|isn'?t|is not|doesn'?t|shouldn'?t)\\b`, 'g');
const GOES_ON = new RegExp(`^${DISH_GOES_ON}`);
/** Dish names, so that "butter chicken nahi chahiye" turns down a dish and says nothing about butter. */
const DISH = `(?:\\b(?:kadai|chilli|chili|shahi|matar|palak|tandoori|grilled)\\s+${FOOD}|${FOOD}(?:${DISH_GOES_ON})+)`;
/** Sounds like a limit, but is about a dish or a kitchen: "is the dal vegan?", "don't touch the paneer", "they don't have paneer tikka?". */
const NO_LIMIT = [
  `(?:^|[.,;!?]\\s*|\\b(?:ok|okay|and|but|so|hey|wait|hi|btw|also)\\s+)(?:is|are|was|were)\\s+(?!there\\b|any)[^.,;!?]{0,50}?\\b(?:vegan|veg|vegetarian|jain|egg[ei]tt?arian|${ANY_FOOD}[ -]free|free (?:of|from) ${ANY_FOOD}|without ${ANY_FOOD})\\b`,
  `\\b(?:it|this|that|these|they|everything|all of it)(?:'s|\\s+is|\\s+are)\\s+(?:\\w+\\s+)?(?:vegan|veg|vegetarian|jain|${ANY_FOOD}[ -]free),?\\s*(?:right|na|correct|no|hai na|yes)?\\s*\\?`,
  `(?:^|[.,;!?]\\s*|\\b(?:but|and|please|pls|yaar|bhai|no|ok)\\s+)(?:don'?t|do not|never)\\s+(?:touch|skip|remove|leave out|cut(?: out)?|drop|forget|change|take out|cancel|avoid|hold|minus)\\s+${FILLER}${ANY_FOOD}(?![ -]free\\b)`,
  `(?:don'?t|do not|never)\\s+(?:take|leave|keep)\\s+${FILLER}${ANY_FOOD}\\s+(?:out|off|away)\\b`,
  `${ANY_FOOD}\\s+(?:ko\\s+)?(?:mat|nahi)\\s+(?:hata|nikal|remove|chh?od|touch|change|cancel|skip|bhool)\\w*`,
  `${DISH}(?:\\s+(?:wala|wali|to|toh|ko|bhi|abhi))*\\s+(?:nahi|mat)\\b`,
  `${ANY_FOOD}(?:\\s+\\w+)?\\s+nahi\\s+(?:hai\\s*(?:kya|\\?)|mil\\w*|he kya)`,
  `\\b(?:they|you|u|this place|that place|\\w+ (?:corner|house|kitchen|place|restaurant))\\s+(?:don'?t|doesn'?t|do not|does not)\\s+(?:have|sell|serve|do|keep)\\s+${FILLER}${ANY_FOOD}`,
  `\\bno\\s+${FILLER}${ANY_FOOD}(?:\\s+\\w+)?\\s+(?:left|available|in stock)\\b`,
  `\\b(?:is|are|was|were) there no\\s+${FILLER}${ANY_FOOD}`,
  `\\bno\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and)\\s+${ANY_FOOD})*(?:\\s+(?:dish(?:es)?|items?|options?|on the menu|here|at all))*\\s*\\?`,
  `\\b(?:you|u|they)(?: guys| all)? (?:have|had|got|sell|serve) no\\s+${FILLER}${ANY_FOOD}`,
  `(?:\\bnot\\b|n'?t\\b|\\bno need\\b|\\bno\\b)(?:\\s+(?:need|want|have|to|be|necessarily|it|that|looking|for|really|any|an?|the))*\\s+${ANY_FOOD}[ -]free\\b`,
  `${NOT}\\s+(?:eat|have)\\s+${FILLER}${ANY_FOOD}\\s+(?:every ?(?:day|time|single day|meal)|daily|again|all the time|twice|roz)\\b`,
  `\\bsuch (?:a )?things? as [^.,;!?]{0,20}\\b(?:${ANY_FOOD}[ -]free|without ${ANY_FOOD})\\b`,
  `${NOT}\\s+have\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:and|or)\\s+${ANY_FOOD})*\\s+(?:at home|left|in the (?:house|fridge|kitchen)|ghar)`,
].map((x) => new RegExp(x, 'g'));
/** "Milk, ghee, paneer: all of that is out for me", "anda, baingan, ye sab main khata hi nahi". It means every food in the sentence, or in the one before. */
const SWEEPING = /\b(?:all (?:of )?(?:that|those|them|it|these)|(?:ye|yeh|in) sab|sab|charo|teeno|dono|none of (?:that|those|them|these))\b[^.!?]*\b(?:out|off limits|banned|band|nahi|mat|not allowed|a no|no go|never|mana|avoid|for me|bad for)\b|\ball (?:crossed|struck|scratched) (?:out|off)\b/;
/** "I don't think dairy is ok for me." */
const DOUBTS = new RegExp(`\\b(?:don'?t think|doubt|not sure(?: if)?)\\s+(${ANY_FOOD}(?:\\s+(?:and|or)\\s+${ANY_FOOD})*)\\s+(?:is|are|will be|would be)\\s+(?:\\w+ly\\s+)?(?:ok|okay|fine|good|safe|allowed)\\b`, 'g');
const AFTER_ALLERGY = new RegExp(`${ALLERGIC_TO}\\s*${FILLER}(${listOf(ANY_LISTED)})`, 'g');
const AFTER_AVOID = new RegExp(`${AVOIDING}\\s*${FILLER}(${listOf(ANY_LISTED)})(${DISH_GOES_ON})?`, 'g');
/** "No chicken, paneer please" orders the paneer. "No onion, garlic or nuts please" orders nothing. */
const THEN_ORDERS = /^(.*\S)(\s*,\s*(?!.*\b(?:or|and|nor|no|ya|aur)\b)[^,]+)$/;
const ORDER_WORD = /^\s+(?:instead|chahiye|de ?do|do|lao|bhej\w*|is better|would be)\b/;
const KEEP_OUT = new RegExp(`\\b(?:keep|leave)\\s+${FILLER}(${listOf(FOOD)})\\s+(?:out|off|away)\\b`, 'g');
const BEFORE_HARM = new RegExp(`(${ANY_FOOD}(?:\\s*(?:[&/]|\\band\\b|\\bor\\b|\\baur\\b|\\bya\\b|\\band also\\b)\\s*${ANY_FOOD}){0,12})${HARMS}`, 'g');
/** In "milk, egg and soy allergy" the milk counts. In "kadai paneer, egg allergy" the paneer is the order. */
const EARLIER_ITEM = new RegExp(`(?:^|[.,;:!?]|\\b(?:have|has|had|got|an?|with|my|is|and|severe|serious|bad|mild|to))\\s*(${ANY_FOOD})\\s*,\\s*$`);
/** "Ghee is fine" must not bring back all dairy, so a limit is lifted only by the allergen's own name or by the word that set it. */
const OWN_NAMES = ['peanut', 'groundnut', 'mungfali', 'moongfali', 'nut', 'tree nut', 'dairy', 'gluten', 'soy', 'soya', 'egg', 'anda', 'shellfish', 'seafood', 'fish', 'sesame', 'mustard'];
const IS_FINE = new RegExp(`${ANY_FOOD}(?:\\s+(?:is|are)\\s+(?:\\w+ly\\s+|all\\s+)?(?:fine|ok|okay|allowed)\\b|\\s+(?:(?:theek|thik|ok) hai|chale(?:ga|gi)|chalta hai)\\b)`, 'g');

/** Signs of a reaction, for people who never say "allergy": "her face swells up if she eats prawns". */
const REACTION = new RegExp(`\\b(?:(?:'?ll|will|would|could|might|gonna|going to) die\\b(?! (?:for|without|of|eating|happy))|allerg\\w*|intoleran\\w*|anaphyla\\w*|epi-?pens?|(?:gets?|got|feels?|felt|falls?|fell) (?:\\w+ )?(?:sick|ill|unwell)|i (?:die|died)\\b(?! for)|throws? up|threw up|puk(?:e|es|ed|ing)|eczema|migraines?|asthma|(?:washroom|bathroom|toilet)|\\b(?:went|goes|taken|admitted|nearly|almost|sen[dt]s?|puts?|land(?:ed|s)?|rush\\w*|end(?:ed|s)? up)\\b[^.,;!?]{0,40}\\b(?:er|hospital|emergency|icu)|hives|rash(?:es)?|itch\\w*(?! for)|swell\\w*|swollen|sooj\\w*|sujan|daan?e (?:nikal|ho|aa|pad)\\w*|(?:pe|par|me|mein) (?:laal |lal )?daan?e\\b|ulti(?:yan|ya)?\\b|vomit\\w*|(?<!sore )throat|gala|(?:break|broke)s? out|reactions?|reacts?|cramps?|bloat\\w*|nause\\w*|pet (?:me |mein )?(?:kharab|dard)|khujli|saans|(?:can'?t|cannot|stop) breath\\w*|chok(?:e|es|ing)|(?:land|put|end)\\w* (?:\\w+ ){0,3}in (?:the )?(?:hospital|er\\b)|khate hi|(?:sick|unwell|ill) (?:if|when\\w*|after))\\b`);
const ORDERED = new RegExp(`(?:\\b(?:kadai|chilli|chili|shahi|matar|palak|tandoori|grilled|boiled|extra|(?<!\\b(?:up|out|sick|ill|hives|swells?|itch\\w*|reacts?|vomit\\w*|puke) )with|plates?|\\d+)\\s+)${FOOD}|${FOOD}${DISH_GOES_ON}`, 'g');

const NOT_ME = /\b(?:not|never|no one|nobody|none)\b|n't\b/;
/** "I am allergic to that", about the food in the message before it. */
const TO_THAT = /(?<!\bnot |n't )\ballergic(?: to (?:that|it|this|those|these|them))?[\s.!]*$|\b(?:can'?t|cannot|can not|don'?t|doesn'?t|must ?n'?t|shouldn'?t|never) (?:have|eat|take|touch|digest|do) (?:that|it|this|those|these|them|any of (?:that|it|those|them))(?: (?:either|though|at all|sorry|yaar))?[\s.!]*$/;

const ALLERGIC_LIST = /\ballergic to ([a-z ,&\/'-]{3,120})/g;
const LIST_ENDS = /\b(?:but|so|can|could|please|pls|what|which|who|is|are|and (?:i|we|she|he|my|want|need|get|give|love|like|hate|also)|for|with|in|from|today|now|when|if|as|since|though|btw|yaar|bhai)\b/;
const KIND_OF_FOOD = /^(?:dal|beans?|flour|fruits?|seeds?|oil|gourd|powder|leaves)$/;
const NOT_FOODS = /^(?:that|this|it|these|those|them|anything|something|nothing|everything|any|all|what|which|some|many|the|food|foods|stuff|things?|his|her|your|you|people|cats?|dogs?|money|dust|pollen|smoke|perfumes?)$/;
const foodWords = (text: string) => [...text.matchAll(new RegExp(ANY_FOOD, 'g'))].map((m) => m[0].replace(/[ -](?:products?|items?|sauce|chunks|oil)$/, '').replace(/oes$/, 'o').replace(/([^s])s$/, '$1'));
/** On a menu as an allergen. "No onion" is a wish, and only a clear allergy to onion counts. */
const isLabelled = (word: string) => !new RegExp(`^(?:${OTHER_FOODS.join('|')})(?:e?s)?$`).test(word);
const foodsIn = (text: string) => normalizeAllergens(foodWords(text));

/** Evens out common typing: "alergic", "intolerent", "nhi", "prawn n crab". */
const tidy = (message: string) => message.toLowerCase().replace(/[’‘`]/g, "'").replace(/\n+/g, '. ').replace(/\s+/g, ' ')
  .replace(/\bal+[ea]?r+g(ic|y|ies)\b/g, 'allerg$1').replace(/\bintoll?[ea]?r+[ae]n(t|ce)\b/g, 'intoleran$1')
  .replace(/\bpe(?:a|e|ea)?n+[uao]t+([sz])?\b/g, (_, s) => `peanut${s ? 's' : ''}`).replace(/\bm(?:oo|u)(?:n|m)g?(?:f|ph)a+l+i\b/g, 'mungfali').replace(/\bpeanut butter\b/g, 'peanut').replace(/\bdiary\b/g, 'dairy').replace(/\btil(?= (?:the|next|this|then|now|tomorrow|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|\d))/g, 'until').replace(/\b(s?he)s\b/g, "$1's").replace(/\begg[ -]?less\b/g, 'egg free').replace(/\b(gluten|dairy|nut|egg|soy|lactose|milk)free\b/g, '$1 free').replace(/\bnon[ -]?(dairy|gluten)\b/g, '$1 free').replace(/\bsea food/g, 'seafood').replace(/\bshell[ -]fish\b/g, 'shellfish').replace(/\bw\/o\b/g, 'without').replace(/\ballergic 2\b/g, 'allergic to')
  .replace(/\bveg[aei]?t+[a-z]*r[a-z]*n(s?)\b/g, 'vegetarian$1').replace(/\bveggie\b/g, 'vegetarian').replace(/\bplant[ -]based\b/g, 'vegan').replace(/\begg+[aei]?t+[a-z]*r[a-z]*n(s?)\b/g, 'eggetarian$1').replace(/\b(cashew|pea|wal|hazel)[ -]nuts?\b/g, '$1nut').replace(/\b(?:nhi|nahin|nahii|nai|nehi)\b/g, 'nahi').replace(/ (?:n|&) /g, ' and ').replace(/ r (?=fine|ok|allowed|not|veg|vegan|jain|egg|pure|both|all\b|allerg)/g, ' are ');

type Limit = { allergen: string; word: string; whose: Whose; name?: string; diet?: boolean };

/** The limits one message sets (allergen to the words used), and the rest: what the user is asking for. */
function readLimits(message: string, earlier = '') {
  const said = tidy(message);
  let rest = said;
  const limits: Limit[] = [];
  const isAllergy = REACTION.test(said) || /\bco?eliac/.test(said);
  const found = (text: string, at: number, end: number, labelled = false) => foodWords(text).forEach((word) => {
    if (labelled && !isLabelled(word)) return;
    const { whose = 'me', name } = person(said, at, end);
    // "She doesn't eat egg" is how people say that somebody is vegetarian. "She can't have egg" may be an allergy.
    const diet = whose === 'them' && !isAllergy && /\b(?:don'?t|doesn'?t|do not|does not|never|no) (?:eat )?|\bnahi kha|\bkha\w* nahi/.test(said.slice(at, end)) && !/\bcan/.test(said.slice(at, end));
    normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word, whose, name, diet: diet && allergen === 'egg' }));
  });
  const spans: [number, number][] = [];
  const blank = (at: number, length: number, by = ';') => { rest = `${rest.slice(0, at)}${by.repeat(length)}${rest.slice(at + length)}`; };
  const take = (re: RegExp, use: (m: RegExpMatchArray) => string | void) => {
    for (const m of [...rest.matchAll(re)]) blank(m.index!, (use(m) ?? m[0]).length);
  };
  const limit = (m: RegExpMatchArray, labelled = false) => {
    if (!foodWords(m[1]).some((w) => !labelled || isLabelled(w))) return ''; // "no rice", "no aloo paratha"
    found(m[1], m.index!, m.index! + m[0].length, labelled);
    spans.push([m.index!, m.index! + m[0].length]);
  };

  // Hidden from the rules below, but not from the reader of dishes. With a sign of a reaction in the message, nothing is explained away.
  if (!isAllergy) for (const [i, re] of NO_LIMIT.entries()) for (const m of [...rest.matchAll(re)]) {
    if (i === THEIR_KITCHEN && GUESTS.test(said.slice(0, m.index! + 1))) continue; // "my in-laws are here, they don't have egg"
    blank(m.index!, m[0].length, '~');
  }
  // "I'm not allergic to egg, but my son is."
  for (const m of rest.matchAll(NOT_ME_BUT_THEM)) for (const word of foodWords(m[0])) normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word, whose: 'them' }));
  take(PAST, (m) => (/\b(?:still|not|never|nahi)\b|n't\b/.test(m[0].replace(/not any ?more|not allergic/g, '')) ? '' : undefined));
  take(NOT_ALLERGIC, () => {});
  take(NO_SUCH_DISH, () => {});
  take(DOUBTS, (m) => limit(m));
  take(BEFORE_HARM, (m) => {
    limit(m);
    for (let before = rest.slice(0, m.index), item; (item = before.match(EARLIER_ITEM)); ) {
      const at = before.lastIndexOf(item[1]);
      found(item[1], at, m.index! + m[0].length);
      blank(at, item[1].length);
      before = before.slice(0, at);
    }
  });
  take(KEEP_OUT, (m) => limit(m));
  take(AFTER_ALLERGY, (m) => {
    // "I can't do egg fried rice today" turns down a dish. "I'm allergic to egg" and "I can't eat egg" do not.
    if (GOES_ON.test(rest.slice(m.index! + m[0].length)) && !isAllergy) return '';
    return limit(m);
  });
  const dishes: string[] = [];
  // "Actually no paneer", said after "chilli paneer", takes that dish back. It is not a limit on all dairy.
  const orderedBefore = [...earlier.matchAll(ORDERED)].flatMap((m) => foodWords(m[0]));
  if (orderedBefore.length && !isAllergy) for (const m of [...rest.matchAll(AFTER_AVOID)]) {
    const foods = foodWords(m[1]);
    if (!m[2] && foods.length && foods.every((w) => !OWN_NAMES.includes(w) && orderedBefore.includes(w))) blank(m.index!, m[0].length, '~');
  }
  take(AFTER_AVOID, (m) => {
    if (!foodWords(m[1]).some(isLabelled)) return '';
    // "One with no cheese and one with extra cheese" is about two burgers.
    if (!isAllergy && foodWords(m[1]).length === 1 && new RegExp(`\\b(?:with|extra) (?:extra |double |more )?${foodWords(m[1])[0]}`).test(`${said.slice(0, m.index)};${said.slice(m.index! + m[0].length)}`)) return '';
    const [, first, order] = m[1].match(THEN_ORDERS) ?? [];
    const next = rest.slice(m.index! + m[0].length);
    if (order && !foodWords(first).some(isLabelled) && (ORDER_WORD.test(next) || (/paneer/.test(order) && /^\s+(?:please|pls|plz)\b/.test(next)))) return '';
    if (!m[2]) return limit(m, true);
    // "No paneer biryani" can mean biryani without paneer, or not that dish. Decide below, from the rest of the message.
    dishes.push(m[1]);
    return m[0].slice(0, -m[2].length);
  });
  take(IS_FINE, () => {});

  // Nothing above matched, but the sentence describes a reaction: every food in it counts, except the dishes being ordered.
  let at = 0;
  let asked: [number, string] | null = null; // "does it have nuts? my kid is allergic"
  let before: [number, string] | null = null;
  let named: [number, string] | null = null; // "One peanut won't hurt? It will. I swell up."
  for (const sentence of rest.split(/(?<=[.!?])/)) {
    let from = at;
    let previous: [number, string] | null = asked;
    for (const part of sentence.split(/(?<=,)/)) {
      const start = from;
      from += part.length;
      const plain = part.replace(ORDERED, (m) => ';'.repeat(m.length));
      if (REACTION.test(part) && !spans.some(([a, b]) => a < start + part.length && b > start)) {
        const source = foodWords(plain).length ? [start, plain] as const : NOT_ME.test(part) ? null : (previous && foodWords(previous[1]).length ? previous : limits.length ? null : named);
        if (source) for (const m of source[1].matchAll(new RegExp(ANY_FOOD, 'g'))) { found(m[0], start, start + part.length); blank(source[0] + m.index, m[0].length); }
      }
      previous = [start, plain];
      if (foodWords(plain).some(isLabelled)) named = previous;
    }
    const plain = sentence.replace(ORDERED, (m) => ';'.repeat(m.length));
    if (SWEEPING.test(sentence) && !/\?\s*$/.test(sentence) && !/\b(?:fine|ok|okay|theek|chale\w*|remove|cancel|add)\b/.test(sentence)) {
      const source = foodWords(plain).some(isLabelled) ? [at, plain] as const : foodWords(plain).length ? null : before;
      if (source) for (const m of source[1].matchAll(new RegExp(ANY_FOOD, 'g'))) { found(m[0], at, at + sentence.length, true); blank(source[0] + m.index, m[0].length); }
    }
    before = [at, plain];
    asked = /\?$/.test(sentence.trim()) ? previous : null;
    at += sentence.length;
  }

  const wanted = foodsIn(rest);
  for (const food of dishes) if (!foodsIn(food).some((a) => wanted.includes(a))) found(food, 0, 0, true);
  const coeliac = rest.search(/(?<!\bnot (?:a )?)\bco?eliac/);
  if (coeliac >= 0) limits.push({ allergen: 'gluten', word: 'gluten', whose: who(said, coeliac, coeliac + 7) ?? 'me' });
  // Foods no menu labels and no list here knows, also in a list: "allergic to jackfruit and rajma". They are kept, so that the order says that nobody checked them.
  for (const m of said.matchAll(ALLERGIC_LIST)) {
    if (NOT_ME.test(said.slice(0, m.index).split(/[.,;!?]|\bbut\b/).at(-1)!)) continue;
    m[1].split(LIST_ENDS)[0].split(/\s*(?:,|\/|&|\band\b|\bor\b|\baur\b)\s*/).slice(0, 8).forEach((raw, i) => {
      const item = raw.trim().replace(/^(?:(?:the|raw|all|any|also|some|fresh|cooked|even|most|both|many|several|certain|various|like|almost|nearly|just|only|mainly|mostly|\w+(?:ally|ably)) )+/, '');
      const words = item.split(' ');
      if (foodWords(item).length && !KIND_OF_FOOD.test(words[1] ?? '')) return; // "tree nuts" is read above
      if (!/^[a-z]{3,}$/.test(item) && !(words.length === 2 && KIND_OF_FOOD.test(words[1]))) { if (i || !/^[a-z]{3,} /.test(item)) return; }
      const food = words.length === 2 && KIND_OF_FOOD.test(words[1]) ? item : words[0];
      if (foodWords(food).length || NOT_FOODS.test(food) || limits.some((l) => l.word === food)) return;
      const { whose = 'me', name } = person(said, m.index!, m.index! + 9);
      limits.push({ allergen: food, word: food, whose, name });
      rest = rest.replace(new RegExp(`\\b${food}\\b`), (x) => ';'.repeat(x.length));
    });
  }
  return { limits, rest, readable: [...rest].map((c, i) => (c === '~' ? said[i] : c)).join('') };
}

/** The message without the foods it rules out: "dosa, no peanuts" asks for a dosa. */
export const withoutLimits = (message: string, earlier?: string) => readLimits(message, earlier).readable.replace(/;+/g, ' ; ');

// ------------------------------------------------------------ taking a limit back

const START = "^(?:(?:ok|okay|k|actually|sorry|wait|oh|hey|btw|fine|yes|yeah|haan|arre|acha|accha|yaar|bhai|well|hmm+|and|also|so|then|now|cool|right|nvm|turns out|i checked|just checked|i was wrong|theek hai|chalo|aur|but|though|aaj|ab)\\s+)*";
const FOR_WHOM = '(?:(?:for|with|by) (?:me|us|all of us|all|everyone|everybody|(?:the )?(?:rest|others)(?: of us)?|everyone else|everybody else)|mere liye|hum sab ke liye|sabke liye|sab ke liye|baaki sab ke liye|baaki ke liye)';
const END = `(?:\\s+(?:now|again|actually|too|also|as well|aaram se|today|anymore|any more|after all|yaar|bhai|btw|thanks|thank you|ok|hai|ab|bhi|${FOR_WHOM}))*(?:\\s+(?:so|then|and)\\s.*)?$`;
/** A whole part of a sentence has to read like one of these. `what` is the food, or the word for meat. */
const mine = (what: string) => new RegExp(`${START}(?:${[
  `(?:i|we) (?:(?:can|do) (?:still |also |actually |totally |now )*(?:eat|have|take|handle|drink|tolerate|digest)|(?:still |also |actually |totally |now )*(?:eat|drink)) ${what}`,
  `(?:i'?m|i am|we'?re|we are) (?:not|no longer) (?:actually |really |even )?(?:allergic|intolerant|sensitive) to ${what}`,
  `(?:i|we) (?:don'?t|do not) (?:actually |really )?have (?:an? |any )?${what} (?:allergy|intolerance|problem|issue)`,
  `(?:i|we) have no (?:${what} (?:allergy|intolerance|problem|issue)|(?:problem|issue)s? with ${what})`,
  `(?:i'?m|i am|we'?re|we are) (?:ok|okay|fine|good|cool) with ${what}`,
  `(?:mujhe |hume |humein )?${what} (?:se )?(?:koi )?(?:allergy|problem|dikkat) nahi(?: hai| h)?`,
  `(?:main|mai|hum|mein)(?: to| toh| bhi)? ${what} (?:(?:kha|le|pee) (?:sakt[aei]|let[aei])|khat[aei])(?: hu| hun| hoon| hai| hain| h)?`,
  `${what} (?:to |toh |bhi )?(?:(?:kha|le|pee) (?:sakt[aei]|let[aei])|khat[aei]) (?:hu|hun|hoon)(?: main| mai)?`,
].join('|')})${END}`);
const open = (what: string) => new RegExp(`${START}(?:${[
  `${what} (?:is|are) (?:also |all |totally |perfectly |completely |absolutely |now |actually |still )*(?:fine|ok|okay|allowed|good|no problem|not (?:a )?(?:problem|issue))`,
  `${what} (?:bhi |to |toh |ab )*(?:chalega|chalegi|chalenge|chalta hai|chalti hai|theek hai|ok hai)`,
  `(?:you can |please |pls )*(?:allow|include) ${what}`,
  `(?:forget|ignore|drop|remove|cancel) (?:about )?(?:the |my )?(?:no )?${what} (?:thing|allergy|limit|restriction|rule)`,
  `no need to avoid ${what}`,
  `(?:you can |please |pls )*(?:add|use|bring back|include) ${what} (?:again|back)`,
].join('|')})${END}`);
const FOODS = `${ANY_FOOD}(?:\\s+(?:and|or|aur|ya)\\s+${ANY_FOOD})*`;
const MY_FOOD = mine(FOODS);
const FOOD_IS_OPEN = open(FOODS);
/** "If", "he said" before it, or "just not for me" after it: then it is no plain statement. */
const NOT_PLAIN = /\b(?:if|when|unless|until|till|once|whether|says?|said|told|thinks?|thought|asked|hope|wish|maybe|might)\b/;
/** Next to any of these, "dairy is fine" is not a plain statement by the user about themselves. */
const HURTS = /\b(?:sick|ill|unwell|die[sd]?|dying|hospital|icu|ambulance|throw(?:s|ing)? up|threw up|puk\w*|vomit\w*|ulti|epi-?pens?|hives|rash\w*|itch\w*|swell\w*|swollen|reacts?|anaphyl\w*|chok\w*|cramps?|bloat\w*|nause\w*)\b/;
const NOT_SERIOUS = /\b(?:kidding|jok(?:e|es|ing)|jk|imagine|suppose|pretend|exclud\w*|not really|yeah right|as if|something else|(?:every(?:one|body)|some(?:one|body)|who) else)\b/;
const TAKES_IT_BACK = /\b(?:not|nahi|mat|never|only|if|unless|except|just|but|jab|agar|sirf|no(?! (?:problem|issue|worries|need)))\b|n't\b/;

const NOTHING = /(?!)/;
/** For whom a plain statement lifts a limit: the user, everybody else in the group, or all. */
type Lift = { text: string; by: 'me' | 'rest' | 'all' };
function lifts(message: string, own: RegExp, everybody: RegExp): Lift[] {
  const out: Lift[] = [];
  // "Fine for everyone else" lifts it for them alone. "Fine for everyone. I mean everyone else" lifts nothing.
  if (HURTS.test(message) || NOT_SERIOUS.test(message.replace(/\bfor (?:everyone|everybody) else\b/, ''))) return out;
  for (const sentence of message.split(/(?<=[.!?])/)) {
    if (/\?\s*$/.test(sentence)) continue;
    const parts = sentence.split(/[,;:~]|\bbut\b|\bso\b|[.!]/);
    let at = 0;
    for (const raw of parts) {
      const part = raw.trim();
      const before = sentence.slice(0, at);
      at += raw.length;
      const after = sentence.slice(at);
      at += /^but\b/.test(after) ? 3 : /^so\b/.test(after) ? 2 : 1;
      const self = own.test(part);
      if ((!self && !everybody.test(part)) || NOT_PLAIN.test(before) || TAKES_IT_BACK.test(after)) continue;
      const tail = part.match(/\s(?:so|then|and)\s(.*)$/)?.[1] ?? '';
      if (TAKES_IT_BACK.test(tail) || /:\s*$/.test(before)) continue; // "waiter: nuts are fine"
      // "For my husband, dairy is fine" is about him, unless he is the one who is not coming.
      const around = message.replace(raw, ' ');
      if (ANOTHER.test(around) && !LEFT.test(around)) continue;
      out.push({ text: part, by: self || /\b(?:for|with|by) me\b|\bmere liye\b/.test(part) ? 'me' : /\brest\b|\bothers\b|\belse\b|\bbaaki\b/.test(part) ? 'rest' : 'all' });
    }
  }
  return out;
}
/** The foods this message mentions as if they were fine. If that lifts nothing, Genie says that the limit still holds. */
const SOUNDS_FINE = /\b(?:fine|ok|okay|allowed|safe|chale\w*|chalta|theek|not allergic|no problem|(?:can|should|do) (?:i|we)|(?:i|we) (?:can|eat))\b/;

// ------------------------------------------------------------------------- diet

const DIET_WORD = '(vegetarians?|veg|vegan|jains?|egg[ei]tt?arians?|shakahari)';
const EXACTLY = '(?:(?:an?|100 ?%|cent percent|only|pure|strict|strictly|both|all|just|also|completely|totally|fully|always|been|basically|actually|mostly|hardcore|proper)\\s+)*';
const NOT_BOTH = '\\b(?!\\s*(?:and|or|,|/|&|aur)?\\s*non\\b)';
/** "I'm vegetarian", "sneha is pure veg", "hum log veg hai". Whose diet it is comes from `who`. */
const IS_VEG = new RegExp(`(?:\\b(?:am|is|are|eats?|been|turned|became|went|gone|going)|'?\\b(?:m|s|re))\\s+${EXACTLY}${DIET_WORD}${NOT_BOTH}|(?:^|[.!?] ?)${EXACTLY}${DIET_WORD}(?= (?:since|for (?:\\d+|a|many|the last) |all my life|by birth))|\\bim\\s+${EXACTLY}${DIET_WORD}${NOT_BOTH}`, 'g');
const VEG_HAI = new RegExp(`\\b${DIET_WORD}(?:\\s+(?:hi|food|khana|log|wale|people|family))*\\s+(?:hu|hun|hoon|hai|hain|hein|h|(?:ho|ban) (?:ga(?:y[aei]|i)|chuk[aei])|khat[aei]\\b|khaenge|khayenge)\\b(?!\\s*(?:kya|\\?))|\\b(?:main|mai|hum(?: log| sab| dono)?)\\s+${EXACTLY}${DIET_WORD}(?=\\s*(?:$|[.,;!]))|\\b(?:dono|sab|sabhi)\\s+(?:log\\s+)?${EXACTLY}${DIET_WORD}(?=\\s*(?:$|[.,;!]))|\\bfollow\\w*\\s+(?:an?\\s+)?${DIET_WORD}|(?:^|[.,;!?]\\s*)${EXACTLY}${DIET_WORD}\\s+here\\b|(?:^|[.,;!?]\\s*)(?:(?:hum|we|we're|and|aur)\\s+)*(?:sab|sabhi|saare|all|both|dono|everyone|everybody|all of us)\\s+(?:log\\s+)?${EXACTLY}${DIET_WORD}(?=\\s*(?:$|[.,;!]))|\\b(?:of us|we|people|log) (?:and |are )*(?:all|sab|both|dono)\\s+(?:are\\s+)?${EXACTLY}${DIET_WORD}(?=\\s*(?:$|[.,;!]))|(?:^|[.,;!?]\\s*)(?:an? |our )?${DIET_WORD}\\s+(?:family|household|couple|group|ghar)\\b`, 'g');
/** Without a person, these words still mean the people who eat: "everyone is veg", "all of us are jain". */
const THE_GROUP = /\b(?:every(?:one|body)|all|both|sab|sabhi|saare|dono|hum|log|group|gang|team|office|family|ghar)\b[^.,;!?]*$/;
/** "My whole team is vegetarian" is about everyone who eats, although "my team" sounds like other people. */
const WHOLE_GROUP = /\b(?:(?:whole|entire|full|poor[aie]|pur[aie]) (?:\w+ ){0,2}(?:family|team|office|group|gang|club|class|house|household|crew|batch|department|building|floor|company|ghar|table|party|parivar)|both (?:the |our |my )?(?:families|sides|houses|parents and (?:i|me)))\b[^.,;!?]*$/;
/** "One vegan option for my friend and butter chicken for me." */
const FOR_THEM = new RegExp(`\\b(vegan|jain|egg[ei]tt?arian)(?:\\s+\\w+){0,2}\\s+for\\s+(?:him|her|them|a friend|(?:my|our)\\s+(?:\\w+\\s+)?${PEOPLE})\\b`, 'g');
/** About the whole order, so a dish that is in the cart already has to go too. */
const ALL_VEG = new RegExp(`(?<!\\bnot )(?:\\b|(?=100))(?:pure veg|(?:100 ?%|cent percent) veg(?:etarian)?|(?:strictly|only) veg(?:etarian)?|veg(?:etarian)? only|shakahari|(?:sirf|bas) veg(?:etarian)?|veg hi|everything(?: (?!non\\b|not\\b)\\w+)? veg(?:etarian)?|all veg)${NOT_BOTH}`);
const VEG_PLEASE = new RegExp(`(?<!\\b(?:not|non)[ -])\\b(?:pure veg|(?:strictly|only) veg(?:etarian)?|veg(?:etarian)? only|shakahari|(?:something|anything|everything)(?: (?!non\\b|not\\b)\\w+)? veg(?:etarian)?|all veg|vegetarian (?:here|food|meals?|lunch|dinner|breakfast|options?|please|diet))${NOT_BOTH}|\\bmeat[- ]?(?:free|less)\\b`);
const LEFT = /\b(?:bailed|cancel+ed|dropped out|(?:not|isn't|isnt|aren't|arent) (?:coming|joining|eating)|can'?t make it|nahi aa (?:ra?h[aei]|payeg[ai])|(?:gone|went|left for) home|(?:eat|eating|ate|eaten) at home|(?:has|have|already) (?:left(?!\s+(?:an?|the|me|us|him|her|them|you|it|this|some|behind|strict|clear|written|instructions?|word|orders?|notes?)\b)|eaten)|already ate)\b/;
/** The one person with an allergy who is not coming after all. "She" counts only when there is one such person, and no other is named. */
function whoLeft(message: string, names: string[]) {
  const holders = [...new Set(names)];
  for (const part of message.split(/(?<=[.!?,;])/)) {
    const m = part.match(LEFT);
    if (!m || /\?\s*$/.test(part) || NOT_PLAIN.test(part) || NOT_SERIOUS.test(message)) continue;
    const before = part.slice(0, m.index).replace(/'s\b/g, '');
    const named = holders.find((n) => n && new RegExp(`\\b${n}\\b`).test(before));
    if (named) return named;
    if (holders.length === 1 && /\b(?:he|she)\b/.test(before) && !new RegExp(`\\b${PEOPLE}\\b`).test(message.replace(new RegExp(`\\b${holders[0] || '-'}\\b`, 'g'), ''))) return holders[0];
  }
}
const SOME_EAT = /\b(?:some|others|the rest|half|a few|kuch)(?: of (?:us|them))?(?: log)? (?:eats?|have|are|is|likes?|kha\w*|non[- ]?veg)\b[^.!?,;]*/g;
const ANOTHER = new RegExp(`\\b(?:he|she|him|her|his|they|them|their|usko|unko|uske|unke|${PEOPLE})\\b`);
/** "Just me. And my son" is not just me. */
const AND_SOMEONE = new RegExp(`^\\W*(?:(?:and|plus|with|n|&|then)\\s+)+(?!(?:i|i'\\w+|so|no|can|could|add|get|make|give|please|order|then|the|a|one|\\d+)\\b)|\\b(?:my |our )?${PEOPLE}\\b`);
const JUST_ME = /\b(?:just|only) me(?: now| tonight| today)?(?=\s*(?:$|[.,;!]|(?:and|so|then) (?!my\b)))/;
/** "I have no allergies", after a mix-up. It lifts what they said about themselves. */
const NO_ALLERGIES = new RegExp(`${START}(?:(?:i|we) (?:don'?t|do not) have any (?:food )?allerg(?:y|ies)|(?:i|we) have no (?:food )?allerg(?:y|ies)|no (?:food )?allerg(?:y|ies) (?:on my side|for me|here|with me)|(?:i|we) (?:can )?(?:eat|have) (?:everything|anything) (?:now|again)|(?:main |mai |ab )*sab (?:kuch )?kha (?:sakt[ai]|rah?[ai]) (?:hu|hun|hoon))(?: at all)?${END}`);
const MEAT = '(?:meat|non[- ]?veg(?:etarian)?|chicken|mutton|lamb|fish|machli|macchi|prawns?|crab|keema|rogan)';
const ANY_MEAT = '(?:meat|non[- ]?veg(?:etarian)?|chicken or mutton|chicken or fish|animals)';
/** "It's Tuesday, so no meat" holds as firmly as "I am vegetarian". */
const KEEPS_A_DAY = /\b(?:tuesday|mangal\w*|thursday|saturday|shani\w*|na[vw]ratr\w*|navaratr\w*|shrav?an|sawan|saavan|ekadashi|vrat|fast|fasting|upvas|upwas|lent|puja|pooja|ayyappa|kartik|temple|mandir|religio\w*|doctor|pregnant)\b/;
const NEVER_MEAT = new RegExp(`(?:${ALLERGIC_TO}|\\b(?:(?:none of|no one in) (?:us|the group|my family)|nobody|no one)(?: here)? (?:eats?|have|has)\\b)\\s*${FILLER}\\b${ANY_MEAT}\\b|\\b${ANY_MEAT}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or|aur|ya)\\s+)?(?:eggs?|anda|ande|${MEAT}))*\\s+(?:(?:nahi|mat)\\s+kha\\w*|kha\\w*\\s+(?:hi\\s+)?nahi|chh?od\\s*(?:diya|di|rakha))|\\b(?:quit|stopped (?:eating|having)|left) ${ANY_MEAT}\\b`);
const NO_MEAT = new RegExp(`${AVOIDING}\\s*${FILLER}\\b${ANY_MEAT}\\b|\\b${ANY_MEAT}\\s+(?:(?:is|are)\\s+)?not allowed\\b|\\b${ANY_MEAT}${HINDI_FILLER}\\s+(?:nahi|mat)\\b|\\b${MEAT}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or|aur|ya)\\s+)?${MEAT})+\\s+(?:kuch\\s+|bilkul\\s+)?(?:(?:nahi|mat)\\b|(?:is |are )?(?:a )?no\\b(?=\\s*(?:$|[.,;!])))`);
const MEATS = `${MEAT}(?:\\s+(?:and|or|aur|ya)\\s+${MEAT})*`;
const BUT_I_EAT_MEAT = new RegExp(`^[^.!?]{0,20},? but i (?:eat|have|want|will have|am having) (?:the )?${MEATS}\\b`);
const EAT_MEAT = mine(`(?:${MEATS}|everything|anything|veg and ${MEATS}|both)`);
const MEAT_IS_OPEN = open(MEATS);
const NOT_VEG = new RegExp(`${START}(?:(?:i'?m|i am|we'?re|we are) (?:not|no longer) (?:an? |really |actually )*(?:veg|vegetarians?)|(?:i'?m|i am|we'?re|we are) (?:an? )?non[- ]?veg(?:etarians?)?|make it non[- ]?veg|(?:i|we) (?:want|need|feel like(?: having)?|am in the mood for|are in the mood for) (?:some )?non[- ]?veg(?: food)?|(?:forget|ignore|drop|leave) (?:about )?(?:the |my )?(?:veg|vegetarian|jain|vegan) (?:thing|diet|rule|limit|filter))${END}`);
const denies = (word: string) => new RegExp(`${START}(?:(?:i'?m|i am|we'?re|we are) (?:not|no longer) (?:an? |really |actually )*${word}s?|(?:main |mai |hum )?${word} nahi (?:hu|hun|hoon|hai|h))${END}`);
/** "Sorry, I am not Jain, just vegetarian", but not "are you saying I'm not Jain?" or "if I'm not vegan". */
const notA = (word: string, message: string) => !NOT_SERIOUS.test(message) && message.split(/(?<=[.!?])/).some((x) => !/\?\s*$/.test(x) && !NOT_PLAIN.test(x) && x.split(/[,;:]|\bbut\b|[.!]/).some((part) => denies(word).test(part.trim())));

/** True when the message asks for such a dish. Asking about it, naming it as a problem or removing it is not that. */
const EGG_DISH = /\b(?:eggs?|anda|ande|omelet\w*)\b/;
const MEAT_DISH = new RegExp(`\\b${MEAT}\\b`);
const NOT_ORDERING = new RegExp(`(?:${ALLERGIC_TO}|${AVOIDING}|\\b(?:remove|cancel|delete|drop|take out|get rid of|why|instead of|rather than|swap|replace|change|see|saw|contains?|includes?|there'?s|there (?:is|are)|have|has|had|than|hata\\w*|nikal\\w*))[^.,;!?]*$`);
const AFTER_REFUSES = /^[^.,;!?]*\b(?:nahi|mat|hata\w*|nikal\w*|not allowed|cancel|remove|out|kal|tomorrow|next time|later|some ?other day|another day)\b/;
const asksAbout = (sentence: string) => (/\?\s*$/.test(sentence) || /^\s*(?:(?:so|and|ok|okay|wait|hey|but|btw|also|hmm+)[ ,]+)*(?:is|are|was|were|does|do|did|what|which|how|why|who|where|when|kya|koi|any|can i eat|can we eat|should)\b/.test(sentence))
  && !/\bcan (?:i|we|you|u) (?:please |pls )?(?:get|order|add|send|bring|make)\b/.test(sentence);
const ordersA = (dish: RegExp, message: string) => message.split(/(?<=[.!?;])/).some((s) => !asksAbout(s) && [...s.matchAll(new RegExp(dish, 'g'))].some((m) => !NOT_ORDERING.test(s.slice(0, m.index)) && !AFTER_REFUSES.test(s.slice(m.index! + m[0].length))));

// ------------------------------------------------------------- the whole chat

/** What the tools have to enforce for the dish that is being chosen now. */
export function statedConstraints(userMessages: string[], earlier = ''): Partial<Constraints> {
  const { diet, allergens, picks } = readChat(userMessages, earlier);
  return { diet: stricter(diet, picks.diet), allergens: [...new Set([...allergens, ...picks.allergens])] };
}

/** True when these words set a limit of any kind. */
export const statesLimit = (text: string) => { const said = statedConstraints([text]); return Boolean(said.allergens?.length || (said.diet && said.diet !== 'nonveg')); };

const stricter = (a: Diet | undefined, b: Diet | undefined) => (!a ? b : !b ? a : DIETS.indexOf(a) > DIETS.indexOf(b) ? a : b);
const dietOf = (word: string): Diet => (word.startsWith('jain') ? 'jain' : word.startsWith('egg') ? 'eggetarian' : 'veg');
const VEGAN = ['dairy', 'egg'];

/** Signs that a food is a problem for somebody. Too loose to set a limit, but reason enough to ask. */
const HARM = /\b(?:hospital\w*|wheez\w*|chok(?:es?|ed|ing)|hives|faint\w*|collaps\w*|emergency|icu|drip|epi-?pens?|ambulance|doctor|gastro\w*|dietician|allergist|breath\w*|saans|puffs?|phool|sw[eo]ll\w*|sooj\w*|sick|ill|kill\w*|die[sd]?|dying|mar (?:ja|ga)\w*|upar|dukh\w*|dard|react\w*|allerg\w*|intoleran\w*|suffer\w*|rash\w*|itch\w*|khujli|ulti|vomit\w*|puk\w*|bloat\w*|migraines?|danger\w*|poison\w*|toxic|deadly|trouble|problems?|issues?|risk\w*|can'?t stand|pay for it)\b/;
const AGAINST = /\b(?:no|not|nobody|nothing|never|none|neither|without|out|off|away|avoid|skip|keep|free|nahi|nahin|nhi|mat|bina|band|chho[dr]\w*|chhor\w*)\b|n't\b/;
/** Half of all dishes are named after these: "keep the paneer, take out the butter chicken" is about dishes. */
const IN_DISHES = /^(?:paneer|butter|cheese|malai|makhan|cream|kheer)$/;
/** "Badam milk", "peanut chutney extra", "2 egg roast", "I love cashews": foods that somebody wants. */
const WANTED = new RegExp(`\\b(?:extra|more|double|lots of|love|loves|want|wants|need|with|get|order|(?:'?ll|will|would|gonna) (?:have|take|eat)|\\d+)(?: \\w+)? ${FOOD}(?: \\w+)?|${FOOD}${DISH_GOES_ON}|${FOOD} (?:or|ya) (?:the )?${FOOD}|${FOOD}(?: (?:milk|masala|chutney|curry|curries|roast|fry|platter|salad|shake|soup|gravy|lollipop|chaat|bhurji|pakod\\w*|tikka|roll|pulao|biryani|rice|dosa|bowl|meals?|naan|roti|paratha|barfi|burfi|halwa|laddo+|ladoo|chikki|zyada|jyada|extra|chahiye|dena|dal(?:na|wana)))+|${FOOD}(?: \\w+){0,2} (?:zyada|jyada|chahiye|is (?:the )?best|please|instead)|\\b(?:swap|change|replace|switch)\\w* (?:\\w+ ){0,3}(?:for|to|with|by) (?:\\w+ )?${FOOD}`, 'g');
/** Signs that a limit has ended. Never enough to lift one, but reason enough to say that it still holds, and how to end it. */
const CHANGED = /\b(?:from (?:today|now)|(?:aaj|ab) se|cheat (?:day|meal)|g[ai]ve(?:n|s)? up|giving up|forget|ignore|scrap|chh?od+o|(?:chhod|hata|nikal|rehne|jaane?) (?:do|de|dijiye)|reports?|results?|negative|clear(?:ed)?|re-?test\w*|test(?:ed|s)?|autocorrect|correction|typo|i meant|galti se|any ?more|no longer|used to|outgr[eo]w\w*|khatam|over now|back to normal|normal(?:ly)?|started (?:eating|having)|restrictions?|parhez|(?:eats?|have|khate?|kha) (?:everything|anything|sab)|sab (?:kuch )?(?:kha|chal)\w*|changed? (?:my|her|his|our) mind|never ?mind|nvm|(?:was|were) (?:just |only )?(?:joking|kidding|trying)|mazaa?k)\b/;
/** The same for a person whose limit it was. */
const ALONE = /\b(?:(?:just|only|bas) (?:me|us|hum|main|mai)|(?:not|isn'?t|aren'?t|won'?t be) (?:coming|joining|eating|here)|nahi (?:aa|kha|le)\w*|nikal ga\w+|(?:has|have|already|she|he|they) (?:left|gone)|own (?:tiffin|food|lunch|dinner))\b/;
const LIKED = /\b(?:(?:i|we|both|us|hum|main|mai) (?:can |do |also |both |all )*(?:eat|take|handle|love|like|khat[aei])|(?:koi )?(?:dikkat|problem|issue) nahi|no (?:issues?|problem)|ok(?:ay)?|fine|theek|cleared|badhao|roz|sold out|(?<!\b(?:keep|keeps|kept|leave|left|take|stay)\b[^.!?]*)out of|rate|price|kitn[aei]|yes|sab chal\w*)\b(?! (?:nahi|no|nothing|never|not)\b)/;
/** A question about the menu, also without a question mark: "does it have egg in it", "fish or prawn, what do you recommend". */
const ASKS = /\?\s*$|^\W*(?:(?:and|but|so|ok|okay|hey|hi) )*(?:does|do|did|is|are|was|has|have you|can|could|which|what|whats|how|kya|konsa|kaunsa|any)\b|\b(?:recommend|suggest|konsa|kaunsa|kya hai|hai kya|hota kya|hota hai kya|milega|better)\b/;
/** Other words for meat: "nothing that ever had a face". */
const MEATISH = /\b(?:meat|maas|non[- ]?veg|(?:had|has|with) (?:a )?(?:face|mother|heartbeat|pulse|eyes))\b/;
/** What Jains leave out, for people who describe the food and not the word: "nothing that grows under the ground", "no onion no garlic". */
const ROOTS = /\b(?:(?:zameen|jameen|zamin|jamin|mitti) ke (?:neeche|niche|andar)|(?:under|below|beneath) (?:the )?(?:ground|earth|soil)|underground|root (?:veg\w*|crops?)|kand ?mool)\b|\b(?:onions?|pyaa?z)\b[^.!?]{0,15}\b(?:garlic|lehsun|lahsun)\b|\b(?:garlic|lehsun|lahsun)\b[^.!?]{0,15}\b(?:onions?|pyaa?z)\b/;
/** The diet of one person holds for all who eat from the same plate. */
const SHARED = /\bshar(?:e|ing) (?:(?:one|1|a|the|same|ek) )*(?:plate|thali|dish|food|meal|everything)\b|\bek hi (?:plate|thali)\b|\b(?:whole|entire|poora|pura) (?:food|order|meal|khana|thing)\b/;
const DIET_ASKED = /\b(jain|vegan|vegetarians?|egg[ei]tt?arians?|shakahari|saivam|paryushan|navratri|navratra|vrat|upvas|shravan|sawan)\b/;
const LIMIT_QUESTION = /Should I leave \*\*(.+?)\*\* out of this order\?/;
const DIET_QUESTION = /Should I keep the whole order \*\*(.+?)\*\*\?/;
export const askAboutDiet = (diet: string) => `I’m not sure I read that right. Should I keep the whole order **${diet}**?`;
export const askedAboutDiet = (reply: string) => reply.match(DIET_QUESTION)?.[1];
const allergenNames = (list: string[]) => list.map((a) => a.replace(/_/g, ' ')).join(' and ');
export const askAbout = (allergens: string[]) => `I’m not sure I read that right. Should I leave **${allergenNames(allergens)}** out of this order?`;
/** What Genie asked about in this reply, such as "tree nut and dairy". */
export const askedAbout = (reply: string) => reply.match(LIMIT_QUESTION)?.[1];

const YES_LEAVE_OUT = (text: string) => /^\W*(?:ye+s+|yep|yeah?|yup|ya|haa?n?|ji|ok(?:ay)?|sure|please|pls|right|correct|bilkul|of course|obviously|definitely|leave|keep|100)\b/i.test(text) && !/\b(?:no need|fine|not needed|zaroorat nahi|unless|but only)\b/i.test(text);
/** A clear no to our question. Anything less clear is asked again. */
export const NO_LEAVE_IN = /^\W*(?:(?:no+|nope|nah|nahi|nhi|na)(?:\W+(?:need|problem|thanks|thank you|i can (?:eat|have) (?:them|it|that)|(?:i'?m|i am) not allergic))?|not? (?:needed|required)|(?:i'?m|i am) not allergic(?: to (?:it|them|that))?|ignore (?:it|that)|(?:don'?t|do not) leave (?:it|them|that) out|(?:it'?s |thats |that's )?(?:fine|ok|okay))\W*$/i;

/** The user's messages. A yes to "should I leave nuts out?" is read as "no nuts". */
export function heard(history: { role: string; text: string }[]): string[] {
  return history.flatMap(({ role, text }, i) => {
    if (role !== 'user') return [];
    const reply = history[i - 1]?.role === 'assistant' ? history[i - 1].text : '';
    const asked = askedAbout(reply), diet = askedAboutDiet(reply);
    const more = text.split(/\s+/).length > 4 ? `${text}. ` : '';
    return [!YES_LEAVE_OUT(text) ? text : asked ? `${more}${asked.split(' and ').map((a) => `no ${a}`).join('. ')}` : diet ? `${more}we are all ${diet}` : text];
  });
}

/** Foods that Genie asked about and got no answer for. */
export function unanswered(history: { role: string; text: string }[]): string[] {
  let open: string[] = [];
  history.forEach(({ role, text }, i) => {
    const asked = i && history[i - 1].role === 'assistant' && askedAbout(history[i - 1].text);
    if (role !== 'user') return;
    if (asked) open = [...new Set([...open, ...asked.split(' and ').map((a) => a.replace(/ /g, '_'))])];
    if (asked && (YES_LEAVE_OUT(text) || NO_LEAVE_IN.test(text))) open = open.filter((a) => !asked.includes(a.replace(/_/g, ' ')));
    // "Prawns are fine" is an answer too. Ordering a dish is not: "paneer butter masala" says nothing about milk.
    const named = read(text).dishes.some((d) => d.act === 'want' || d.act === 'add') ? [] : foodsIn(tidy(text));
    open = open.filter((a) => !named.includes(a));
  });
  return open;
}

/** The diet that Genie asked about and got no answer for. A meat dish that is ordered by name is an answer too. */
export function unansweredDiet(history: { role: string; text: string }[]): string | undefined {
  let open: string | undefined;
  history.forEach(({ role, text }, i) => {
    if (role !== 'user') return;
    const asked = i && history[i - 1].role === 'assistant' ? askedAboutDiet(history[i - 1].text) : undefined;
    open = asked ?? open;
    if (!open) return;
    const { diet, fine } = readChat([text]);
    if ((asked && (YES_LEAVE_OUT(text) || NO_LEAVE_IN.test(text))) || diet || fine.meat || ordersA(MEAT_DISH, tidy(text))) open = undefined;
  });
  return open;
}

/**
 * Doubts that no reply has asked about yet, because it had another question to ask. `worth` says which messages a food is asked about for.
 */
export function heldBack(history: { role: string; text: string }[], worth: (text: string) => boolean): { allergens: string[]; diet?: string } {
  const said = heard(history);
  let allergens: string[] = [], diet: string | undefined, holds: string[] = [], n = 0;
  for (const { role, text } of history) {
    if (role !== 'user') continue;
    const chat = readChat(said.slice(0, ++n)), here = readChat([text]);
    allergens = allergens.filter((a) => !chat.fine.allergens.includes(a)); // naming the food again is no answer: it was not asked yet
    if (worth(text)) allergens.push(...chat.unsure);
    if (chat.unsureDiet) diet = chat.unsureDiet;
    else if (here.diet || here.fine.meat || ordersA(MEAT_DISH, tidy(text))) diet = undefined;
    holds = chat.allergens;
  }
  const replies = history.filter((m) => m.role === 'assistant').map((m) => m.text);
  return {
    allergens: [...new Set(allergens)].filter((a) => !holds.includes(a) && !replies.some((r) => askedAbout(r)?.includes(a.replace(/_/g, ' ')))),
    diet: diet && !replies.some((r) => askedAboutDiet(r) === diet) ? diet : undefined,
  };
}

/** Limits saved with the cart. `theirs` names the people behind an allergy that is not the user's own. */
export type Saved = Partial<Constraints> & { theirs?: Record<string, string[]>; budget?: number; /** The kind of food that was asked for, such as veg. It is no limit: see `foodKind`. */ kind?: string; /** Genie emptied the cart because of these limits, so they outlive it. */ hold?: boolean };

/**
 * The same, in parts:
 * - `diet` and `allergens` hold for the whole order. A friend's allergy is one of them.
 * - `picks` holds only for dishes that are still being chosen: "something veg", "my friend is Jain". It never takes a dish out of the cart.
 * - `keep` stays with the cart after this chat, and `fine` is what the latest message says is allowed again.
 * - `others` are the allergies of somebody else. They count for the whole order, but the user may say that a dish is not for that person.
 * - `held` are limits that the latest message talked about as if they were fine, without saying so plainly. They still hold.
 */
export function readChat(userMessages: string[], earlier = '', saved: Saved = {}) {
  type Held = { words: Set<string>; me: boolean; them: boolean; names: Set<string> };
  const allergens = new Map<string, Held>(); // each with the words that set it, and who has it
  const set = (allergen: string, word: string, whose: Whose, name = '') => {
    const a = allergens.get(allergen) ?? { words: new Set<string>(), me: false, them: false, names: new Set<string>() };
    a.words.add(word);
    if (whose !== 'them') a.me = true;
    if (whose !== 'me') { a.them = true; a.names.add(name); }
    allergens.set(allergen, a);
  };
  // What this cart was already asked to be free of, in an earlier chat. The words of this chat can end it.
  for (const a of saved.allergens ?? []) allergens.set(a, { words: new Set(), me: !saved.theirs?.[a], them: Boolean(saved.theirs?.[a]), names: new Set(saved.theirs?.[a]) });
  // "I am vegetarian" holds for the whole chat. "Pure veg please" ends when the user orders a meat dish.
  let own: Diet | undefined = saved.diet === 'nonveg' ? undefined : saved.diet;
  let forNow: Diet | undefined;
  let picks: { diet?: Diet; allergens: string[] } = { allergens: [] };
  let noMeat: 'own' | 'forNow' | undefined;
  let eggs = false;
  let eatsEggs = false;
  let lifted: string[] = [];
  let held: string[] = [];
  let previous = '';
  let eatsMeat = false;
  let friend: typeof picks | undefined; // the diet of a friend, while the user orders something for themselves
  let looser: Diet | undefined; // what the latest message makes of a diet: Jain to veg, veg to egg
  let unsure: string[] = []; // foods of the latest message that may be a limit
  let old = new Set<string>(); // the limits that held before the latest message
  let oldDiet: Diet | undefined;
  let askedFoods = false; // "here is what we can't eat", and the foods come in the next message

  for (const message of userMessages) {
    const { limits, rest } = readLimits(message, earlier);
    const all = tidy(message);
    old = new Set(allergens.keys());
    oldDiet = stricter(own, forNow) ?? (noMeat && 'veg');
    earlier = `${earlier.slice(-1500)}. ${all}`;
    // "Does it have dairy? I can't have that."
    const that = limits.length ? undefined : all.split(/(?<=[.!?,])/).find((s) => TO_THAT.test(s.replace(/,$/, '')));
    if (that) {
      const at = all.indexOf(that);
      const names = (t: string) => foodWords(t.replace(ORDERED, ' ')).filter(isLabelled);
      const said = names(all.slice(0, at));
      for (const word of said.length ? said : names(previous)) normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word, whose: who(all, at, at + that.length) ?? 'me' }));
    }
    if (askedFoods && !limits.length && /^[a-z ,&]+$/.test(all) && all.split(/[ ,&]+/).filter(Boolean).every((w) => foodWords(w).length || /^(?:and|aur|or|ya|bhi)$/.test(w))) for (const word of foodWords(all)) normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word, whose: 'me' }));
    askedFoods = !foodWords(all).length && /\b(?:list|these|ye|yeh|things)\b.*\b(?:nahi kha\w*|can'?t (?:eat|have)|allerg\w*|avoid)\b/.test(all);
    previous = all;

    // Limits first, then what the same message takes back: "allergic to nuts, but peanuts are fine".
    if (!limits.some((l) => l.diet) && /\bfor (?:me|myself|us|everyone|the rest)\b|\bmere liye\b|\b(?:nvm|never ?mind|not (?:coming|joining|eating)|eat at home)\b/.test(all) && !dietsIn(rest).them.length) { if (picks.diet || picks.allergens.length) friend = picks; picks = { allergens: [] }; }
    // "And something spicy for her": her diet counts again.
    else if (friend && !picks.diet && !picks.allergens.length && /\bfor (?:her|him|them|my \w+|the other)\b|\b(?:uske|unke|iske) liye\b|\b(?:she|he|they) (?:wants?|will|would|can)\b/.test(all)) picks = friend;
    for (const { allergen, word, whose, name, diet } of limits) if (diet) picks = { diet: picks.diet, allergens: [...new Set([...picks.allergens, allergen])] }; else set(allergen, word, whose, name);
    lifted = [];
    for (const { text, by } of lifts(all, MY_FOOD, FOOD_IS_OPEN)) for (const word of foodWords(text)) for (const a of normalizeAllergen(word)) {
      if (EGG_DISH.test(word) && by !== 'rest') eatsEggs = true;
      const limit = allergens.get(a);
      const named = OWN_NAMES.includes(word) || a === word || (limit?.words.size === 1 && limit.words.has(word));
      if (!named || (by === 'me' && limits.some((l) => l.allergen === a))) continue; // "I can eat dairy, but no paneer"
      if (limit && by === 'me') limit.me = false;
      if (limit && by === 'rest') limit.them = false;
      if (limit ? by === 'all' || (!limit.me && !limit.them) : by === 'all') { allergens.delete(a); lifted.push(a); }
    }
    if (!limits.length && lifts(all, NO_ALLERGIES, NOTHING).length) for (const [a, limit] of allergens) if (limit.me) { limit.me = false; if (!limit.them) { allergens.delete(a); lifted.push(a); } }
    // "She bailed, it's just me now": then nobody else's limit is left.
    const alone = all.match(JUST_ME);
    const gone = whoLeft(all, [...allergens.values()].flatMap((x) => [...x.names]));
    if (!limits.length && LEFT.test(all) && alone && !AND_SOMEONE.test(all.slice(alone.index! + alone[0].length))) for (const limit of allergens.values()) limit.names.clear();
    // "Priya can't have milk", and then "she just bailed on us".
    else if (gone) for (const limit of allergens.values()) limit.names.delete(gone);
    for (const [a, limit] of allergens) if (limit.them && !limit.names.size) { limit.them = false; if (!limit.me) { allergens.delete(a); lifted.push(a); } }
    held = SOUNDS_FINE.test(all) ? foodsIn(all).filter((a) => allergens.has(a) && !limits.some((l) => l.allergen === a)) : [];

    if (ordersA(EGG_DISH, rest)) eggs = true;
    // "Some of us are vegetarian, some eat meat" says nothing about the whole order.
    const everyone = all.replace(SOME_EAT, ' ');
    eatsMeat = everyone.split(/[.!?,;]/).some((s) => NOT_VEG.test(s.trim())) || lifts(everyone, EAT_MEAT, MEAT_IS_OPEN).some((l) => l.by !== 'rest');
    looser = undefined;
    if (own && /^\W*non[- ]?veg\W*$/.test(all)) eatsMeat = true; // "*non veg", after a slip of the finger
    if (eatsMeat) { own = undefined; forNow = undefined; noMeat = undefined; picks = { allergens: [] }; }
    if (own === 'jain' && notA('jain', all)) looser = own = 'veg';
    if (notA('vegan', all)) for (const [a, { words }] of allergens) if (VEGAN.includes(a) && words.size === 1 && words.has('vegan')) { allergens.delete(a); lifted.push(a); }
      else if (VEGAN.includes(a)) held.push(a); // it may be an allergy

    const { me, them } = dietsIn(rest);
    // "My husband eats only Jain food this week, and I will eat the same."
    if (/\b(?:i|we|both of us|all of us)\b[^.!?]*\b(?:the same|same as|join(?:ing)?)\b/.test(all) && !/\?|\bnot\b|n't\b/.test(all)) me.push(...them, ...[...all.matchAll(/\b(?:eats?|eating) (?:only |just )?(jain|veg|vegan|vegetarian)(?: food)?\b/g)].map((m) => m[1]));
    // "We'll leave Jain for today, normal veg is fine."
    if (own === 'jain' && !me.length && !/\?/.test(all) && !NOT_PLAIN.test(all) && /\b(?:i|we)(?:'ll| will)? (?:leave|skip|drop) (?:the )?jain\b(?! (?:food|as|for (?:him|her|them)))|\bnormal veg (?:is|will be|works|chalega)\b/.test(all)) looser = own = 'veg';
    const order = rest.replace(FOR_THEM, (m) => ' '.repeat(m.length));
    for (const w of them) picks = { diet: stricter(picks.diet, dietOf(w)), allergens: w === 'vegan' ? VEGAN : picks.allergens };
    if (ordersA(MEAT_DISH, rest.replace(SOME_EAT, ' ')) && !/\b(?:suppose|unless|let me ask|ask my)\b/.test(rest)) { forNow = undefined; if (picks.diet || picks.allergens.length) friend = picks; picks = { allergens: [] }; if (noMeat === 'forNow') noMeat = undefined; }
    if (!them.length && ALL_VEG.test(order) && !asksAbout(order)) forNow = stricter(forNow, 'veg');
    else if (!them.length && VEG_PLEASE.test(order)) picks = { ...picks, diet: stricter(picks.diet, 'veg') };
    if (!them.length && !me.length && /\bvegan order\b/.test(order) && !asksAbout(order)) me.push('vegan');
    if (!them.length && !me.length && /(?<!\b(?:not|non)[ -](?:a )?)\bvegan\b/.test(order)) picks = { diet: stricter(picks.diet, 'veg'), allergens: VEGAN };
    for (const [re, how] of [[NEVER_MEAT, 'own'], [NO_MEAT, 'forNow']] as const) {
      const m = all.match(re);
      if (!m || eatsMeat) continue;
      if (who(all, m.index!, m.index! + m[0].length) === 'them') picks = { ...picks, diet: stricter(picks.diet, 'veg') };
      else noMeat = noMeat === 'own' || KEEPS_A_DAY.test(all) ? 'own' : how;
      break;
    }
    for (const w of me) {
      own = stricter(own, dietOf(w));
      if (w.startsWith('egg')) eatsEggs = true;
      if (w === 'vegan') for (const a of VEGAN) set(a, 'vegan', 'me');
    }
    if (!them.length && /\bjain (?:food|khana|meal|lunch|dinner|breakfast|only|diet|options?|thali|friendly|order)\b/.test(order)) { if (asksAbout(order)) picks = { ...picks, diet: 'jain' }; else own = 'jain'; }
  }
  if (own === 'veg' && eatsEggs && !allergens.has('egg')) { own = 'eggetarian'; if (looser || saved.diet === 'veg') looser = own; }
  // Egg is not meat, so someone who says "no meat" and asks for an egg dish may have it.
  const meatless: Diet | undefined = noMeat && ((eggs || eatsEggs) && !allergens.has('egg') ? 'eggetarian' : 'veg');
  const list = [...allergens.keys()];
  const latest = userMessages.at(-1);
  let unsureDiet: 'jain' | 'vegan' | 'eggetarian' | 'vegetarian' | undefined;
  let still: { allergens: string[]; diet?: Diet } = { allergens: [] };
  const diet = stricter(stricter(own, forNow), meatless);
  if (latest) {
    const all = tidy(latest), seen = readLimits(latest);
    // In "no prawns, I'm allergic. Fish fry?" the allergy is the one that was read. It says nothing about fish.
    const harm = (part: string) => HARM.test(seen.limits.length ? part : all);
    // What was read as a limit, or as no limit, is blank in `rest`. Any other food that is not part of a dish may be a limit in words
    // that no rule knows: "eggs and me, bad story". A plain question about the menu is not. One needless question costs less than one missed allergy.
    const foods = seen.rest.split(/(?<=[.!?,])/).filter((p) => harm(p) || !ASKS.test(p.trim())).filter((p) => harm(p) || !LIKED.test(p)).flatMap((p) => foodWords(harm(p) || AGAINST.test(p) ? p : p.replace(WANTED, ' '))
      .filter((w) => isLabelled(w) && (harm(p) || !IN_DISHES.test(w))));
    const inDiet = (a: string) => (a === 'egg' && (diet === 'veg' || diet === 'jain')) || (/fish/.test(a) && Boolean(diet));
    unsure = normalizeAllergens(foods).filter((a) => !allergens.has(a) && !inDiet(a) && !picks.allergens.includes(a) && !lifted.includes(a) && !held.includes(a));
    const about = seen.rest.replace(SOME_EAT, ' '), word = !/\?\s*$/.test(all) && about.match(DIET_ASKED)?.[1];
    const settled = Boolean(diet || picks.diet || eatsMeat || looser);
    const inParts = (x: string) => x.split(/(?<=[.!?,])|\b(?:but|lekin|magar)\b/), parts = inParts(about), against = (p: string) => AGAINST.test(p) && !ASKS.test(p.trim()) && !LIKED.test(p);
    if (diet !== 'jain' && picks.diet !== 'jain' && !eatsMeat && parts.some((p) => ROOTS.test(p) && against(p))) unsureDiet = 'jain';
    else if (!diet && picks.diet && dietsIn(seen.rest).them.length && SHARED.test(all) && !/\?\s*$/.test(all)) unsureDiet = picks.diet === 'veg' ? 'vegetarian' : picks.diet === 'nonveg' ? undefined : picks.diet;
    else if (word && !settled && !/\b(?:was|were|used to|ex|late|means?|meaning|difference|over|khatam|homework|tha|thi)\b/.test(all)) unsureDiet = /jain|paryushan/.test(word) ? 'jain' : word === 'vegan' ? 'vegan' : word.startsWith('egg') ? 'eggetarian' : 'vegetarian';
    // "Eggs yes, meat never": a word about meat next to a no.
    else if (!settled && parts.some((p) => MEATISH.test(p) && against(p))) unsureDiet = !allergens.has('egg') && inParts(all).some((p) => EGG_DISH.test(p) && !AGAINST.test(p)) ? 'eggetarian' : 'vegetarian';
    if (unsureDiet) unsure = unsure.filter((a) => a !== 'egg' && !/fish/.test(a)); // the question about the diet covers these
  }
  if (latest) {
    const all = tidy(latest), changed = CHANGED.test(all);
    const named = normalizeAllergens(foodWords(changed ? all : readLimits(latest).rest).filter(isLabelled));
    const mayEnd = (a: string) => (named.length ? named.includes(a) : changed || (ALONE.test(all) && !allergens.get(a)!.me));
    if (changed || !/\?\s*$/.test(all)) still = {
      allergens: list.filter((a) => old.has(a) && mayEnd(a)),
      diet: diet && diet === oldDiet && (new RegExp(`\\b${MEATS}\\b`).test(all) || (changed && !named.length)) ? diet : undefined,
    };
  }
  lifted = lifted.filter((a) => !allergens.has(a));
  return {
    diet, allergens: list, picks,
    keep: { diet: noMeat === 'own' ? stricter(own, meatless) : own, allergens: list, theirs: Object.fromEntries(list.filter((a) => !allergens.get(a)!.me).map((a) => [a, [...allergens.get(a)!.names]])) },
    fine: { allergens: lifted, meat: eatsMeat, diet: looser }, others: list.filter((a) => !allergens.get(a)!.me), held, unsure, unsureDiet, still,
  };
}

/** The diets a message states, for the user (or the whole group) and for somebody else. */
function dietsIn(rest: string) {
  const me: string[] = [];
  const them = [...rest.matchAll(FOR_THEM)].map((m) => m[1]);
  for (const re of [IS_VEG, VEG_HAI]) for (const m of rest.matchAll(re)) {
    const word = m.slice(1).find(Boolean)!;
    const end = m.index! + m[0].length;
    const before = rest.slice(sentenceStart(rest, m.index!), end);
    // "One of us is vegetarian", "everyone is veg except me", "my family is veg, I am not".
    const part = /\b(?:1|one|ek) (?:\w+ ){0,2}(?:in|from|on|of) (?:the|my|our|us)\b|(?<!\b(?:all|hum|we) )\b(?:1|2|3|4|5|one|two|three|some|half|few|most|a couple|ek|do) (?:of (?:us|them|the)|people|log|friends?|are|is)\b[^.!?;]*$|\b\w+'s (?:family|parents|friends?)\b/.test(before) || /^[^.!?]{0,30}(?:\b(?:except|besides|other than|apart from|but not) (?:me|i|for me|mine)\b|\bmere (?:alawa|siva)|,? (?:but )?(?:i am|i'm) not\b)/.test(rest.slice(end)) || BUT_I_EAT_MEAT.test(rest.slice(end));
    const whose = part ? 'them' : /\b(?:family|ghar)\b/.test(before) || WHOLE_GROUP.test(before) || /^\s*(?:hum|main|mai|sab|sabhi|dono)\b/.test(rest.slice(end)) || /^\W*(?:\w+ )?\w+$/.test(before) && /^\s*(?:since|all my life|by birth|for (?:\d+|many) years)\b/.test(rest.slice(end)) ? 'me' : who(rest, m.index!, end) ?? (THE_GROUP.test(before) || /^(?:am|im|been|turned|became|follow|went|gone|going)|\b(?:h(?:u|un|oon)|here)$/.test(m[0]) ? 'me' : undefined);
    if (whose) (whose === 'them' ? them : me).push(word);
  }
  return { me, them };
}
