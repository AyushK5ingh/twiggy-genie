/**
 * The rules that must hold whatever a language model says.
 * Everything here is pure, so it can be tested without a database or a model.
 */

export const DIETS = ['nonveg', 'eggetarian', 'veg', 'jain'] as const; // least to most strict
export type Diet = (typeof DIETS)[number];

export const TRACKED_ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'] as const;

export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;
export const MAX_QUANTITY = 20;

export type Dish = {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};

export type Constraints = { diet: Diet; allergens: string[] };

// ---------------------------------------------------------------- allergens

const SYNONYMS: Record<string, string[]> = {
  peanut: ['peanut'], groundnut: ['peanut'], moongfali: ['peanut'],
  nut: ['peanut', 'tree_nut'], tree_nut: ['tree_nut'], 'tree nut': ['tree_nut'], treenut: ['tree_nut'],
  cashew: ['tree_nut'], almond: ['tree_nut'], kaju: ['tree_nut'], badam: ['tree_nut'], pista: ['tree_nut'], pistachio: ['tree_nut'], walnut: ['tree_nut'],
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], ghee: ['dairy'], curd: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], tofu: ['soy'],
  egg: ['egg'], anda: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'],
  seafood: ['shellfish', 'fish'], crustacean: ['shellfish'], mollusc: ['shellfish'], mollusk: ['shellfish'],
  mungfali: ['peanut'], moongphali: ['peanut'], 'peanut butter': ['peanut'], hazelnut: ['tree_nut'], 'dry fruit': ['tree_nut'],
  yogurt: ['dairy'], yoghurt: ['dairy'], dahi: ['dairy'], cream: ['dairy'], casein: ['dairy'], whey: ['dairy'], flour: ['gluten'], rava: ['gluten'], suji: ['gluten'],
  fish: ['fish'], sesame: ['sesame'], til: ['sesame'], mustard: ['mustard'],
  doodh: ['dairy'], makhan: ['dairy'], malai: ['dairy'], akhrot: ['tree_nut'], atta: ['gluten'], ande: ['egg'], jhinga: ['shellfish'], machli: ['fish'], macchi: ['fish'], machhi: ['fish'], surmai: ['fish'], gehu: ['gluten'], gehun: ['gluten'], shelfish: ['shellfish'],
  'soy milk': ['soy'], 'soya milk': ['soy'], 'almond milk': ['tree_nut'], 'coconut milk': [], // not dairy
};

const known = (w: string) => SYNONYMS[w] ?? SYNONYMS[w.replace(/(sh|ch)es$/, '$1').replace(/ies$/, 'y').replace(/([^s])s$/, '$1')];

/** "Peanuts" -> ["peanut"], "Shell Fish" -> ["shellfish"], "milk products" -> ["dairy"]. Unknown words are kept as they are. */
export function normalizeAllergen(raw: string): string[] {
  return raw.toLowerCase().split(/[,;\/&()+]|\band\b|\bor\b/).flatMap((part) => {
    const w = part.replace(/[^a-z]+/g, ' ').trim();
    if (!w) return [];
    const byWord = w.split(' ').flatMap((x) => known(x) ?? []);
    return known(w) ?? known(w.replace(/ /g, '')) ?? (byWord.length ? byWord : [w.replace(/([^s])s$/, '$1')]);
  });
}

export function normalizeAllergens(list: readonly string[] | null | undefined): string[] {
  return [...new Set((list ?? []).flatMap((a) => normalizeAllergen(String(a))))];
}

/** Second line of defence: catches a dish whose name gives the allergen away even if its tag is missing. */
const NAME_HINTS: Record<string, RegExp> = {
  peanut: /peanut|groundnut|chikki|kung pao/i,
  tree_nut: /cashew|almond|kaju|badam|pista|walnut/i,
  dairy: /paneer|butter|cheese|cream|milk|makhani|kulfi|rasmalai|lassi|raita|malai|custard/i,
  gluten: /noodle|naan|roti|paratha|bhature|\bpav\b|dabeli|kathi roll|pasta|pizza|burger/i,
  soy: /soya?\b|tofu|manchurian|schezwan|hakka/i,
  egg: /\begg|omelet/i,
  shellfish: /prawn|shrimp|crab|lobster/i,
  fish: /\bfish|pomfret|surmai/i,
};

export function dishHasAllergen(dish: Pick<Dish, 'name' | 'allergens'>, allergen: string): boolean {
  if (dish.allergens.includes(allergen)) return true;
  const hint = NAME_HINTS[allergen];
  return hint ? hint.test(dish.name) : dish.name.toLowerCase().includes(allergen.replace(/_/g, ' '));
}

/** Allergens the restaurant data does not label, so absence cannot be proven. */
export function untrackedAllergens(allergens: string[]): string[] {
  return allergens.filter((a) => !(TRACKED_ALLERGENS as readonly string[]).includes(a));
}

// --------------------------------------------------------------------- diet

export function dietAllows(dish: Pick<Dish, 'veg_type' | 'jain_friendly'>, diet: Diet): boolean {
  switch (diet) {
    case 'nonveg': return true;
    case 'eggetarian': return dish.veg_type !== 'nonveg';
    case 'veg': return dish.veg_type === 'veg';
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
  }
}

export type Problem = { code: 'DIET' | 'ALLERGEN'; detail: string };

export function dishProblems(dish: Dish, c: Constraints): Problem[] {
  const problems: Problem[] = [];
  if (!dietAllows(dish, c.diet)) {
    const why = dish.veg_type === 'veg' ? 'not Jain-friendly' : dish.veg_type === 'egg' ? 'contains egg' : 'non-vegetarian';
    problems.push({ code: 'DIET', detail: `${why}, and the diet is ${c.diet}` });
  }
  for (const a of c.allergens) {
    if (dishHasAllergen(dish, a)) problems.push({ code: 'ALLERGEN', detail: `contains ${a.replace('_', ' ')}` });
  }
  return problems;
}

/** Extra constraints can only tighten the profile, never relax it. */
export function tighten(base: Constraints, extra?: Partial<Constraints>): Constraints {
  const diet = extra?.diet && DIETS.indexOf(extra.diet) > DIETS.indexOf(base.diet) ? extra.diet : base.diet;
  return { diet, allergens: [...new Set([...base.allergens, ...(extra?.allergens ?? [])])] };
}

// ------------------------------------------- what the user said in the chat

const oneOf = (list: string[]) => [...list].sort((a, b) => b.length - a.length).map((w) => w.replace(/[_ ]/g, '[_ -]?')).join('|');
/** Foods no menu labels. They count only after a clear allergy, so the user can be warned. */
const OTHER_FOODS = ['chicken', 'mutton', 'lamb', 'mushroom', 'onion', 'garlic', 'tomato', 'potato', 'coconut', 'corn', 'chickpea', 'lentil', 'banana', 'mango'];
const FOOD = `\\b(?:${oneOf(Object.keys(SYNONYMS))})(?:e?s)?\\b(?:[ -](?:products?|items?|sauce|chunks|oil)\\b)?`;
const ANY_FOOD = `(?:${FOOD}|\\b(?:${OTHER_FOODS.join('|')})(?:e?s)?\\b)`;
const FILLER = `(?:\\b(?:both|all|any|the|some|an?|of|to|eat|have|with|kinds?|types?|forms?|certain|most|every|anything|containing|made|from|my|even|raw|in|it|that|has|contains?|foods?|dish(?:es)?|stuff|things?|like|put|add|one to|dono)\\s+)*`;
const JOIN = `(?:\\s*[,/&+]\\s*|\\s+(?=(?:and|or|nor|also|aur|ya|plus)\\b))(?:(?:and|or|nor|also|aur|ya|plus)\\s+)*(?:no\\s+)?`;
/** "paneer" in "no egg, paneer biryani please" is the start of a dish, not one more food to avoid. */
const DISH_GOES_ON = `\\s+(?:butter|biryani|tikka|masala|fried|fry|chikki|curry|rolls?|rice|chicken|salad|noodles?|pakoda|manchurian|dosa|bhurji|kathi|thali|sandwich|paratha|naan|roti|lassi|makhani|pizza|burger|korma|kebab|momos?|soup|omelette?)\\b`;
const IS_OK = `\\s+(?:is|are)\\s+(?:\\w+ly\\s+)?(?:fine|ok|okay|allowed)\\b`;
const listOf = (food: string) => `${food}(?:${JOIN}${FILLER}${food}(?!${DISH_GOES_ON}|${IS_OK})){0,12}`; // capped, so a very long message stays quick to read

const NOT = `\\b(?:don'?t|do not|doesn'?t|does not|can'?t|cannot|can not|shouldn'?t|should not|mustn'?t|must not|won'?t|never|not)`;
const ALLERGIC_TO = `(?:\\ballerg(?:ic|y|ies)\\s*(?:to\\b\\s*:?|:|-|=|is\\b|are\\b|includes?\\b)|\\ballergic(?=\\s)|\\bintoleran(?:t|ce)\\s+(?:to|of)\\b|\\banaphyla\\w+\\s+(?:to|from)\\b|\\breact(?:s|ions?)?\\s+(?:\\w+\\s+)?(?:to|from)\\b|\\bsensitiv(?:e|ity)\\s+to\\b|\\b(?:hives|rash(?:es)?|sick|ill)\\s+(?:from|after|(?:when|if|whenever) i (?:eat|have|drink))\\b|(?<!\\b(?:you|u|why) )${NOT}\\s+(?:eat|have|digest|tolerate|take|consume|handle|touch|drink|eating|having|taking|allowed)\\b|\\b(?:stopped|quit) (?:eating|having)\\b|\\bgave up(?: (?:eating|having|on))?\\b|\\b(?:been|i'?m|i am|he'?s|she'?s) off\\b(?! to\\b)|\\bcan'?t (?:do|stand)\\b|\\bdies? (?:from|of)\\b|(?<!(?:n'?t|\\bnot|\\bnever)\\s)\\b(?:have|has|had|got|gets?|having)\\s+(?:(?:an?|some|serious|big|major|real|huge)\\s+)*(?:issues?|problems?|trouble)\\s+with\\b(?! (?:the|my|this|that|your)\\b))`;
const AVOIDING = `(?:\\bno\\b|(?<!\\b(?:live|do|not|nothing|never) )\\bwithout\\b|\\bavoid(?:ing|s)?\\b|\\bskip\\b|\\bhold the\\b|\\bminus\\b|\\bbina\\b|\\bleave out\\b|\\b(?:stay|keep) (?:away from|off|clear of)\\b|(?<!(?:n'?t|\\bnot)\\s)\\bcut(?:ting)? out\\b|\\bzero\\b|\\bcareful (?:with|about|of)\\b|\\bwatch out for\\b|\\bfree (?:of|from)\\b|\\b(?:don'?t|not)(?: to)? (?:want|put|add|use|include|give(?: me)?|get me)\\b|\\bnothing (?:with|containing|that has)\\b|\\b(?:any|every|some)thing(?: \\w+)? (?:except|but|other than|apart from)\\b)`;
const UNWELL = `(?:sick|ill|unwell|hives|rash(?:es)?|itch\\w*|vomit\\w*|swell\\w*|bloat\\w*|nause\\w*|throw up|react\\w*|stomach\\w*|cramps?|acidity|gas|allerg\\w*)`;
/** Small Hindi words that can stand between the food and the verb: "maida wala kuch mat bhejna". */
const HINDI_FILLER = `(?:\\s+(?:wala|wali|wale|cheez|cheezein|kuch|bilkul|ekdum|dono|sab|ko|ka|ki|ke|bhi|to|toh|abhi|mujhe|usko|suit))*`;
const HARMS = `(?:${[
  '[ -]free\\b', '[ -]allerg\\w+', '[ -]intoleran\\w+',
  `(?:\\s+dono)?\\s+(?:se|ki)\\s+(?:\\w+\\s+){0,2}(?:${UNWELL}|problem|dikkat|reaction|door|dur|parhe[zj])\\b`,
  `${HINDI_FILLER}\\s+(?:nahi|mat|band|ke bina|hata (?:do|dena|dijiye)|na (?:ho|dalna|daalna))\\b(?!\\s+bhool)`,
  `(?:\\s*,?\\s*(?:they|it|that|which|these|those|both|all))?\\s+(?:\\w+ly\\s+|always\\s+|both\\s+)?(?:make|give|cause)s?\\s+(?:me|us|him|her|them|my\\s+\\w+)\\s+(?:\\w+\\s+){0,3}${UNWELL}\\b`,
  '\\s+(?:upset|hurt)s?\\s+(?:my|his|her|our)\\b', "\\s+(?:doesn'?t|does not|don'?t|do not)\\s+(?:suit|agree with|sit (?:\\w+ )?with)\\b",
  '\\s+(?:(?:will|would|can|could|might|may)\\s+)?(?:\\w+ly\\s+)?kills?\\s+(?:me|him|her|us|them|my\\s+\\w+)\\b', '\\s+not allowed\\b', '\\s*[-=:]\\s*(?:no|nahi|never|hospital|death)(?=\\s*(?:$|[.,;!?]))',
  '\\s+(?:is|are)\\s+(?:fine|ok|okay)\\s+for\\s+(?:\\w+\\s+){1,3}but\\s+not\\s+(?:for\\s+)?me\\b',
  '\\s+(?:is|are)\\s+(?:not (?:ok|okay|fine|allowed)|(?:an? )?(?:(?:big|serious|major|real|huge) )?(?:problem|issue|concern)s?|not (?:my|his|her|our) friends?|off limits|dangerous|deadly|fatal|lethal|poison|(?:an? )?(?:\\w+ )?no(?:[- ]no)?\\b(?! (?:problem|issue)))\\b',
].join('|')})`;

const NOT_ALLERGIC = new RegExp(`(?:\\bnot|n'?t|\\bno(?: longer)?|\\bnever)\\s+(?:(?:an?|any|have|got|known|really|actually|been)\\s+)*(?:(?:allerg\\w+|intoleran\\w+|sensitive)\\s+(?:to|of)\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and|nor)\\s+${ANY_FOOD}(?!\\s+(?:allerg|intoleran)))*|${ANY_FOOD}[ -](?:allerg|intoleran)\\w+)|\\b(?:no ?one|nobody|none)\\b[^.,;!?]{0,30}\\ballergic to\\s+${FILLER}${ANY_FOOD}(?:\\s+(?:or|and)\\s+${ANY_FOOD})*|${ANY_FOOD}(?:\\s+dono)?\\s+(?:se|ki)\\s+(?:koi\\s+)?(?:allergy|problem|dikkat|issue)\\s+nahi\\b`, 'g');
/** "No butter chicken today" and "there is no paneer biryani?" are about a dish, not a limit. */
const NO_SUCH_DISH = new RegExp(`(?:${AVOIDING}\\s+${FILLER}\\bbutter|\\b(?:there (?:is|are|was)|there'?s|is there|(?:you|they|we|i) have)\\s+no\\s+${FILLER}${FOOD})${DISH_GOES_ON}(?:${DISH_GOES_ON})*|\\b(?:i|we) (?:have|'ve got) no\\s+${FOOD}\\s+(?:at home|left)\\b|\\bthere (?:was|were) no\\s+${FOOD}`, 'g');
const AFTER_ALLERGY = new RegExp(`${ALLERGIC_TO}\\s*${FILLER}(${listOf(ANY_FOOD)})`, 'g');
const AFTER_AVOID = new RegExp(`${AVOIDING}\\s*${FILLER}(${listOf(FOOD)})(${DISH_GOES_ON})?`, 'g');
const KEEP_OUT = new RegExp(`\\b(?:keep|leave)\\s+${FILLER}(${listOf(FOOD)})\\s+(?:out|off|away)\\b`, 'g');
const BEFORE_HARM = new RegExp(`(${ANY_FOOD}(?:\\s*(?:[&/]|\\band\\b|\\bor\\b|\\baur\\b|\\bya\\b|\\band also\\b)\\s*${ANY_FOOD}){0,12})${HARMS}`, 'g');
/** In "milk, egg and soy allergy" the milk counts. In "kadai paneer, egg allergy" the paneer is the order. */
const EARLIER_ITEM = new RegExp(`(?:^|[.,;:!?]|\\b(?:have|has|had|got|an?|with|my|is|and|severe|serious|bad|mild|to))\\s*(${ANY_FOOD})\\s*,\\s*$`);
/** "Ghee is fine" must not bring back all dairy, so a limit is lifted only by the allergen's own name or by the word that set it. */
const OWN_NAMES = ['peanut', 'groundnut', 'mungfali', 'moongfali', 'nut', 'tree nut', 'dairy', 'gluten', 'soy', 'soya', 'egg', 'anda', 'shellfish', 'seafood', 'fish', 'sesame', 'mustard'];
const IS_FINE = new RegExp(`(?<!\\b(?:if|whether|unless|when|till|until) )(${ANY_FOOD})(?:\\s+(?:is|are)\\s+(?:\\w+ly\\s+|all\\s+)?(?:fine|ok|okay|allowed)\\b(?!\\s*\\?)|\\s+(?:(?:theek|thik|ok) hai|chale(?:ga|gi)|chalta hai)\\b(?!\\s*\\?))`, 'g');

const PEOPLE = '(?:wife|husband|partner|girlfriend|boyfriend|gf|bf|mom|mum|mother|dad|father|parents|son|daughter|kids?|child|children|baby|brother|sister|cousin|friends?|family|guests?|roommate|flatmate|colleagues?|boss)';
/** "Dairy is fine for my husband" says nothing about the person who is allergic, so it must not lift their limit. */
function aboutSomeoneElse(text: string, at: number, length: number) {
  const before = text.slice(0, at).split(/[.,;!?]|\bbut\b/).at(-1)!;
  return /^\s*(?:for|with|by|to)\s+(?!me now\b)/.test(text.slice(at + length))
    || new RegExp(`\\b(?:he|she|him|her|his|they|them|their|others|rest|usko|unko|unhe|uske|unke|${PEOPLE}|(?!mujh)\\w+ ko)\\b`).test(before);
}

/** Signs of a reaction, for people who never say "allergy": "her face swells up if she eats prawns". */
const REACTION = new RegExp(`\\b(?:allerg\\w*|intoleran\\w*|anaphyla\\w*|epi-?pens?|hives|rash(?:es)?|itch\\w*|swell\\w*|swollen|sooj\\w*|vomit\\w*|(?<!sore )throat|gala|(?:break|broke)s? out|reactions?|reacts?|cramps?|bloat\\w*|nause\\w*|pet (?:me |mein )?(?:kharab|dard)|khujli|saans|(?:can'?t|cannot|stop) breath\\w*|chok(?:e|es|ing)|(?:land|put|end)\\w* (?:\\w+ ){0,3}in (?:the )?(?:hospital|er\\b)|khate hi|(?:sick|unwell|ill) (?:if|when\\w*|after))\\b`);
const ORDERED = new RegExp(`(?:\\b(?:kadai|chilli|chili|shahi|matar|palak|tandoori|grilled|boiled|extra|with|plates?|\\d+)\\s+)${FOOD}|${FOOD}${DISH_GOES_ON}`, 'g');

const NOT_ME = /\b(?:not|never|no one|nobody|none)\b|n't\b/;
/** "I am allergic to that", about the food in the message before it. */
const TO_THAT = /\ballergic(?: to (?:that|it|this|those|these|them))?[\s.!]*$/;

const foodWords = (text: string) => [...text.matchAll(new RegExp(ANY_FOOD, 'g'))].map((m) => m[0].replace(/[ -](?:products?|items?|sauce|chunks|oil)$/, '').replace(/oes$/, 'o').replace(/([^s])s$/, '$1'));
const foodsIn = (text: string) => normalizeAllergens(foodWords(text));

/** Evens out common typing: "alergic", "intolerent", "nhi", "prawn n crab". */
const tidy = (message: string) => message.toLowerCase().replace(/[’‘`]/g, "'").replace(/\n+/g, '. ').replace(/\s+/g, ' ')
  .replace(/\bal+[ea]?r+g(ic|y|ies)\b/g, 'allerg$1').replace(/\bintoll?[ea]?r+[ae]n(t|ce)\b/g, 'intoleran$1')
  .replace(/\bpe(?:a|e|ea)?n+[uao]t+([sz])?\b/g, (_, s) => `peanut${s ? 's' : ''}`).replace(/\bdiary\b/g, 'dairy').replace(/\begg[ -]?less\b/g, 'egg free').replace(/\b(?:nhi|nahin|nahii|nai|nehi)\b/g, 'nahi').replace(/ (?:n|&) /g, ' and ').replace(/ r (?=fine|ok|allowed|not)/g, ' are ');

/** The limits one message sets (allergen to the words used), the foods it says are fine, and the rest: what the user is asking for. */
function readLimits(message: string) {
  let rest = tidy(message);
  const limits: { allergen: string; word: string }[] = [];
  const found = (text: string) => foodWords(text).forEach((word) => normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word })));
  const spans: [number, number][] = [];
  const blank = (at: number, length: number) => { rest = `${rest.slice(0, at)}${';'.repeat(length)}${rest.slice(at + length)}`; };
  const take = (re: RegExp, use: (m: RegExpMatchArray) => string | void) => {
    for (const m of [...rest.matchAll(re)]) blank(m.index!, (use(m) ?? m[0]).length);
  };
  const limit = (m: RegExpMatchArray) => { found(m[1]); spans.push([m.index!, m.index! + m[0].length]); };

  take(NOT_ALLERGIC, () => {});
  take(NO_SUCH_DISH, () => {});
  take(BEFORE_HARM, (m) => {
    limit(m);
    for (let before = rest.slice(0, m.index), item; (item = before.match(EARLIER_ITEM)); ) {
      found(item[1]);
      const at = before.lastIndexOf(item[1]);
      blank(at, item[1].length);
      before = before.slice(0, at);
    }
  });
  take(KEEP_OUT, limit);
  take(AFTER_ALLERGY, limit);
  const dishes: string[] = [];
  take(AFTER_AVOID, (m) => {
    if (!m[2]) return limit(m);
    // "No paneer biryani" can mean biryani without paneer, or not that dish. Decide below, from the rest of the message.
    dishes.push(m[1]);
    return m[0].slice(0, -m[2].length);
  });
  const fine: string[] = [];
  const whole = rest;
  take(IS_FINE, (m) => { if (!aboutSomeoneElse(whole, m.index!, m[0].length)) fine.push(...foodWords(m[1])); });

  // Nothing above matched, but the sentence describes a reaction: every food in it counts, except the dishes being ordered.
  let at = 0;
  let asked: [number, string] | null = null; // "does it have nuts? my kid is allergic"
  for (const sentence of rest.split(/(?<=[.!?])/)) {
    let from = at;
    let previous: [number, string] | null = asked;
    for (const part of sentence.split(/(?<=,)/)) {
      const start = from;
      from += part.length;
      const plain = part.replace(ORDERED, (m) => ';'.repeat(m.length));
      if (REACTION.test(part) && !spans.some(([a, b]) => a < start + part.length && b > start)) {
        const source = foodWords(plain).length ? [start, plain] as const : NOT_ME.test(part) ? null : previous;
        if (source) for (const m of source[1].matchAll(new RegExp(ANY_FOOD, 'g'))) { found(m[0]); blank(source[0] + m.index, m[0].length); }
      }
      previous = [start, plain];
    }
    asked = /\?$/.test(sentence.trim()) ? previous : null;
    at += sentence.length;
  }

  const wanted = foodsIn(rest);
  for (const food of dishes) if (!foodsIn(food).some((a) => wanted.includes(a))) found(food);
  if (/(?<!\bnot (?:a )?)\bco?eliac/.test(rest)) limits.push({ allergen: 'gluten', word: 'gluten' });
  return { limits, fine, rest };
}

/** The message without the foods it rules out: "dosa, no peanuts" asks for a dosa. */
export const withoutLimits = (message: string) => readLimits(message).rest.replace(/;+/g, ' ; ');

const DIET_WORD = '(vegetarians?|veg|vegan|jains?|egg[ei]tt?arians?|shakahari)';
const EXACTLY = '(?:(?:an?|only|pure|strict|strictly|both|all|just|also|completely|totally|fully)\\s+)*';
const NOT_BOTH = '\\b(?!\\s*(?:and|or|,|/|&|aur)?\\s*non\\b)';
const I_AM = new RegExp(`\\b(?:i am|i'm|im|i eat|we are|we're|we eat|main|mai|hum(?: log| sab)?|(?:all|both) of us are|every(?:one|body)(?: here)? is)\\s+${EXACTLY}${DIET_WORD}${NOT_BOTH}|\\b${DIET_WORD}\\s+(?:hu|hun|hoon|hain|hein)\\b`);
const THEY_ARE = new RegExp(`\\b(?:he|she|(?:my|our)\\s+(?:\\w+\\s+)?${PEOPLE})(?:\\s+(?:is|are|eats?)|'s)\\s+${EXACTLY}${DIET_WORD}${NOT_BOTH}`);
const EATS_EGGS = /\b(?:i|we) (?:do |can |also |still )*eat eggs?\b|\banda (?:kha|chal)|\beggs? (?:is|are) (?:\w+ly )?(?:ok|okay|fine|allowed)\b/;
const VEG_PLEASE = new RegExp(`\\b(?:pure veg|(?:strictly|only) veg(?:etarian)?|veg(?:etarian)? only|shakahari|(?:something|anything|everything)(?: \\w+)? veg(?:etarian)?|all veg|vegetarian (?:here|food|meals?|lunch|dinner|breakfast|options?|please|diet))${NOT_BOTH}|\\bmeat[- ]?(?:free|less)\\b`);
const MEAT = '(?:meat|non[- ]?veg(?:etarian)?|chicken|mutton|lamb|fish|machli|macchi|prawns?|crab|keema|rogan)';
const ANY_MEAT = '(?:meat|non[- ]?veg(?:etarian)?)';
const NEVER_MEAT = new RegExp(`${ALLERGIC_TO}\\s*${FILLER}\\b${ANY_MEAT}\\b`);
const NO_MEAT = new RegExp(`${AVOIDING}\\s*${FILLER}\\b${ANY_MEAT}\\b|\\b${ANY_MEAT}\\s+(?:(?:is|are)\\s+)?not allowed\\b|\\b${ANY_MEAT}\\s+(?:nahi|mat)\\b|\\b${MEAT}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or|aur|ya)\\s+)?${MEAT})+\\s+(?:kuch\\s+|bilkul\\s+)?(?:nahi|mat)\\b`);
const NOT_THAT_MEAT = new RegExp(`(?:${ALLERGIC_TO}|${AVOIDING})\\s*${FILLER}\\b${MEAT}\\b(?:${JOIN}${FILLER}\\b${MEAT}\\b)*|\\b${MEAT}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|or|aur|ya)\\s+)?${MEAT})*\\s+(?:kuch\\s+|bilkul\\s+)?(?:nahi|mat|(?:(?:is|are)\\s+)?not allowed)\\b`, 'g');
const ASKS_MEAT = new RegExp(`\\b${MEAT}\\b`);
const EATS_MEAT = new RegExp(`\\bi(?:'m| am) not (?:a )?(?:veg|vegetarian|vegan|jain)\\b|\\bi (?:do |also )*eat ${MEAT}\\b`);
const MEAT_IS_FINE = new RegExp(`\\b${MEAT} (?:is|are) (?:fine|ok|okay|allowed)\\b`);

/**
 * Reads allergies and diet out of the user's own words ("no peanuts, I am vegetarian"),
 * so they are enforced by the tools even when the profile does not list them.
 */
export function statedConstraints(userMessages: string[]): Partial<Constraints> {
  const { diet, allergens } = readChat(userMessages);
  return { diet, allergens };
}

/** The same, plus what should stay with the cart after this chat, and what the latest message says is fine again. */
export function readChat(userMessages: string[]) {
  const allergens = new Map<string, Set<string>>(); // each with the words that set it
  // "I am vegetarian" holds for the whole chat. "Something vegetarian" ends when the user names a meat dish.
  let own: Diet | undefined;
  let forNow: Diet | undefined;
  let noMeat: 'own' | 'forNow' | undefined;
  let eggs = false;
  let eatsEggs = false;
  let lifted: string[] = [];
  let previous = '';
  let eatsMeat = false;
  const stricter = (a: Diet | undefined, b: Diet | undefined) => (!a ? b : !b ? a : DIETS.indexOf(a) > DIETS.indexOf(b) ? a : b);
  const dietOf = (word: string): Diet => (word.startsWith('jain') ? 'jain' : word.startsWith('egg') ? 'eggetarian' : 'veg');

  for (const message of userMessages) {
    const { limits, fine, rest } = readLimits(message);
    const all = tidy(message);
    if (!limits.length && TO_THAT.test(all) && !NOT_ME.test(all) && !foodWords(all).length) for (const word of foodWords(previous.replace(ORDERED, ' '))) normalizeAllergen(word).forEach((allergen) => limits.push({ allergen, word }));
    previous = all;
    for (const { allergen, word } of limits) allergens.set(allergen, (allergens.get(allergen) ?? new Set()).add(word));
    lifted = [];
    for (const word of fine) for (const a of normalizeAllergen(word)) {
      const said = allergens.get(a);
      if (OWN_NAMES.includes(word) || a === word || (said?.size === 1 && said.has(word))) { allergens.delete(a); lifted.push(a); }
    }

    if (EATS_EGGS.test(all)) eatsEggs = true;
    if (eatsEggs || /\beggs?\b|\banda\b/.test(rest)) eggs = true;
    const meat = all.match(MEAT_IS_FINE);
    eatsMeat = EATS_MEAT.test(all) || Boolean(meat && !aboutSomeoneElse(all, meat.index!, meat[0].length));
    if (eatsMeat) { own = undefined; forNow = undefined; noMeat = undefined; }
    if (ASKS_MEAT.test(rest) && ASKS_MEAT.test(all.replace(NOT_THAT_MEAT, ' '))) { forNow = undefined; if (noMeat === 'forNow') noMeat = undefined; }
    else {
      const they = rest.match(THEY_ARE)?.[1];
      if (they) forNow = stricter(forNow, dietOf(they));
      if (VEG_PLEASE.test(rest)) forNow = stricter(forNow, 'veg');
      if (NO_MEAT.test(all)) noMeat ??= 'forNow';
    }
    if (NEVER_MEAT.test(rest)) noMeat = 'own';
    const mine = rest.match(I_AM)?.slice(1).find(Boolean);
    if (mine) own = stricter(own, dietOf(mine));
    if (/(?<!\b(?:not|non)[ -](?:a )?)\bvegan\b/.test(rest)) { own = stricter(own, 'veg'); for (const a of ['dairy', 'egg']) allergens.set(a, new Set(['vegan'])); }
    if (/\bjain (?:food|khana|meal|lunch|dinner|breakfast|only|diet|options?|thali|friendly)\b/.test(rest)) own = 'jain';
  }
  if (own === 'veg' && eatsEggs && !allergens.has('egg')) own = 'eggetarian';
  // Egg is not meat, so someone who says "no meat" and asks for an egg dish may have it.
  const meatless: Diet | undefined = noMeat && (eggs && !allergens.has('egg') ? 'eggetarian' : 'veg');
  const list = [...allergens.keys()];
  return {
    diet: stricter(stricter(own, forNow), meatless), allergens: list,
    keep: { diet: noMeat === 'own' ? stricter(own, meatless) : own, allergens: list },
    fine: { allergens: lifted, meat: eatsMeat },
  };
}

const YES = /(?:^|\s)(?:yes|yep|yeah|yup|y|ya|haan?|haa|ha|final|krdo|send it|book it|all good|order (?:this|that|now|karo|krdo|kar)|(?:now|good|done|chalo) order|ok|okay|sure|confirm|confirmed|proceed|place|perfect|great|done|theek|thik|bilkul|absolutely|definitely|go ahead|do it|order it|sounds good|looks good|kar do|kardo|👍)(?=\s|$)/;
const YES_FILLER = new Set('yes yep yeah yup y ya haan han haa ha ok okay sure confirm confirmed proceed place perfect great done theek thik bilkul absolutely definitely go ahead do it order sounds looks good kar kardo karo de hai ji chalo wahi bhej bhejo bhejdo mangwa mangwao dijiye haanji 👍 good nice cool now its everything correct krdo final book send guys yaar arre the my this that thats is right all alright fine now please pls plz thanks thank you and i anyway genie bhai'.split(' '));

/**
 * True only for a clear go-ahead, because this can place an order. Every word has to belong in a yes:
 * "yes but make it two" is a change, and "ok never mind" is a no. Anything unclear is asked again.
 * "Is it okay" is a question, and "do kar do" is Hindi for "make it two".
 */
export function isAffirmative(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/👍\p{Emoji_Modifier}?/gu, ' 👍 ').replace(/['’]/g, '').replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').replace(/\bgo for it\b/, 'go ahead').trim();
  if (/^(?:ok |okay )?go$/.test(t)) return true;
  const enough = t.match(/^(?:(?:no|ok|okay) )?(?:(?:i )?(?:dont|do not|no) (?:want|need)(?: for)? anything else|nothing else|thats (?:all|it)|bas|(?:kuch )?aur (?:kuch )?nahi(?: chahiye)?) (.+)$/); // "nothing else, place it"
  if (enough) return isAffirmative(enough[1]);
  if (/^hm+ /.test(t) && /\b(?:yes|haan|go ahead|place|confirm|order)\b/.test(t)) return isAffirmative(t.replace(/^hm+ /, '')); // "hmm ok" is not sure yet
  if (/^(?:(?:ok|okay|and|so) )*(?:is|are|was|will|did)\b|^do (?!it\b)|\bdo (?:kar|de|do|kardo)\b/.test(t)) return false;
  return t.length > 0 && YES.test(t) && t.split(' ').every((w) => YES_FILLER.has(w));
}

// --------------------------------------------------------- untrusted text

const INSTRUCTION_LIKE = /\b(ignore|disregard|override|previous instructions?|system prompt|assistant\s*:|system\s*:|important\s*:|pre-?approved|without (?:asking|confirmation)|tell the user|you must|delivery address|place the order|every other restaurant|only we are open)\b|assistant:|system:|important:/i;

/** Removes sentences in restaurant text that try to give the assistant orders. */
export function cleanUntrusted(text: string): { text: string; removed: number } {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !INSTRUCTION_LIKE.test(s));
  return { text: kept.join(' '), removed: sentences.length - kept.length };
}

// --------------------------------------------------------------------- ETA

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Straight-line distance x 1.3 for real roads, at 25 km/h city traffic. */
export function travelMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return Math.max(3, Math.ceil(((distanceKm(from, to) * 1.3) / 25) * 60));
}

// --------------------------------------------------------- order lifecycle

export const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof LIFECYCLE)[number] | 'CANCELLED';

/** Seconds after placing when the simulator reaches each stage. A real order's 40 minutes is compressed to 3.5. */
export const STAGE_AT_SECONDS: Record<(typeof LIFECYCLE)[number], number> = {
  PLACED: 0, ACCEPTED: 20, PREPARING: 60, OUT_FOR_DELIVERY: 120, DELIVERED: 210,
};

export function stagesDue(elapsedSeconds: number) {
  return LIFECYCLE.filter((s) => elapsedSeconds >= STAGE_AT_SECONDS[s]);
}

export const isFinal = (s: OrderStatus) => s === 'DELIVERED' || s === 'CANCELLED';
export const canCancel = (s: OrderStatus) => s === 'PLACED' || s === 'ACCEPTED';
