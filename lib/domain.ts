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

const FOOD_WORDS = Object.keys(SYNONYMS).filter((w) => !['nut'].includes(w)).concat('nut')
  .sort((a, b) => b.length - a.length).map((w) => w.replace('_', '[_ ]')).join('|');
const FOOD = `(${FOOD_WORDS})(?:e?s)?`;
const AVOID = new RegExp(`\\b(?:no|without|avoid|allergic to|allergy to|can'?t (?:eat|have)|cannot (?:eat|have)|don'?t (?:eat|have)|bina)\\s+(?:any\\s+)?${FOOD}(?:\\s*(?:,|or|and|&)\\s*(?:no\\s+)?${FOOD})*`, 'gi');
const FREE = new RegExp(`\\b${FOOD}[- ](?:free|allergy|allergic)\\b`, 'gi');
const HINDI_NO = new RegExp(`\\b${FOOD}\\s+(?:nahi|nahin|mat|ke bina|se allergy)\\b`, 'gi');
const FINE = new RegExp(`\\b${FOOD}\\s+(?:is|are)\\s+(?:fine|ok|okay|allowed)\\b`, 'gi');

function foodsIn(text: string): string[] {
  return normalizeAllergens([...text.matchAll(new RegExp(`\\b${FOOD}\\b`, 'gi'))].map((m) => m[1]));
}

/**
 * Reads allergies and diet out of the user's own words ("no peanuts, I am vegetarian"),
 * so they are enforced by the tools even when the profile does not list them.
 */
export function statedConstraints(userMessages: string[]): Partial<Constraints> {
  const allergens = new Set<string>();
  let diet: Diet | undefined;
  const raise = (d: Diet) => { if (!diet || DIETS.indexOf(d) > DIETS.indexOf(diet)) diet = d; };
  for (const text of userMessages) {
    for (const m of text.matchAll(AVOID)) foodsIn(m[0]).forEach((a) => allergens.add(a));
    for (const m of text.matchAll(FREE)) foodsIn(m[0]).forEach((a) => allergens.add(a));
    for (const m of text.matchAll(HINDI_NO)) foodsIn(m[0]).forEach((a) => allergens.add(a));
    for (const m of text.matchAll(FINE)) foodsIn(m[0]).forEach((a) => allergens.delete(a));
    const self = text.match(/\b(?:i am|i'm|im|i eat|main|mai|we are|we're)\s+(?:a\s+|only\s+|pure\s+|strict(?:ly)?\s+)*(vegetarian|veg|vegan|jain|eggetarian)\b/i)?.[1]?.toLowerCase();
    if (self === 'jain') raise('jain');
    else if (self === 'eggetarian') raise('eggetarian');
    else if (self) raise('veg');
    if (self === 'vegan' || /\bvegan\b/i.test(text)) { raise('veg'); allergens.add('dairy'); allergens.add('egg'); }
    if (/\bjain (?:food|meal|lunch|dinner|breakfast|only)\b/i.test(text)) raise('jain');
  }
  return { diet, allergens: [...allergens] };
}

const YES = /(?:^|\s)(?:yes|yep|yeah|yup|y|ya|haan?|haa|ok|okay|sure|confirm|confirmed|proceed|place|perfect|great|done|theek|thik|bilkul|absolutely|definitely|go ahead|do it|order it|sounds good|looks good|kar do|kardo|👍)(?=\s|$)/;
const YES_FILLER = new Set('yes yep yeah yup y ya haan han haa ha ok okay sure confirm confirmed proceed place perfect great done theek thik bilkul absolutely definitely go ahead do it order sounds looks good kar kardo karo de hai ji 👍 the my this that thats is right all alright fine now please pls plz thanks thank you and i anyway genie bhai'.split(' '));

/**
 * True only for a clear go-ahead, because this can place an order. Every word has to belong in a yes:
 * "yes but make it two" is a change, and "ok never mind" is a no. Anything unclear is asked again.
 */
export function isAffirmative(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/👍\p{Emoji_Modifier}?/gu, ' 👍 ').replace(/['’]/g, '').replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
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
