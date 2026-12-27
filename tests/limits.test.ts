import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DIETS, dishHasAllergen, TRACKED_ALLERGENS } from '../lib/domain';
import { readChat, statedConstraints } from '../lib/limits';

/** Messages split by " / ", then the diet and the allergens that hold after the last one. */
const SAID: [string, string, string][] = [
  // one unknown word in a list must not hide the food next to it
  ["i don't eat meat, eggs or dairy", 'veg', 'dairy,egg'], ["no onions or nuts please", '', 'peanut,tree_nut'], ["no onion no garlic no dairy", '', 'dairy'], ["i avoid sugar, gluten and dairy", '', 'dairy,gluten'], ["i can't have spicy food or dairy", '', 'dairy'], ["no garlic, egg or soy", '', 'egg,soy'], ["no chicken, paneer please", '', ''], ["no rice, egg curry please", '', ''],
  ["no chicken, eggs or nuts", '', 'egg,peanut,tree_nut'], ["can't eat red meat, prawns or crab", '', 'red meat,shellfish'], ["no onion please", '', ''],
  // a question, a doubt or a "not" lifts nothing
  ["i am allergic to dairy / i don't think dairy is ok for me", '', 'dairy'], ["i am allergic to egg / can i eat eggs in brownies?", '', 'egg'], ["i am allergic to dairy / so dairy is fine in rasmalai right?", '', 'dairy'], ["i am allergic to dairy / who said dairy is fine", '', 'dairy'], ["i am allergic to egg / egg is ok if baked", '', 'egg'], ["i am vegetarian / can i eat chicken here?", 'veg', ''], ["i am allergic to dairy / dairy is fine right", '', 'dairy'], ["i am allergic to dairy / dairy is not fine", '', 'dairy'], ["i am allergic to dairy / dairy is never ok", '', 'dairy'], ["i am allergic to nuts / nuts are fine? no way", '', 'peanut,tree_nut'],
  ["i am allergic to dairy / can dairy be ok", '', 'dairy'], ["i am allergic to dairy / do i look like i can eat dairy", '', 'dairy'], ["i am allergic to dairy / wish i could eat dairy", '', 'dairy'], ["i am allergic to dairy / i thought dairy is fine but it hurt me", '', 'dairy'], ["i am allergic to egg / i can eat eggs but only a little", '', 'egg'], ["i am allergic to egg / the restaurant thinks egg is fine", '', 'egg'],
  // "not jain" keeps the vegetarian part
  ["i am vegetarian / i'm not jain", 'veg', ''], ["i am vegetarian / i'm not vegan", 'veg', ''], ["i am vegan / i'm not vegan, just vegetarian", 'veg', ''], ["i am jain / i am not jain, just veg", 'veg', ''], ["i am vegetarian / i am not vegetarian", '', ''],
  // whose diet it is
  ["sorry we all are vegetarian", 'veg', ''], ["hum log veg hai", 'veg', ''], ["my wife and i are vegetarian", 'veg', ''], ["hum dono veg hai", 'veg', ''], ["we both are vegetarian", 'veg', ''], ["i have been vegetarian since birth", 'veg', ''], ["i m veg", 'veg', ''], ["me and my wife are vegetarian", 'veg', ''], ["everyone here is vegetarian", 'veg', ''], ["we are a vegetarian family", 'veg', ''], ["i turned vegetarian last year", 'veg', ''], ["my friend is vegetarian, so am i", 'veg', ''], ["main pure veg hu", 'veg', ''], ["mai veg hu", 'veg', ''], ["ghar pe sab veg hai", 'veg', ''], ["meri wife veg hai", '', ''], ["my wife is veg and i eat everything", '', ''], ["sneha is vegetarian", '', ''], ["i want to order for my friend who is vegetarian", '', ''],
  // whose allergy it is
  ["my son is allergic to nuts / i can eat nuts", '', 'peanut,tree_nut'], ["my friend is allergic to nuts / i eat nuts", '', 'peanut,tree_nut'], ["i am allergic to egg / egg is fine for the others", '', 'egg'], ["i am allergic to dairy / dairy is fine, just not for me", '', 'dairy'], ["i am allergic to dairy / dairy is fine for everyone else", '', 'dairy'], ["i am ordering for my son, he is allergic to nuts / i can eat nuts", '', 'peanut,tree_nut'], ["my son is allergic to nuts / nuts are fine for the rest of us", '', ''], ["my son and i are allergic to egg / egg is fine for the rest", '', 'egg'], ["my son and i are allergic to egg / i can eat egg now", '', 'egg'], ["my son is allergic to egg / egg is fine for everyone now", '', ''], ["i am allergic to dairy / dairy is fine now", '', ''], ["i am allergic to dairy / actually dairy is ok", '', ''], ["i am allergic to dairy / i can have dairy", '', ''], ["i am allergic to dairy / ok dairy chalega", '', ''], ["i am allergic to dairy / dairy is fine for me, not for my son", '', 'dairy'],
  // said without the word allergy
  ["i'm not allergic to egg but my son is", '', 'egg'], ["i'll die if i eat peanuts", '', 'peanut'], ["my son will die if he eats nuts", '', 'peanut,tree_nut'], ["does it have dairy? i can't have that", '', 'dairy'], ["does it have egg? / she can't eat that", '', 'egg'], ["dairy is really bad for me", '', 'dairy'], ["i would die for a paneer roll", '', ''], ["is there egg in it? he can't have it", '', 'egg'],
  // a veg-only wish ends when a meat dish is ordered, not when it is mentioned
  ["pure veg only / does the biryani have chicken?", 'veg', ''], ["pure veg only / remove the chicken roll", 'veg', ''], ["pure veg only / why is there chicken in my cart", 'veg', ''], ["pure veg only / actually add 1 chicken biryani", '', ''], ["main non veg nahi khata", 'veg', ''], ["main non veg nahi khata / 1 chicken roll", 'veg', ''], ["i don't eat meat / no chicken please", 'veg', ''],
  // guests are not a kitchen
  ["my in-laws are here, they don't have egg", '', ''], ["please don't forget gluten free", '', 'gluten'], ["my friends are coming over. they don't eat nuts", '', 'peanut,tree_nut'], ["they don't have egg fried rice?", '', ''],
  // eggs
  ["i am vegetarian / hum anda khate nahi", 'veg', 'egg'], ["i am vegetarian / can i eat egg here?", 'veg', ''], ["i am vegetarian / i eat eggs", 'eggetarian', ''], ["i am vegetarian but i eat eggs", 'eggetarian', ''], ["i am vegetarian, egg is fine", 'eggetarian', ''],
];

describe('adding a limit is loose, taking one away is strict', () => {
  it.each(SAID)('%s', (said, diet, allergens) => {
    const c = readChat(said.split(' / '));
    expect([c.diet ?? '', [...c.allergens].sort().join()]).toEqual([diet, allergens]);
  });

  it('lifts a limit with the words Genie itself suggests', () => {
    for (const a of [...TRACKED_ALLERGENS, 'fish', 'potato']) {
      const name = a.replace('_', ' ');
      expect(readChat([`i am allergic to ${name}`]).allergens, name).toContain(a);
      expect(readChat([`i am allergic to ${name}`, `${name} is fine`]).allergens, name).toEqual([]);
      expect(readChat([`my son is allergic to ${name}`, `${name} is fine for the rest of us`]).allergens, name).toEqual([]);
    }
    expect(readChat(['my son is allergic to nuts', 'peanut and tree nut are fine for the rest of us']).allergens).toEqual([]);
  });

  it('says which limit still holds after a sentence that only sounds like an all-clear', () => {
    expect(readChat(['i am allergic to dairy', 'dairy is fine for my husband']).held).toEqual(['dairy']);
    expect(readChat(['i am allergic to dairy', 'dairy is fine now']).held).toEqual([]);
  });

  it('blocks foods that no menu labels by the name of the dish', () => {
    const blocks = (allergen: string, name: string) => dishHasAllergen({ name, allergens: [] }, allergen);
    for (const [allergen, name] of [['potato', 'Aloo Paratha'], ['potato', 'Masala Dosa'], ['chickpea', 'Chole Bhature'], ['lentil', 'Dal Makhani'], ['lentil', 'Idli Sambar'], ['mutton', 'Rogan Josh'], ['red meat', 'Mutton Biryani']]) expect(blocks(allergen, name), `${allergen} in ${name}`).toBe(true);
    for (const [allergen, name] of [['potato', 'Jeera Rice'], ['chickpea', 'Fish Fry'], ['lentil', 'Veg Manchurian'], ['mutton', 'Butter Chicken']]) expect(blocks(allergen, name), `${allergen} in ${name}`).toBe(false);
  });

  // 192 short chats, made up and labelled by AI agents that never saw this code. A second agent checked the labels, with the first labels in view.
  // The rules were later fixed on all of them, so this guards against going back. It is not a score for new sentences.
  it('misses no limit in the labelled chats', () => {
    const chats: { turns: string[]; avoid: string[]; diet: string }[] = JSON.parse(readFileSync(new URL('./limits-set.json', import.meta.url), 'utf8'));
    const strict = (diet: string) => ['any', 'eggetarian', 'veg', 'jain'].indexOf(diet);
    const missed = chats.filter(({ turns, avoid, diet }) => {
      const c = readChat(turns);
      const got = strict(c.diet && c.diet !== DIETS[0] ? c.diet : 'any');
      const covered = (a: string) => c.allergens.includes(a) || (a === 'egg' && got >= 2) || (/fish/.test(a) && got >= 1);
      return got < strict(diet) || !avoid.every(covered);
    });
    expect(missed.map((m) => m.turns.join(' / '))).toEqual([]);
    expect(chats.length).toBe(192);
  });

  it('reads a long message quickly', () => {
    const started = performance.now();
    for (const part of ['my son and i ', 'no nuts for my son, ', 'dairy is fine and ', 'all of that is out ', 'veg hai ', 'he is ']) statedConstraints([part.repeat(600).slice(0, 4000)]);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
