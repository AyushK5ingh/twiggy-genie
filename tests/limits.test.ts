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

  it('reads a diet of the whole group, and a note that somebody left', () => {
    const T = (chat: string, want: string) => { const c = readChat(chat.split(' / ')); expect(`${c.diet ?? 'any'}|${[...c.allergens].sort().join(',')}`, chat).toBe(want); };
    for (const t of ['my whole team is vegetarian', 'the whole group of us is veg', 'hum sab veg hai']) T(t, 'veg|');
    for (const t of ['both families are jain btw', 'jain h hum, 4 thali', 'dono jain hain', 'hum 4 log jain h']) T(t, 'jain|');
    for (const t of ['my whole team is vegetarian except me', 'one person in the whole team is jain', '2 log jain hai', 'my whole family is jain but i eat chicken']) T(t, 'any|');
    T('his mother has left a note on the fridge, no milk no curd, he gets cramps', 'any|dairy');
    T('priya cant have nuts / priya has left', 'any|');
    T('maa ko machhli allergy, 3 log khayenge', 'any|fish');
    for (const t of ['my ex was allergic to literally everything', 'my son is allergic to certain foods']) T(t, 'any|');
  });

  // Found by a review of these rules. Each line is: the chat, then diet | allergies | the ones of somebody else | diet for new dishes only.
  it('reads the sentences that a review got wrong answers for', () => {
    const T = (chat: string, want: string) => {
      const c = readChat(chat.split(' / '));
      expect(`${c.diet ?? 'any'}|${[...c.allergens].sort().join(',')}|${[...c.others].sort().join(',')}|${c.picks.diet ?? ''}`, chat).toBe(want);
    };
    for (const x of ['severely', 'highly', 'very', 'extremely', 'super', 'deathly', 'badly', 'slightly', 'seriously', 'terribly', 'quite']) { T(`i am ${x} allergic to dairy`, 'any|dairy||')
    T(`neha is ${x} allergic to dairy`, 'any|dairy|dairy|'); }
    T('emily is allergic to dairy', 'any|dairy|dairy|')
    T("i'm super duper allergic to dairy", 'any|dairy||');
    T('i am severely allergic to dairy / dairy is fine for the rest of us', 'any|dairy||')
    T('i am severely allergic to dairy / my friend bailed, just me now', 'any|dairy||');
    T('i am allergic to shell fish', 'any|shellfish||');
    for (const x of ['i eat dairy and i get sick', 'i eat dairy, i die', "i can eat dairy, i'd be in hospital", 'i eat dairy so i can throw up', 'dairy is ok. i will just take my epipen', 'for my husband, dairy is fine', 'the second dish is for my son, dairy is okay', 'dairy is fine for everyone. i mean everyone else', 'one order for my friend, no allergies here', 'dairy is fine. just kidding', 'yeah right, dairy is fine', 'my husband is easy: dairy is fine', 'my son is not allergic, dairy is fine', 'dairy is fine. for my husband', 'dairy is fine for everyone, i will have something else', 'dairy is fine for all, excluding me', 'waiter: dairy is fine', 'imagine: dairy is fine', 'dairy is fine for me. not really', 'mere husband ke liye, dairy chalega']) T(`i am allergic to dairy / ${x}`, 'any|dairy||');
    T('i am allergic to dairy / dairy is fine', 'any|||')
    T('i am allergic to dairy / ok dairy is fine for everyone now', 'any|||')
    T('i eat dairy and i get sick', 'any|dairy||');
    for (const x of ["my wife can't make it, so just me. and my son", 'my wife is not joining, only me, and my son', "my wife isn't coming. it's just me, my son", 'my wife is not eating, so just me and then my son', "my wife can't make it"]) T(`my son is allergic to dairy / ${x}`, 'any|dairy|dairy|');
    T('my son is allergic to dairy / my son is not coming', 'any|||')
    T("priya can't have milk stuff but she just bailed on us", 'any|||')
    T("priya can't have milk stuff / she just bailed on us", 'any|||')
    T("Neha can't have peanuts, Rohit can't have egg / Neha just cancelled, she's gone home, so only Rohit and me now", 'any|egg|egg|');
    T('my son is allergic to dairy / is my son not coming?', 'any|dairy|dairy|')
    T('my friend is allergic to dairy / my friend bailed, just me now', 'any|||');
    T("i am vegan / if i'm not vegan what can i eat?", 'veg|dairy,egg||')
    T("i am vegan / why do you think i'm not vegan", 'veg|dairy,egg||')
    T("i am jain / are you saying i'm not jain?", 'jain|||')
    T('i am jain / sorry, i am not jain, just vegetarian', 'veg|||')
    T('i am vegan / i am not vegan, just vegetarian', 'veg|||');
    for (const x of ["i don't do dairy", "i'm not supposed to eat dairy", 'i break out in hives with dairy', 'i have an allergy with dairy', '1 rava upma w/o dairy please', 'i swell up with dairy', 'i vomit with dairy', 'i get sick with dairy', 'dairy makes me puke', "i shouldn't be eating dairy", 'dairy is banned for me', 'doctor asked me not to eat dairy', 'i am allergic 2 dairy', 'dairy? never', 'last time i ate dairy i went to the hospital']) T(x, 'any|dairy||');
    for (const x of ['vegeterian', 'vegitarian', 'vegetarain', 'vegetrian', 'veggie']) T(`i am ${x}`, 'veg|||')
    T('we r veg', 'veg|||')
    T('100% veg', 'veg|||')
    T('i am 100% veg', 'veg|||')
    T('i am plant based', 'veg|dairy,egg||')
    T('i am eggatarian', 'eggetarian|||');
    T('i am allergic to urad dal', 'any|urad dal||')
    T('i am allergic to rice and dairy', 'any|dairy,rice||')
    T('i am allergic to jackfruit and rajma', 'any|jackfruit,rajma||')
    T('i am allergic to rice', 'any|rice||')
    T('i am allergic to dairy and love spice', 'any|dairy||');
    T('my friend is vegetarian / 1 butter chicken for me', 'any|||')
    T('my friend is vegetarian / 1 butter chicken for me / and something spicy for her', 'any|||veg');
    for (const x of ['one of us is vegetarian', 'some of us are vegetarian, some eat meat', 'everyone is veg except me', "my girlfriend's family is vegetarian but it's just us tonight", 'half of us are vegetarian', 'my family is veg, i am not', 'sab veg hai mere alawa']) T(x, 'any|||veg');
    for (const x of ['why is there no paneer?', 'no paneer dishes?', "i can't eat paneer every day", "i don't need gluten free", "i don't want eggless", 'i am itching for prawns', 'no fish or prawns on the menu?', 'you have no fish', 'not gluten free', "doesn't need to be egg free", 'no eggless please']) T(x, 'any|||');
    T('i am vegetarian / forget the veg thing', 'any|||')
    T('i am vegetarian / i want non veg', 'any|||')
    T('my family is vegetarian', 'veg|||')
    T('we are both veg', 'veg|||')
    T('i am vegetarian / i eat eggs', 'eggetarian|||');
  });

  it('starts from the limits that were saved with the cart', () => {
    const saved = { allergens: ['dairy', 'egg'], theirs: { egg: ['neha'] } };
    expect(readChat(['2 idli'], '', saved)).toMatchObject({ allergens: ['dairy', 'egg'], others: ['egg'] });
    expect(readChat(['neha is not coming'], '', saved)).toMatchObject({ allergens: ['dairy'], fine: { allergens: ['egg'] } });
    expect(readChat(['dairy is fine now'], '', saved)).toMatchObject({ allergens: ['egg'], fine: { allergens: ['dairy'] } });
    expect(readChat(['i am not jain, just vegetarian'], '', { diet: 'jain' }).fine.diet).toBe('veg');
    expect(readChat(['i eat eggs'], '', { diet: 'veg' }).fine.diet).toBe('eggetarian');
  });
});
