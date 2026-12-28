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

export const SYNONYMS: Record<string, string[]> = {
  peanut: ['peanut'], satay: ['peanut'], groundnut: ['peanut'], moongfali: ['peanut'],
  nut: ['peanut', 'tree_nut'], tree_nut: ['tree_nut'], 'tree nut': ['tree_nut'], treenut: ['tree_nut'],
  cashew: ['tree_nut'], almond: ['tree_nut'], kaju: ['tree_nut'], badam: ['tree_nut'], pista: ['tree_nut'], pistachio: ['tree_nut'], walnut: ['tree_nut'], pecan: ['tree_nut'], macadamia: ['tree_nut'], cashewnut: ['tree_nut'],
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], ghee: ['dairy'], curd: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], tofu: ['soy'],
  egg: ['egg'], anda: ['egg'], omelette: ['egg'], omelet: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'],
  seafood: ['shellfish', 'fish'], crustacean: ['shellfish'], mollusc: ['shellfish'], mollusk: ['shellfish'], squid: ['shellfish'], calamari: ['shellfish'], octopus: ['shellfish'], oyster: ['shellfish'], mussel: ['shellfish'], clam: ['shellfish'], scallop: ['shellfish'],
  mungfali: ['peanut'], moongphali: ['peanut'], 'peanut butter': ['peanut'], hazelnut: ['tree_nut'], 'dry fruit': ['tree_nut'],
  yogurt: ['dairy'], yoghurt: ['dairy'], dahi: ['dairy'], cream: ['dairy'], casein: ['dairy'], whey: ['dairy'], flour: ['gluten'], rava: ['gluten'], suji: ['gluten'],
  fish: ['fish'], sesame: ['sesame'], til: ['sesame'], mustard: ['mustard'],
  milky: ['dairy'], kheer: ['dairy'], doodh: ['dairy'], dudh: ['dairy'], makhan: ['dairy'], malai: ['dairy'], akhrot: ['tree_nut'], atta: ['gluten'], ande: ['egg'], jhinga: ['shellfish'], machli: ['fish'], machhli: ['fish'], machchi: ['fish'], macchi: ['fish'], machhi: ['fish'], maach: ['fish'], meen: ['fish'], chingri: ['shellfish'], eral: ['shellfish'], kolambi: ['shellfish'], surmai: ['fish'], gehu: ['gluten'], gehun: ['gluten'], shelfish: ['shellfish'],
  'soy milk': ['soy'], 'soya milk': ['soy'], 'almond milk': ['tree_nut'], 'coconut milk': [], // not dairy
};

const known = (w: string) => SYNONYMS[w] ?? SYNONYMS[w.replace(/(sh|ch)es$/, '$1').replace(/ies$/, 'y').replace(/([^s])s$/, '$1')];

/** "Peanuts" -> ["peanut"], "Shell Fish" -> ["shellfish"], "milk products" -> ["dairy"]. Unknown words are kept as they are. */
export function normalizeAllergen(raw: string): string[] {
  return raw.toLowerCase().split(/[,;\/&()+]|\band\b|\bor\b/).flatMap((part) => {
    const w = part.replace(/[^a-z]+/g, ' ').trim();
    if (!w) return [];
    const byWord = w.split(' ').flatMap((x) => known(x) ?? []);
    return known(w) ?? known(w.replace(/ /g, '')) ?? (byWord.length ? byWord : [w.replace(/oes$/, 'o').replace(/([^s])s$/, '$1')]);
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
/** Foods no menu labels. The name is all there is, so this blocks the usual suspects and the order says that nobody checked it. */
const UNLABELLED: [RegExp, RegExp][] = [
  [/^(?:potato|aloo)$/, /aloo|potato|vada pav|pav bhaji|dabeli|bhel|pani puri|masala dosa|samosa|thali|fries|veg dum biryani/i],
  [/^(?:chickpea|chick pea|chana|chole|besan)$/, /chole|chana|chickpea|besan|pakoda|vada pav|bhel|pani puri|chaat|falafel|hummus/i],
  [/^(?:lentil|(?:(?:urad|moong|mung|toor|arhar|masoor|chana) )?daa?l|urad|moong|toor|masoor)$/, /\bmakhani\b(?<!paneer makhani)|\bdaa?l\b|sambar|idli|dosa|medu vada|khichdi|uttapam|papad|sprouts|thali/i],
  [/^rice$/, /rice|biryani|pulao|khichdi|idli|dosa|uttapam|thali|poha|kheer/i],
  [/^(?:cocoa|chocolate)$/, /chocolate|cocoa|brownie/i],
  [/^rajma$/, /rajma|kidney bean/i],
  [/^(?:mutton|lamb|red meat|beef|pork)$/, /mutton|lamb|rogan josh|keema|beef|pork/i],
  [/^(?:brinjal|baingan|eggplant|aubergine)$/, /brinjal|baingan|eggplant|aubergine/i],
  [/^(?:spinach|palak)$/, /spinach|palak/i],
  [/^(?:cauliflower|gobi)$/, /cauliflower|gobi|manchurian|pav bhaji/i],
  [/^(?:onion|garlic|pyaz|lahsun)$/, /onion|garlic|biryani|(?<!butter )masala|curry|chicken|mutton|rogan josh|manchurian|noodle|schezwan|fried rice|chole|makhani|kadai|chilli|\bpav\b|bhel|dabeli|thali|sambar|tikka|pani puri/i],
];

export function dishHasAllergen(dish: Pick<Dish, 'name' | 'allergens'>, allergen: string): boolean {
  if (dish.allergens.includes(allergen)) return true;
  const hint = NAME_HINTS[allergen] ?? UNLABELLED.find(([food]) => food.test(allergen))?.[1];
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
    const why = dish.veg_type === 'veg' ? 'is not Jain-friendly' : dish.veg_type === 'egg' ? 'contains egg' : 'is not vegetarian';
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
