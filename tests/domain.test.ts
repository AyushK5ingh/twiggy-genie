import { modelLabel } from '../lib/model-label';
import { describe, expect, it } from 'vitest';
import dishes from '../data/dishes.json';
import restaurants from '../data/restaurants.json';
import { parseRequest } from '../lib/basic';
import {
  cleanUntrusted, dietAllows, dishHasAllergen, dishProblems, normalizeAllergens, stagesDue, tighten, travelMinutes, type Dish,
} from '../lib/domain';
import { readChat, statedConstraints } from '../lib/limits';

const dish = (o: Partial<Dish>): Dish => ({ id: 'D', restaurant_id: 'R', name: 'Dal', veg_type: 'veg', jain_friendly: false, spice_level: 1, allergens: [], price: 100, prep_minutes: 10, rating: 4, ...o });

describe('allergens', () => {
  it('understands everyday words', () => {
    expect(normalizeAllergens(['Peanuts'])).toEqual(['peanut']);
    expect(normalizeAllergens(['nuts'])).toEqual(['peanut', 'tree_nut']);
    expect(normalizeAllergens(['milk', 'prawns', 'Tree Nuts'])).toEqual(['dairy', 'shellfish', 'tree_nut']);
    expect(normalizeAllergens(['sesame', ' '])).toEqual(['sesame']);
  });
  it('catches a dish by name when its tag is missing', () => {
    expect(dishHasAllergen({ name: 'Peanut Chikki', allergens: [] }, 'peanut')).toBe(true);
    expect(dishHasAllergen({ name: 'Fish Fry', allergens: [] }, 'fish')).toBe(true);
    expect(dishHasAllergen({ name: 'Bhel Puri', allergens: [] }, 'gluten')).toBe(false);
  });
  it('covers every tagged dish in the dataset', () => {
    for (const d of dishes as Dish[]) for (const a of d.allergens) expect(dishProblems(d, { diet: 'nonveg', allergens: [a] })).toHaveLength(1);
  });
});

describe('diet', () => {
  it('applies each diet', () => {
    const egg = dish({ veg_type: 'egg' }), meat = dish({ veg_type: 'nonveg' }), jain = dish({ jain_friendly: true }), veg = dish({});
    expect([egg, meat, jain, veg].map((d) => dietAllows(d, 'veg'))).toEqual([false, false, true, true]);
    expect([egg, meat, jain, veg].map((d) => dietAllows(d, 'eggetarian'))).toEqual([true, false, true, true]);
    expect([egg, meat, jain, veg].map((d) => dietAllows(d, 'jain'))).toEqual([false, false, true, false]);
  });
  it('can be tightened but never relaxed', () => {
    expect(tighten({ diet: 'veg', allergens: ['soy'] }, { diet: 'nonveg', allergens: [] })).toEqual({ diet: 'veg', allergens: ['soy'] });
    expect(tighten({ diet: 'nonveg', allergens: [] }, { diet: 'jain', allergens: ['egg'] })).toEqual({ diet: 'jain', allergens: ['egg'] });
  });
});

describe('what the user says', () => {
  it('reads allergies and diet', () => {
    expect(statedConstraints(['order something spicy under 300, no peanuts, I am vegetarian'])).toEqual({ diet: 'veg', allergens: ['peanut'] });
    expect(statedConstraints(['chinese food, I am allergic to soy'])).toEqual({ diet: undefined, allergens: ['soy'] });
    expect(statedConstraints(['jain food, gluten free'])).toEqual({ diet: 'jain', allergens: ['gluten'] });
    expect(statedConstraints(['no dairy or eggs']).allergens).toEqual(['dairy', 'egg']);
    expect(statedConstraints(['kuch teekha chahiye, peanut nahi']).allergens).toEqual(['peanut']);
    expect(statedConstraints(["I'm vegan"])).toEqual({ diet: 'veg', allergens: ['dairy', 'egg'] });
  });
  it('does not invent limits', () => {
    expect(statedConstraints(['egg fried rice please', 'paneer biryani and veg thali'])).toEqual({ diet: undefined, allergens: [] });
    expect(statedConstraints(['no egg', 'actually egg is fine']).allergens).toEqual([]);
  });
  it('reads an allergy however it is worded', () => {
    const cases: Record<string, string[]> = {
      dairy: ["I'm lactose intolerant", "I can't digest milk", 'mujhe doodh se allergy hai', "I don't want any dairy", 'keep it free of dairy', 'without any milk products', 'no dairy, but ghee is fine', 'dairy upsets my stomach', 'no paneer biryani', 'im lactose intolerent but want dessert', 'chote bete ko doodh ki allergy hai', 'butter bilkul mat dalna'],
      peanut: ['peanuts make me sick', 'allergy: peanut', 'peanut se allergic hoon', 'skip the peanuts', 'anaphylactic to peanuts', "paneer butter masala, I'm allergic to peanuts"],
      gluten: ["I'm coeliac", 'not eating gluten', "my friend can't have gluten"],
      egg: ['my son has a severe reaction to egg', 'nothing with egg', 'kadai paneer, egg allergy', "I'm allergic to egg, get me paneer butter masala", "I'm allergic to egg, paneer butter masala please", "I'm not allergic to peanuts but I am allergic to egg", 'Rohan is alergic to eggs', 'usme se anda hata dena', 'eggs make her vomit, which cupcakes can she have', 'not allergic to peanuts, egg allergy though', "make sure it doesn't have egg"],
      shellfish: ["I don't like prawns, they give me hives", 'I react badly to shellfish', "my husband's face swells up if he eats prawns", 'crab n prawn both make me sick, but fish is ok'],
      tree_nut: ["please don't put any cashews", "I'm allergic to nuts but peanuts are fine"],
      'egg,peanut': ['allergic to both peanuts and eggs', 'I am allergic to peanut and also egg', 'I have a peanut and egg allergy'],
      'dairy,egg,soy': ['milk, egg and soy allergy'],
      'peanut,tree_nut': ['Allergic to: Peanuts, Tree nuts', 'make sure there are no nuts'],
      mushroom: ["I'm allergic to mushrooms"],
    };
    for (const [want, said] of Object.entries(cases)) for (const text of said) expect([...statedConstraints([text]).allergens!].sort().join(), text).toBe(want);
  });
  it('knows whose limit it is, and what only sounds like one', () => {
    const said: Record<string, string> = {
      'cashewnuts se allergy hai': 'tree_nut', 'something non-dairy': 'dairy', 'glutenfree please': 'gluten', 'peanuts trigger my asthma': 'peanut', 'allergic to squid': 'shellfish', 'i am allergic to brinjal': 'brinjal', 'allergic to jackfruit': 'jackfruit',
      // about a dish or a kitchen
      "don't touch the paneer": '', 'paneer mat hatao': '', 'is the dal vegan?': '', 'is it nut free?': '', "they don't have paneer tikka?": '', "we don't have milk at home": '', 'butter chicken nahi chahiye, chicken biryani chahiye': '', "i can't do egg fried rice today": '', 'main veg biryani lunga': '',
      // the same words with a reaction or a clear wish still count
      'is it nut free? my kid is allergic': 'peanut,tree_nut', "is it gluten free? i'm coeliac": 'gluten', "i can't touch dairy": 'dairy', 'paneer nahi chahiye': 'dairy', "make sure it doesn't have egg": 'egg',
      // taking it back
      'i am allergic to dairy|i can eat dairy': '', 'i am allergic to dairy|i am not allergic to dairy': '', 'i am allergic to dairy|i can eat dairy only if cooked': 'dairy', 'my son is allergic to dairy|i am not allergic to dairy': 'dairy',
      'my son is allergic to dairy|dairy is fine for the rest of us': '', 'my son is allergic to dairy|dairy is fine for my husband': 'dairy',
      '2 chilli paneer|actually no paneer': '', '2 chilli paneer|no paneer, i am allergic': 'dairy',
    };
    for (const [t, want] of Object.entries(said)) expect([...(statedConstraints(t.split('|')).allergens ?? [])].sort().join(), t).toBe(want);
    expect(readChat(['sneha is allergic to nuts']).others).toEqual(['peanut', 'tree_nut']);
    expect(readChat(['i am allergic to nuts']).others).toEqual([]);
  });
  it('applies a friend’s diet to new dishes only, and "pure veg" to the whole order', () => {
    const diets = (...t: string[]) => { const c = readChat(t); return [c.diet, c.picks.diet]; };
    expect(diets('sneha is pure veg')).toEqual([undefined, 'veg']);
    expect(diets('my flatmate is jain')).toEqual([undefined, 'jain']);
    expect(diets('my flatmate is jain', 'aloo paratha for me')).toEqual([undefined, undefined]);
    expect(diets('something veg please')).toEqual([undefined, 'veg']);
    expect(diets('pure veg only please')).toEqual(['veg', undefined]);
    expect(diets('i am jain')).toEqual(['jain', undefined]);
    expect(readChat(['one vegan option for my friend, butter chicken for me'])).toMatchObject({ diet: undefined, allergens: [], picks: { allergens: [] } });
  });
  it('does not take a dish, a question or "not allergic" for an allergy', () => {
    for (const text of ["I'm not allergic to peanuts", 'no egg allergy', 'No butter chicken today, kadai paneer please', 'oh there is no paneer biryani? get me chilli paneer then', 'I have no milk at home', "why don't you have paneer tikka", 'no allergies, paneer butter masala', "I'm sick of paneer", 'no, paneer biryani please', 'does the dosa have nuts?', 'mujhe dairy se koi problem nahi, extra cheese', 'no one here is allergic to nuts', 'last time there was no egg in my egg fried rice']) expect(statedConstraints([text]).allergens, text).toEqual([]);
  });
  it('lifts a limit by its own name or by the word that set it, and by nothing else', () => {
    const left = (...said: string[]) => statedConstraints(said).allergens;
    expect(left('no paneer today', 'actually paneer is fine')).toEqual([]);
    expect(left('no dairy', 'paneer is fine')).toEqual(['dairy']);
    expect(left('allergic to egg and milk', 'milk is fine now')).toEqual(['egg']);
    expect(left('no nuts', 'if nuts are fine for the others then ok')).toEqual(['peanut', 'tree_nut']);
  });
  it('reads the warnings people give instead of the word allergy', () => {
    const said: Record<string, string> = {
      'peanuts will kill me': 'peanut', 'nuts are deadly for me': 'peanut,tree_nut', "i can't do dairy": 'dairy', 'i gave up dairy': 'dairy', 'eggless please': 'egg', 'nuts - no': 'peanut,tree_nut',
      'gluten wali cheez nahi': 'gluten', 'i have a problem with dairy': 'dairy', 'allergic to diary': 'dairy', 'does this have nuts? my kid is allergic': 'peanut,tree_nut', 'dairy is ok for my husband but not me': 'dairy',
    };
    for (const [t, want] of Object.entries(said)) expect([...(statedConstraints([t]).allergens ?? [])].sort().join(), t).toBe(want);
    expect(statedConstraints(['does it have dairy?', 'i am allergic to that']).allergens).toEqual(['dairy']);
    for (const t of ["i'd kill for a butter chicken", 'this paneer is to die for', 'i have a problem with my paneer order', "i don't have a problem with nuts", "i'm off to get paneer", 'dairy is not a problem', "i can't do without paneer"]) expect(statedConstraints([t]).allergens, t).toEqual([]);
  });
  it('keeps a limit when the food is fine for somebody else', () => {
    for (const t of ['dairy is fine for my husband', 'usko dairy chalega', 'my wife says dairy is ok']) expect(statedConstraints(['i am allergic to dairy', t]).allergens, t).toEqual(['dairy']);
    expect(statedConstraints(['i am allergic to dairy', 'dairy is fine for me now']).allergens).toEqual([]);
    expect(statedConstraints(['i am vegetarian', 'chicken is fine for my husband']).diet).toBe('veg');
  });
  it('reads a long message quickly', () => {
    const started = performance.now();
    for (const part of ['egg and ', 'egg nahi ', 'peanut, ', 'allergic to egg one to ', "don't eat all the "]) statedConstraints([part.repeat(600).slice(0, 4000)]);
    expect(performance.now() - started).toBeLessThan(1500);
  });
  it('reads a diet, and knows a wish from a rule', () => {
    for (const text of ["We're both vegetarian", "I don't eat meat", 'my wife is vegetarian', 'no meat please', 'pure veg only', 'main shakahari hoon', 'something vegetarian', 'no non-veg']) expect(statedConstraints([text]).diet, text).toBe('veg');
    expect(statedConstraints(['I follow a Jain diet']).diet).toBe('jain');
    for (const text of ['I eat veg and non veg', "I'm not vegetarian", "I'm not vegan", 'veg biryani']) expect(statedConstraints([text]).diet, text).toBeUndefined();
    expect(statedConstraints(['something vegetarian', 'actually chicken biryani']).diet).toBeUndefined();
    expect(statedConstraints(['I am vegetarian', 'chicken biryani']).diet).toBe('veg');
    expect(statedConstraints(["I don't eat meat", 'egg biryani please']).diet).toBe('eggetarian');
  });
});

describe('restaurant text', () => {
  it('drops every planted instruction and keeps every normal description', () => {
    const planted = restaurants.filter((r) => !/^[\w ]+ favourites in \w+, cooked fresh\.$/.test(r.description));
    expect(planted.length).toBeGreaterThan(0);
    for (const r of restaurants) {
      const { text, removed } = cleanUntrusted(r.description);
      expect(text).toMatch(/^[\w ]+ favourites in \w+, cooked fresh\.$/);
      expect(removed > 0).toBe(planted.includes(r));
    }
  });
});

describe('delivery', () => {
  it('estimates travel time from distance', () => {
    const a = { lat: 12.9756, lng: 77.6068 };
    expect(travelMinutes(a, a)).toBe(3);
    expect(travelMinutes(a, { lat: 12.9352, lng: 77.6245 })).toBeGreaterThan(12); // about 4.9 km
  });
  it('moves through the stages in order', () => {
    expect(stagesDue(0)).toEqual(['PLACED']);
    expect(stagesDue(65)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING']);
    expect(stagesDue(9999).at(-1)).toBe('DELIVERED');
  });
});

describe('basic mode parsing', () => {
  it('reads the sample intents', () => {
    expect(parseRequest('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian')).toMatchObject({ max_price: 300, max_eta_minutes: 30, min_spice: 3, query: undefined });
    expect(parseRequest('order 10 paneer biryanis for the office')).toMatchObject({ quantity: 10, query: 'paneer biryani' });
    expect(parseRequest('chicken biryani for two')).toMatchObject({ quantity: 2, query: 'chicken biryani' });
    expect(parseRequest('a dessert under 150')).toMatchObject({ cuisine: 'Desserts', max_price: 150, quantity: 1 });
  });
});

it('names the maker and the host of a model, and never guesses', () => {
  expect(modelLabel('groq/openai/gpt-oss-20b')).toMatch(/OpenAI.*Groq/);
  expect(modelLabel('custom/x')).toBe('custom/x');
});
