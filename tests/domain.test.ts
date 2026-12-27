import { modelLabel } from '../lib/model-label';
import { describe, expect, it } from 'vitest';
import dishes from '../data/dishes.json';
import restaurants from '../data/restaurants.json';
import { parseRequest } from '../lib/basic';
import {
  cleanUntrusted, dietAllows, dishHasAllergen, dishProblems, isAffirmative, normalizeAllergens, stagesDue, statedConstraints, tighten, travelMinutes, type Dish,
} from '../lib/domain';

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
  it('accepts only a clear yes', () => {
    for (const t of ['yes', 'Yes!', 'haan kar do', 'ok place it', 'go ahead', 'yes please', 'confirm', 'theek hai', 'yes, go ahead and place the order please', 'ok 👍', 'haan ji order kar do', 'yes that’s fine', 'sounds good']) expect(isAffirmative(t), t).toBe(true);
    for (const t of ['yes but make it two', 'no', "don't place it", 'yes?', 'wait', 'nahi', 'yes, add a dosa', 'something nice', 'okay remove the dal', '', 'ok never mind', 'okay what is the total', 'ok hold on, let me think', 'should I place the order', 'sure later', 'order', 'thanks']) expect(isAffirmative(t), t).toBe(false);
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
    expect(parseRequest('order 10 paneer biryanis for the office')).toMatchObject({ quantity: 10, query: 'paneer biryanis' });
    expect(parseRequest('chicken biryani for two')).toMatchObject({ quantity: 2, query: 'chicken biryani' });
    expect(parseRequest('a dessert under 150')).toMatchObject({ cuisine: 'Desserts', max_price: 150, quantity: 1 });
  });
});

it('names the maker and the host of a model, and never guesses', () => {
  expect(modelLabel('groq/openai/gpt-oss-20b')).toMatch(/OpenAI.*Groq/);
  expect(modelLabel('custom/x')).toBe('custom/x');
});
