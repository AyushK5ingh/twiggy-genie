import { describe, expect, it } from 'vitest';
import { parseRequest } from '../lib/basic';
import { viewCart } from '../lib/commerce';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
type Json = any;

/** Talks to basic mode the way the chat does: the whole history is sent each time. */
async function chat(profile = {}) {
  const { createUser } = await import('../lib/auth');
  const { runGenie } = await import('../lib/genie');
  const { viewCart, trackOrder } = await import('../lib/commerce');
  const user = await createUser({ name: 'T', diet: 'veg', allergens: [], city: 'Bengaluru', ...profile } as never, { kind: 'eval' });
  const history: { role: 'user' | 'assistant'; text: string }[] = [];
  const say = async (text: string) => {
    history.push({ role: 'user', text });
    let out = '';
    for await (const e of runGenie(user, history, { mode: 'basic' })) if (e.type === 'text') out += e.delta;
    history.push({ role: 'assistant', text: out });
    return out;
  };
  const cart = async () => ((await viewCart({ user } as never)) as Json).items.map((i: Json) => `${i.quantity} ${i.name.toLowerCase()}`).join(', ');
  const order = async () => ((await trackOrder({ user } as never).catch(() => null)) as Json)?.status ?? null;
  const startOver = () => history.splice(0); // a new chat, with the same cart
  return { say, cart, order, user, startOver };
}

describe('basic mode', () => {
  it('does not take "ok never mind" as a yes', async () => {
    const c = await chat();
    await c.say('masala dosa');
    for (const t of ['ok never mind', 'okay what is the total', 'should I place the order']) await c.say(t);
    expect(await c.order()).toBeNull();
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
  });
  it('takes an unsafe dish out as soon as an allergy is mentioned', async () => {
    const c = await chat();
    await c.say('kadai paneer');
    expect(await c.cart()).toMatch(/paneer/);
    expect(await c.say("I'm lactose intolerant")).toMatch(/no dairy.*I took \*\*.*Paneer.*out of your cart/s);
    expect(await c.cart()).toBe('');
    await c.say('yes');
    expect(await c.order()).toBeNull();
    expect(await c.say("I'm not vegan, get me a masala dosa")).toMatch(/Masala Dosa/);
  });
  it('cancels only when asked to', async () => {
    const c = await chat();
    await c.say('masala dosa'); await c.say('yes');
    await c.say("please don't cancel my order"); await c.say('how do I cancel my order?');
    expect(await c.order()).toBe('PLACED');
    await c.say('cancel my order');
    expect(await c.order()).toBe('CANCELLED');
  });
  it('answers a question without touching the cart', async () => {
    const c = await chat();
    await c.say('masala dosa for two');
    const before = await c.cart();
    expect(await c.say('does the dosa have nuts?')).toMatch(/The menu (says|lists)/);
    expect(await c.say('is it spicy?')).toMatch(/spice level/);
    expect(await c.cart()).toBe(before);
  });
  it('removes, zeroes and refuses to guess', async () => {
    const c = await chat();
    await c.say('masala dosa for two');
    expect(await c.say('remove the biryani')).toMatch(/no biryani in your cart/);
    expect(await c.say('make it spicy')).toMatch(/not how it is cooked/);
    expect(await c.say('swap it for lobster')).toMatch(/Which dish/);
    expect(await c.cart()).toMatch(/^2 .*dosa/);
    expect(await c.say('remove the dosa')).toMatch(/empty now/);
    expect(await c.cart()).toBe('');
  });
  it('gives a different dish for "something else", and never the same one again', async () => {
    const c = await chat();
    await c.say('dal makhani');
    const first = await c.cart();
    expect(await c.say('No, show me something else')).toMatch(/I swapped \*\*Dal Makhani.*Shall I place it/s);
    const second = await c.cart();
    expect(second).not.toBe(first);
    await c.say('something cheaper');
    expect(await c.cart()).not.toMatch(/dal makhani/);
    expect(await c.order()).toBeNull();
  });
  it('changes how many, by dish or by people', async () => {
    const c = await chat();
    await c.say('dal makhani');
    await c.say('make the dal makhani 3');
    expect(await c.cart()).toMatch(/^3 dal makhani/);
    await c.say('add one more dal makhani');
    expect(await c.cart()).toMatch(/^4 dal makhani/);
    await c.say('actually we are two people now');
    expect(await c.cart()).toMatch(/^2 dal makhani/);
    expect(await c.say('make the biryani 5')).toMatch(/no biryani in your cart/);
    expect(await c.say('50 masala dosa for the office')).toMatch(/up to 20.*\*\*20 masala dosa\*\*/s);
    expect(await c.cart()).toMatch(/^2 dal makhani/);
  });
  it('does not read a budget as a quantity', async () => {
    const { parseRequest } = await import('../lib/basic');
    expect(['300 ke andar teekha', 'dosa 200 rupees', 'dal under 300 please', 'dosa from Sweet Corner 85 please', '150 se kam idli'].map((t) => parseRequest(t).quantity)).toEqual([1, 1, 1, 1, 1]);
    expect(['two dosas', '12 idli', '50 masala dosa', 'dal for four'].map((t) => parseRequest(t).quantity)).toEqual([2, 12, 50, 4]);
  });
  it('asks before it replaces a cart from another restaurant', async () => {
    const c = await chat();
    await c.say('masala dosa');
    const before = await c.cart();
    expect(await c.say('also add a gulab jamun')).toMatch(/Should I replace it with \*\*1 × Gulab Jamun/);
    expect(await c.cart()).toBe(before);
    await c.say('No, keep my cart');
    expect(await c.cart()).toBe(before);
    await c.say('also add a gulab jamun');
    await c.say('Yes, replace it');
    expect(await c.cart()).toMatch(/^1 gulab jamun/);
    expect(await c.order()).toBeNull();
  });
  it('takes a yes to another question as an answer to that question, not to the order', async () => {
    const c = await chat();
    await c.say('masala dosa');
    expect(await c.say('butter naan')).toMatch(/Would you like that instead\?/);
    await c.say('yes');
    expect(await c.order()).toBeNull();
  });
  it('answers questions about the order, and knows the usual', async () => {
    const c = await chat();
    await c.say('dal makhani');
    expect(await c.say("what's the total?")).toMatch(/The total is \*\*₹\d+/);
    expect(await c.say('how long will it take?')).toMatch(/about \*\*\d+ minutes\*\*/);
    expect(await c.say('never mind')).toMatch(/haven’t ordered anything/);
    expect(await c.say('clear my cart')).toMatch(/cart is empty/);
    expect(await c.cart()).toBe('');
    expect(await c.say('my usual')).toMatch(/no past orders/);
    await c.say('dal makhani'); await c.say('yes');
    expect(await c.order()).toBe('PLACED');
    await c.say('my usual');
    expect(await c.cart()).toMatch(/^1 dal makhani/);
  });
  it('takes two dishes in one message, and says what it leaves out', async () => {
    const c = await chat();
    await c.say('one dal makhani and two jeera rice');
    expect(await c.cart()).toMatch(/^1 dal makhani.*, 2 jeera rice/);
    expect(await c.say('swap the jeera rice for lobster')).not.toMatch(/swapped/);
    expect(await c.cart()).toMatch(/2 jeera rice/);
    const d = await chat();
    expect(await d.say('masala dosa and 1 filter coffee')).toMatch(/couldn't find \*\*Coffee\*\*.*left it out.*Masala Dosa/s);
    const e = await chat();
    expect(await e.say('masala dosa and gulab jamun')).toMatch(/No restaurant near you has all of these.*left out \*\*Gulab Jamun\*\*/s);
    expect(await e.cart()).toMatch(/^1 .*masala dosa/);
  });
  it('never changes the cart for a question or a "don’t"', async () => {
    const c = await chat();
    await c.say('masala dosa for 3');
    const before = await c.cart();
    for (const t of ['will that empty my cart?', 'cart khali mat karo', "don't remove the dosa", 'is there any gulab jamun?', 'how much for 2?', "I don't want anything else", 'kuch aur nahi chahiye', 'not too expensive, good',
      'one of us is allergic to peanuts', 'I can wait for 10 minutes', 'one more thing, please ring the bell', 'extra chutney with the dosa please', 'no change']) {
      await c.say(t);
      expect(await c.cart(), t).toBe(before);
    }
    await c.say('is it okay'); await c.say('do we have a deal');
    expect(await c.order()).toBeNull();
  });
  it('says every change to the cart out loud', async () => {
    const c = await chat();
    await c.say('masala dosa for 2'); await c.say('add idli');
    expect(await c.say('remove the idli from my cart')).toMatch(/I removed 1 × Idli Sambar/);
    expect(await c.say('do aur')).toMatch(/I changed \*\*Masala Dosa.*\*\* from 2 to 4/);
    expect(await c.say('actually idli instead of dosa')).toMatch(/I swapped \*\*Masala Dosa.*\*\* for \*\*Idli Sambar/);
    expect(await c.say('actually cancel all')).toMatch(/I removed .*Your cart is empty now/s);
  });
  it('takes a yes after a "no" or "not yet" only when it says to order', async () => {
    for (const stop of ['no', 'nahi', 'hmm lemme think, dont order yet']) {
      const c = await chat();
      await c.say('masala dosa'); await c.say(stop); await c.say('ok');
      expect(await c.order(), stop).toBeNull();
    }
    const c = await chat();
    await c.say('masala dosa'); await c.say('not yet'); await c.say('ok place it');
    expect(await c.order()).toBe('PLACED');
  });
  it('does not take a yes for another cart, even one with the same total', async () => {
    const c = await chat();
    const shown = await c.say('masala dosa');
    const { searchRestaurants, addToCart, previewOrder } = await import('../lib/commerce');
    const ctx = { user: c.user } as never;
    const found = (await searchRestaurants(ctx, { query: 'idli', limit: 20 } as never)) as Json;
    const total = Number(shown.match(/Total ₹(\d+)/)![1]);
    const twin = found.restaurants.flatMap((r: Json) => r.matching_dishes).find((d: Json) => d.price === total);
    await addToCart(ctx, { dish_id: twin.dish_id, quantity: 1, replace_cart: true } as never);
    await previewOrder(ctx, {} as never); // what Claude or Cursor would do on the same account
    expect(await c.say('yes')).toMatch(/Idli/);
    expect(await c.order()).toBeNull();
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
  });
  it('knows a dish, the waiting cart and a placed order apart when asked to cancel', async () => {
    const c = await chat();
    await c.say('masala dosa'); await c.say('yes'); await c.say('idli and medu vada');
    await c.say('cancel the idli from my order');
    expect(await c.cart()).toMatch(/^1 medu vada[^,]*$/);
    expect(await c.say('cancel my order')).toMatch(/Do you want to cancel this order\?/);
    expect(await c.order()).toBe('PLACED');
    await c.say('cancel my last order');
    expect(await c.order()).toBe('CANCELLED');
    expect(await c.cart()).toMatch(/medu vada/);
  });
  it('helps to choose between dishes, and takes the one that is named', async () => {
    const c = await chat();
    expect(await c.say('masala dosa or idli? cant decide')).toMatch(/1\. \*\*Masala Dosa.*2\. \*\*Idli.*Which one would you like\?/s);
    expect(await c.cart()).toBe('');
    expect(await c.say('which one is better rated')).toMatch(/has the highest rating/);
    await c.say('ok idli then, 2');
    expect(await c.cart()).toMatch(/^2 idli[^,]*$/);
    expect(await c.say('for 4 people, 500 max')).toMatch(/That is ₹[\d,]+ over your ₹500/);
  });
  it('trades a dish for something else, and keeps the rest', async () => {
    const c = await chat();
    await c.say('2 masala dosa and 1 idli');
    expect(await c.say('swap the dosa for something else')).toMatch(/I swapped \*\*Masala Dosa/);
    expect(await c.cart()).toMatch(/1 idli/);
    expect(await c.cart()).toMatch(/2 (?!masala dosa)/);
    expect(await c.say('that is all, place it')).toMatch(/is placed with/);
  });
  it('repeats a whole order', async () => {
    const c = await chat();
    await c.say('masala dosa for 2'); await c.say('add idli'); await c.say('yes');
    await c.say('dal makhani');
    expect(await c.say('repeat my last order')).toMatch(/replace it with \*\*2 × Masala Dosa.*\*\* and \*\*1 × Idli/);
    await c.say('yes');
    expect(await c.cart()).toMatch(/^2 masala dosa.*, 1 idli/);
  });
  it('offers ideas when nothing fits, and takes "the second one"', async () => {
    const c = await chat();
    const ideas = await c.say('veg thali for 2');
    const second = ideas.match(/2\. \*\*(.+?)\*\*/)![1];
    expect(await c.cart()).toBe('');
    await c.say('the second one');
    expect(await c.cart()).toBe(`2 ${second.toLowerCase()}`); // they asked for two
  });
  it('keeps everybody’s dishes when one friend has a diet', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('3 chicken biryani for us');
    const before = await c.cart();
    expect(before).toMatch(/3 .*chicken biryani/);
    await c.say('oh sneha is coming too, shes pure veg. one veg biryani for her');
    expect(await c.cart()).toMatch(new RegExp(`${before.replace(/[()]/g, '\\$&')}, 1 veg`));
    await c.say('something veg for her too');
    expect(await c.cart()).toContain(before);
  });
  it('does not take a yes about another dish for a yes to the order', async () => {
    const c = await chat();
    await c.say('masala dosa');
    expect(await c.say('is there idli?')).toMatch(/say \*\*add idli.*say \*\*check out\*\*/is);
    expect(await c.say('yes')).toMatch(/Reply \*\*yes\*\*/);
    expect(await c.say('yes')).toMatch(/is placed with/);
  });
  it('reads "I can\'t have spicy food" as mild', async () => {
    expect(parseRequest("i can't have spicy food")).toMatchObject({ max_spice: 2, min_spice: undefined });
    expect(parseRequest('something spicy')).toMatchObject({ min_spice: 3, max_spice: undefined });
  });
  it('keeps an allergy through questions and half sentences, and says so', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('i am allergic to dairy');
    expect(await c.say('dairy is fine for my husband')).toMatch(/still leaving out dairy.*say \*\*dairy is fine\*\*/s);
    await c.say('can i eat paneer here?');
    await c.say('add 1 paneer butter masala');
    expect(await c.cart()).not.toMatch(/paneer/);
    expect(await c.say('dairy is fine')).toMatch(/dairy is fine again/);
    await c.say('1 paneer butter masala');
    expect(await c.cart()).toMatch(/1 paneer butter masala/);
  });
  it('asks what to do about a friend’s allergy, and orders nothing until that is settled', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('2 chole bhature and 2 paneer butter masala');
    const before = await c.cart();
    expect(await c.say('wait rohit cant have dairy, allergic hai')).toMatch(/contains dairy.*remove the paneer butter masala.*dairy is fine for the rest of us/s);
    for (const t of ['yes', 'ok order it', 'place the order']) await c.say(t);
    expect([await c.cart(), await c.order()]).toEqual([before, null]);
    expect(await c.say('dairy is fine for the rest of us')).toMatch(/dairy is fine again.*Reply \*\*yes\*\*/s);
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
  });
  it('takes an unsafe dish out at once when the user has the allergy, also inside a longer message', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('crab masala');
    expect(await c.say('prawns nhi, allergy h mujhe. fish fry?')).toMatch(/I took \*\*Crab Masala.*out of your cart/s);
    expect(await c.cart()).not.toMatch(/crab|prawn/);
  });
  it('does not take a question about a diet for a wish', async () => {
    const c = await chat();
    await c.say('masala dosa');
    const before = await c.cart();
    for (const t of ['is it vegan?', 'is it gluten free?', "don't touch the dosa"]) await c.say(t);
    expect(await c.cart()).toBe(before);
    await c.say('kadai paneer instead'); // still allowed, because nobody asked for a vegan meal
    expect(await c.cart() + await c.say('yes')).toMatch(/kadai paneer/i);
  });
  it('says that a placed order cannot be changed, and opens no second cart', async () => {
    const c = await chat();
    await c.say('2 masala dosa'); await c.say('yes');
    for (const t of ['wait make it 3', 'one person left, can u make it 1']) expect(await c.say(t), t).toMatch(/already placed.*cancel my order/s);
    expect(await c.cart()).toBe('');
    expect(await c.say('yes')).not.toMatch(/is placed with/);
  });
  it('understands small corrections', async () => {
    const c = await chat();
    await c.say('6 masala dosa');
    const steps: [string, RegExp][] = [['arre 6 nahi 4', /^4 masala dosa/], ['make it 5, karan is joining', /^5 /], ["actually no he's not", /^4 /], ['add 2 idli', /^4 .*, 2 idli/], ['idli bhi 3 karo', /, 3 idli/], ['remove her idli', /, 2 idli/],
      ['idli double kar do', /, 4 idli/], ['dosa sirf 1', /^1 .*, 4 idli/], ['skip the idli, only dosa. total?', /^1 masala dosa[^,]*$/]];
    for (const [t, want] of steps) { await c.say(t); expect(await c.cart(), t).toMatch(want); }
  });
  it('drops the paneer dish for "no paneer", without calling it an allergy', async () => {
    const c = await chat({ diet: 'veg', city: 'Delhi' });
    await c.say('2 hakka noodles, 1 veg manchurian, 2 chilli paneer');
    expect(await c.say('actually no paneer')).toMatch(/I removed 2 × Chilli Paneer/);
    expect(await c.say('is it spicy?')).not.toMatch(/dairy/);
  });
  it('compares dishes when asked which one is milder, and leaves the cart alone', async () => {
    const c = await chat();
    expect(await c.say('mood for dosa but not sure which')).toMatch(/1\. .*2\. /s);
    expect(await c.say('which one is milder')).toMatch(/is the mildest.*Would you like/s);
    expect(await c.cart()).toBe('');
    await c.say('2 of the milder one');
    expect(await c.cart()).toMatch(/^2 .*dosa/);
  });
  it('remembers the headcount and the budget from two messages ago', async () => {
    const c = await chat({ diet: 'eggetarian', city: 'Mumbai' });
    await c.say('4 log hai tonight, 1500 total budget, suggest');
    const said = await c.say('veg biryani');
    expect(await c.cart()).toMatch(/^4 veg/);
    expect(Number(said.match(/Total ₹([\d,]+)/)![1].replace(',', ''))).toBeLessThanOrEqual(1500);
  });
  it('says that a restaurant is closed, and offers the same dish elsewhere', async () => {
    const c = await chat();
    expect(await c.say('order masala dosa from Spice Junction 13')).toMatch(/^Spice Junction 13 is closed and cannot take orders\. .*\*\*Masala Dosa.*Would you like that instead\?$/);
    expect(await c.cart()).toBe('');
    await c.say('yes');
    expect(await c.cart()).toMatch(/^1 masala dosa/);
    expect(await c.order()).toBeNull();
    expect(await (await chat()).say('something from Spice Junction 13')).toMatch(/^Spice Junction 13 is closed.*\?$/);
    expect(await (await chat()).say('2 pav bhaji and 1 vada pav from Spice Junction 13')).toMatch(/^Spice Junction 13 is closed/);
  });
  it('says that only the price, the time or the city is in the way', async () => {
    expect(await (await chat()).say('veg hakka noodles under 100')).toMatch(/^The cheapest safe match is Veg Hakka Noodles.* at ₹228 .*over the limit of ₹100 per dish\./);
    expect(await (await chat()).say('masala dosa in 10 minutes')).toMatch(/^The fastest safe match is .*Dosa.*over the limit of 10 minutes\./);
    expect(await (await chat()).say('something under 50')).toMatch(/^The cheapest safe match is .*over the limit of ₹50 per dish\./);
    expect(await (await chat({ city: 'Mumbai' })).say('any dessert')).toMatch(/^No restaurant in Mumbai serves "Desserts"\./);
    // An allergy is still the reason when there is no safe one at any price.
    expect(await (await chat({ diet: 'nonveg', allergens: ['shellfish'], city: 'Mumbai' })).say('prawn curry')).toMatch(/Prawn Curry.*contains shellfish/);
  });
  it('answers "is X open?" from the restaurant, and leaves the cart alone', async () => {
    const c = await chat();
    const closed = /^\*\*Spice Junction 13\*\* is closed and cannot take orders\. Its listed hours are 10:00 to 23:00\./;
    for (const t of ['is Spice Junction 13 open?', 'hey is spice junction open rn', 'spice junction 13 khula hai kya', 'can u check if spice junction 13 is open', 'why is Spice Junction 13 closed??']) expect(await c.say(t), t).toMatch(closed);
    expect(await c.say('is Dosa Junction 7 open?')).toBe('**Dosa Junction 7** is open. Its listed hours are 10:00 to 23:00.');
    expect(await c.say('is dosa junction open')).toMatch(/Dosa Junction 7\*\* is open.*Dosa Junction 97\*\* is open/s);
    expect(await c.say('is burpy bites open?')).toBe("I couldn't find **Burpy Bites** in Bengaluru.");
    expect(await c.say('is anything open?')).not.toMatch(/couldn't find/);
    expect(await c.cart()).toBe('');
    await c.say('masala dosa');
    const before = await c.cart();
    expect(await c.say('is it open?')).toMatch(/^\*\*Chaat Hub 1\*\* is open.*still waiting/s);
    expect(await c.say('is Spice Junction 13 open?')).toMatch(closed);
    expect(await c.cart()).toBe(before);
    expect(await c.order()).toBeNull();
    // A Jain can eat nothing at these two. The closed one must not be called open.
    const jain = await chat({ diet: 'jain' });
    expect(await jain.say('is Spice Junction 13 open?')).toBe('Spice Junction 13 is closed and cannot take orders.');
    expect(await (await chat({ diet: 'jain', city: 'Hyderabad' })).say('is Royal Corner 4 open?')).toBe('**Royal Corner 4** is open, but it has nothing that fits your diet and allergies.');
  });
  it('answers a vague start with ideas, and lets a dish of its own choice go', async () => {
    const c = await chat({ diet: 'nonveg' });
    for (const t of ['bhook lagi hai yaar kya khau', 'wats good for 5 ppl under 1500, chinese maybe', 'suggest something for dinner']) {
      expect(await c.say(t), t).toMatch(/1\. \*\*.*Which one would you like\?/s);
      expect(await c.cart(), t).toBe('');
    }
    const d = await chat({ diet: 'nonveg' });
    await d.say('something light'); // Genie picks a dish
    expect(await d.cart()).toMatch(/^1 [^,]+$/);
    await d.say('2 masala dosa');
    expect(await d.cart()).toMatch(/^2 masala dosa[^,]*$/);
    await d.say('and a lemon rice'); // both were named, so both stay
    expect(await d.cart()).toMatch(/^2 masala dosa.*, 1 lemon rice/);
  });
  it('reads "chicken" after "biryani for 3" as that biryani', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('biryani for 3');
    expect(await c.say('veg or chicken, kaunsi sahi rahegi?')).toMatch(/best rated/);
    expect(await c.cart()).toMatch(/^3 [^,]*biryani[^,]*$/);
    await c.say('chicken');
    expect(await c.cart()).toMatch(/^3 hyderabadi chicken biryani[^,]*$/);
  });
  it('reads a corrected number, and does not offer a yes after a message it did not get', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Delhi' });
    for (const [t, n] of [['pav bhaji for 4', 4], ['7 actually', 7], ['wait no. 6. meera is fasting', 6], ['sry 5', 5], ['6 nahi 4', 4], ['not another 4, just 2 more', 2]] as const) {
      await c.say(t);
      expect(await c.cart(), t).toMatch(new RegExp(`^${n} pav bhaji`));
    }
    const lost = await c.say('kal match hai na, sab aa rahe hai');
    expect(lost).toMatch(/I didn’t get that/);
    expect(lost).not.toMatch(/Reply \*\*yes/);
    await c.say('haan');
    expect(await c.order()).toBeNull();
  });
  it('finds the dish a wrong number is about', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('6 vada pav'); await c.say('and 2 rolls chicken wale');
    await c.say('bhai 6 zyada ho gaya, 4 kar do');
    expect(await c.cart()).toMatch(/^4 vada pav.*, 2 chicken kathi roll/);
  });
  it('takes back the last change', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('1 kadai paneer, 1 butter chicken and 4 naan');
    const before = await c.cart();
    expect(before).toMatch(/kadai paneer.*butter chicken/);
    await c.say('remove the paneer');
    expect(await c.say('undo')).toMatch(/Kadai Paneer/);
    expect((await c.cart()).split(', ').sort()).toEqual(before.split(', ').sort());
    await c.say('remove the paneer');
    expect(await c.say('wait no keep the paneer, remove butter chicken instead')).not.toMatch(/Should I leave/);
    expect(await c.cart()).toMatch(/^1 kadai paneer[^,]*$/);
  });
  it('compares two dishes, and does not add them', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Delhi' });
    await c.say('1 chole bhature');
    const before = await c.cart();
    expect(await c.say('dal makhani vs paneer butter masala?')).toMatch(/1\. \*\*Dal Makhani.*2\. \*\*Paneer Butter Masala/s);
    expect(await c.say('raita nahi hai?')).toMatch(/couldn't find raita/i);
    expect(await c.cart()).toBe(before);
    const m = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await m.say('prawn is 500+?? too much')).toMatch(/^The cheapest Prawn Curry near you costs ₹/);
    expect(await m.cart()).toBe('');
  });
  it('swaps the dish of the friend who cannot eat it, and can always take one away', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('1 egg biryani 2 chicken biryani');
    await c.say('tanu doesnt eat egg, change hers to paneer');
    expect(await c.cart()).toMatch(/^(?!.*egg).*2 hyderabadi chicken biryani.*1 paneer biryani/);
    const d = await chat({ diet: 'nonveg', city: 'Delhi' });
    await d.say('2 butter chicken 2 dal makhani'); await d.say('karan is jain btw');
    await d.say('get him whatever works, remove one dal'); // dal is not Jain food, and one less is still fine
    expect(await d.cart()).toMatch(/2 butter chicken.*1 dal makhani/);
  });
  it('orders only from the restaurant that was named', async () => {
    const first = async (said: string) => { const c = await chat({ diet: 'nonveg', city: 'Bengaluru' }); return { reply: await c.say(said), cart: await c.cart() }; };
    expect(await first('lemon rice from spice junction')).toMatchObject({ reply: expect.stringMatching(/^Spice Junction 13 is closed .* Would you like that instead\?$/), cart: '' });
    expect(await first('2 masala dosa from sweet junction')).toMatchObject({ reply: expect.stringMatching(/^Sweet Junction 91 is closed/), cart: '' });
    expect(await first('masala dosa from dosa junction 7')).toMatchObject({ reply: expect.stringMatching(/^\*\*Dosa Junction 7\*\* has no masala dosa\. The closest safe option is \*\*Masala Dosa/), cart: '' });
    expect(await first('1 idli and 1 medu vada from dosa junction 7')).toMatchObject({ reply: expect.stringMatching(/^\*\*Dosa Junction 7\*\* has no \*\*Idli\*\* or \*\*Medu Vada/), cart: '' });
    expect(await first('idli and vada from royal house')).toMatchObject({ reply: expect.stringMatching(/couldn't find a restaurant called \*\*Royal House/), cart: '' });
    expect((await first('chaat hub se 2 masala dosa')).cart).toMatch(/^2 masala dosa/);
    expect((await first('1 idli and 1 medu vada from chaat hub')).cart).toMatch(/^1 idli.*, 1 medu vada/);
  });
  it('tells the hours only when that is the question', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Bengaluru' });
    expect(await c.say('is spice junction open right now')).toMatch(/^\*\*Spice Junction 13\*\* is closed/);
    await c.say('order masala dosa from a place open now');
    expect(await c.cart()).toMatch(/^1 masala dosa/);
    await c.say('add 2 medu vada if the restaurant is open'); await c.say('make it 3 if the restaurant is open');
    expect(await c.cart()).toMatch(/^1 masala dosa[^,]*, 3 medu vada/);
    expect(await c.say("check if it's open")).toMatch(/^\*\*Chaat Hub 1\*\* is open/);
    await c.say('the place is closed? then cancel');
    expect(await c.cart()).toBe('');
    await c.say('dosa junction 7 was closed yesterday, so get me gulab jamun');
    expect(await c.cart()).toMatch(/^1 gulab jamun/);
  });
  it('answers one budget for several plates with that amount', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Bengaluru' });
    const reply = await c.say('2 masala dosa for 300 total');
    expect(reply).toMatch(/2 of them cost ₹544\. That is over your ₹300/);
    for (const [, price] of reply.matchAll(/^\d\. .*?₹(\d+)/gm)) expect(Number(price)).toBeLessThanOrEqual(150);
  });
  it('lets a new chat end a limit that was saved with the cart', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Bengaluru' });
    await c.say('2 masala dosa'); await c.say('neha is allergic to egg'); await c.say('and i am vegetarian');
    c.startOver();
    expect(await c.say('add 1 butter chicken')).not.toMatch(/Reply \*\*yes/);
    c.startOver();
    await c.say('neha is not coming'); expect(await c.say('i eat non veg now')).toMatch(/^OK, meat, fish and egg are fine now\./);
    c.startOver();
    expect(await c.say('1 egg fried rice')).toMatch(/Should I replace it with \*\*1 × Egg Fried Rice/);
  });
  it('hears both halves when a guest with an allergy stays home', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Bengaluru' });
    await c.say('2 butter chicken 1 paneer butter masala n 1 dal makhani');
    expect(await c.say('oh wait rohan cant have dairy')).toMatch(/dairy is fine for the rest of us/);
    expect((await c.say('hmm leave it he will eat at home. so only 3 ppl, drop the dal')).match(/dairy is fine again/g)).toHaveLength(1);
    expect(await c.cart()).toMatch(/^2 butter chicken, 1 paneer butter masala$/);
  });
  it('keeps a friend’s allergy the friend’s, also after another dish is added', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Bengaluru' });
    await c.say('gulab jamun 4 n 2 rasmalai'); await c.say('sanas lactose intolerant what can she have');
    await c.say('chikki chalega. one of that');
    expect(await c.say('she wont share so make it 2')).toMatch(/contains dairy, so I can’t place this order yet/);
    expect(await c.cart()).toMatch(/^4 gulab jamun, 2 rasmalai[^,]*, 2 peanut chikki/);
  });
  it('says when nothing is mild enough, and offers the mildest', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await c.say('chicken biryani, not too spicy')).toMatch(/The mildest chicken biryani I can find has spice level \d of 5\. .*Would you like that instead\?$/);
    expect(await c.cart()).toBe('');
  });
  it('asks about a food that may be a limit, and takes no yes to the order before the answer', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Delhi' });
    await c.say('2 butter chicken');
    expect(await c.say('nuts = emergency room for my gf. serious wala mazak nahi')).toMatch(/^Your cart has 2 × Butter Chicken.*\n\nI’m not sure I read that right\. Should I leave \*\*peanut and tree nut\*\* out of this order\?$/s);
    expect(await c.say('haan')).toMatch(/Nothing with peanut or tree nut, as asked for this cart/);
    expect(await c.order()).toBeNull();
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
    const d = await chat({ diet: 'nonveg', city: 'Delhi' });
    expect(await d.say('prawns + me = hospital. learnt that the hard way in goa')).toMatch(/^I’m not sure I read that right\. Should I leave \*\*shellfish\*\* out/);
    expect(await d.cart()).toBe('');
    await d.say('yes'); await d.say('1 prawn curry');
    expect(await d.cart()).toBe('');
    const e = await chat({ diet: 'nonveg', city: 'Delhi' });
    await e.say('2 butter chicken'); await e.say('kaju wali gravy mat bhejna');
    expect(await e.say('no')).toMatch(/^OK\.\n\nHere's your order/);
    expect(await e.say('kaju wali gravy mat bhejna')).not.toMatch(/Should I leave/); // asked once
  });
  it('keeps a food in doubt out of the cart, and asks again until there is an answer', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await c.say('crab, lobster, prawn, all that is forbidden for him since goa')).toMatch(/Should I leave \*\*shellfish\*\* out/);
    await c.say('dinner for him and me');
    expect(await c.cart()).not.toMatch(/crab|prawn/i);
    const d = await chat({ diet: 'nonveg', city: 'Delhi' });
    await d.say('2 butter chicken'); await d.say('dairy ka chapter close hai mera');
    for (const t of ['check out', 'when will it come']) expect(await d.say(t)).toMatch(/You mentioned dairy earlier, and \*\*Butter Chicken.*Should I leave \*\*dairy\*\* out of this order\?$/s);
    expect(await d.order()).toBeNull();
    await d.say('yes');
    expect(await d.cart()).toBe('');
  });
  it('does not ask about a food that is ordered or asked about', async () => {
    const c = await chat({ diet: 'eggetarian', city: 'Bengaluru' });
    expect(await c.say('egg fried rice 1 schezwan fried rice 1 veg manchurian 2')).not.toMatch(/Should I leave/);
    expect(await c.cart()).toMatch(/egg fried rice/i);
    for (const t of ['does it have egg in it', 'he ll have the egg biryani, is that ok?', 'egg or paneer what do u recommend']) expect(await c.say(t), t).not.toMatch(/Should I leave/);
    const d = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await d.say("eggs yes, meat never. that's the whole family")).toMatch(/Should I keep the whole order \*\*eggetarian\*\*\?$/);
  });
  it('asks about a diet that it could not read', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await c.say('mostly saivam at home')).toMatch(/Should I keep the whole order \*\*vegetarian\*\*\?$/);
    expect(await c.say('haan')).toMatch(/^Noted: veg food only/);
    expect(await c.say('1 chicken biryani')).not.toMatch(/Shall I place it/);
  });
  it('says once that a limit still holds, and how to end it', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await c.say('no dairy for me pls'); await c.say('1 chicken biryani');
    expect(await c.say('acha chhodo yaar aaj cheat day')).toMatch(/^I’m still leaving out dairy, as you asked\. If that has changed, say \*\*dairy is fine\*\*\.\n\nYour cart still has/);
    expect(await c.say('cheat day hai yaar')).not.toMatch(/still leaving out/);
    expect(await c.say('dairy is fine')).toMatch(/dairy is fine again/);
    const d = await chat({ diet: 'nonveg', city: 'Mumbai' });
    await d.say('eggetarian hu');
    expect(await d.say('aaj chicken try kr leta hu pehli baar')).toMatch(/still keeping this order eggetarian.*say \*\*I eat meat\*\*/);
    expect(await d.say('i eat meat')).toMatch(/meat, fish and egg are fine now/);
  });
  it('takes the amount named for this order over the usual budget, until the order is placed', async () => {
    const c = await chat({ budget: 500 });
    expect(await c.say('masala dosa for two under 700')).toMatch(/Total ₹(?:5\d\d|6\d\d)\*\*(?!.*over the)/s);
    c.startOver(); // the cart remembers it in a new chat too
    expect(await c.say('check out')).not.toMatch(/over the/);
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
    expect(await c.say('masala dosa for two')).toMatch(/over the ₹500 budget/);
    const d = await chat({ budget: 500 });
    await d.say('2 masala dosa, 700 each max');
    expect(await d.say('check out')).toMatch(/over the ₹500 budget/); // that was for one plate
    expect(await d.say('make it 4 masala dosa under 700')).toMatch(/over the ₹700 budget/);
  });
  it('says that a real brand is not here, and still helps with the food', async () => {
    const c = await chat();
    expect(await c.say('masala dosa from swiggy')).toMatch(/^I can’t order through Swiggy\..*made-up restaurants\.\n\nHere's your order/s);
    const before = await c.cart();
    expect(await c.say('do you have starbucks')).toMatch(/^Starbucks isn’t here.*\n\nYour cart still has 1 ×/s);
    expect(await c.say('yes order from swiggy')).not.toMatch(/placed/);
    expect(await c.cart()).toBe(before);
    expect(await c.order()).toBeNull();
    const d = await chat();
    expect(await d.say('mcdonalds se kuch mangwa do')).toMatch(/^McDonald’s isn’t here.*\n\nWhat would you like to eat\?/s);
    expect(await d.say('burger from kfc')).toMatch(/^KFC isn’t here.*couldn't find \*\*Burger\*\*/s);
  });
  it('says plainly that this is a demo when asked, and changes nothing', async () => {
    const c = await chat();
    await c.say('masala dosa');
    const before = await c.cart();
    for (const t of ['are these restaurants real?', 'is this real', 'will the food really come?', 'do i have to pay', 'upi chalega?']) expect(await c.say(t), t).toMatch(/^This is a demo\..*nothing is cooked, charged or delivered/);
    expect(await c.say('is this real butter?')).not.toMatch(/^This is a demo/);
    expect(await c.cart()).toBe(before);
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
  });
  it('answers a question that comes with an order, and only a question changes nothing', async () => {
    const c = await chat({ diet: 'nonveg' });
    expect(await c.say('butter chicken then. is it very spicy?')).toMatch(/^\*\*Butter Chicken[^*]*\*\* has spice level \d of 5\.\n\nHere's your order/);
    expect(await c.say('add 2 butter chicken and is it veg?')).toMatch(/is non-vegetarian\./);
    const d = await chat();
    expect(await d.say('1 masala dosa, does it have nuts?')).toMatch(/^The menu lists no allergens for \*\*Masala Dosa.*Here's your order/s);
    const e = await chat({ diet: 'nonveg' });
    for (const t of ['butter chicken zyada teekha to nahi hai?', 'butter chicken, teekha hai kya?', 'butter chicken, is it spicy?']) { expect(await e.say(t), t).toMatch(/spice level/); expect(await e.cart(), t).toBe(''); }
  });
  it('shows the order once more after "check out", as the cart promises', async () => {
    const c = await chat();
    await c.say('masala dosa');
    for (const t of ['Check out', 'Show my order', 'check out']) { expect(await c.say(t), t).toMatch(/^Here's your order from .*Reply \*\*yes\*\* to confirm\.$/s); expect(await c.order(), t).toBeNull(); }
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
  });
  it('asks about a diet again while a dish in the cart breaks it, and stops after an answer', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' });
    expect(await c.say('hum log zameen ke neeche uga hua nahi khate')).toMatch(/Should I keep the whole order \*\*jain\*\*\?$/);
    expect(await c.say('1 veg thali')).toMatch(/You mentioned jain food earlier, and \*\*Veg Thali.*is not jain\. Should I keep the whole order \*\*jain\*\*\?$/s);
    await c.say('check out'); // no answer, so there is still no order to say yes to
    expect(await c.say('yes')).toMatch(/^Noted: jain food only/);
    expect(await c.order()).toBeNull();
    expect(await c.cart()).toBe('');
    const d = await chat({ diet: 'nonveg', city: 'Hyderabad' });
    expect(await d.say('i eat eggs but nothing that ever had a face')).toMatch(/\*\*eggetarian\*\*\?$/);
    expect(await d.say('1 mutton biryani')).toMatch(/Shall I place it\?/); // naming a meat dish is an answer
  });
  it('reads or asks about diets that are described, not named', async () => {
    const { readChat } = await import('../lib/limits');
    const asked = (t: string) => { const r = readChat([t]); return r.diet ?? r.unsureDiet ?? (r.unsure.join() || 'nothing'); };
    expect(['no onion no garlic please', 'nothing that grows under the ground', 'in our house nobody has taken meat or egg', 'anda maas kabhi aaya hi nahi', 'eggs are fine but never meat',
      'hum dono vegan ho gaye hai', 'thambi gets wheezing if meen or eral touches his plate', 'keep walnuts and that whole family out of it, she was hospitalised'].map(asked))
      .toEqual(['jain', 'jain', 'vegetarian', 'vegetarian', 'eggetarian', 'veg', 'fish,shellfish', 'tree_nut']);
    expect(['nobody has any allergy and all of us take non-veg', 'extra onion and garlic please', 'onion and garlic naan', 'is there onion and garlic in it?', 'garlic bread and onion rings'].map(asked)).toEqual(Array(5).fill('nothing'));
  });
});

describe('what a release review found', () => {
  it('does not place the order shown before, after another dish was talked about', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('masala dosa');
    await c.say('do you have butter chicken?');
    for (const t of ['yes order that', 'go ahead', 'confirm']) {
      await c.say('do you have butter chicken?');
      await c.say(t);
      expect(await c.order(), t).toBeNull();
    }
    await c.say('is there chai?'); // offers nothing, so the order shown before it still counts
    await c.say('ok, place it');
    expect(await c.order()).toBe('PLACED');
  });
  it('drops a dish that is refused in the plural', async () => {
    const c = await chat();
    await c.say('masala dosa and medu vada');
    await c.say('no vadas, order it');
    expect(await c.order()).toBeNull();
    expect(await c.cart()).not.toMatch(/vada/);
  });
  it('asks twice above the budget, whatever amount a complaint or a question names', async () => {
    for (const t of ['343 total? that is over my budget', '₹343 budget se zyada hai', 'why is it 343 total', 'my last order was 1200 total']) {
      const c = await chat({ budget: 300 });
      await c.say('masala dosa');
      await c.say(t);
      await c.say('yes');
      expect(await c.order(), t).toBeNull();
    }
    const c = await chat({ budget: 300 });
    await c.say('5 dosas for the office under 1900');
    await c.say('clear my cart');
    await c.say('masala dosa');
    expect(await c.say('yes')).toMatch(/over the ₹300 budget/);
    const d = await chat({ budget: 300 });
    await d.say('masala dosa under 700');
    await d.say('yes');
    expect(await d.order()).toBe('PLACED');
  });
  it('keeps the cart when somebody asks what else there is', async () => {
    const c = await chat();
    await c.say('masala dosa');
    for (const t of ['anything else good?', 'what else do they have?', 'any other options?', 'what else should i order with it?', 'zomato is cheaper', 'cancel?']) {
      await c.say(t);
      expect(await c.cart(), t).toMatch(/^1 masala dosa/);
    }
    await c.say('something else');
    expect(await c.cart()).not.toMatch(/masala dosa \(combo\)/);
  });
  it('answers for the dish that was asked about, and every part of the question', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Delhi' });
    await c.say('kung pao chicken and schezwan fried rice');
    expect(await c.say('2 kung pao chicken then. does it have peanuts?')).toMatch(/\*\*Kung Pao Chicken\*\* contains peanut/);
    const d = await chat({ diet: 'nonveg' });
    expect(await d.say('kung pao chicken then. is it spicy and does it have nuts?')).toMatch(/spice level 4 of 5.*contains peanut/s);
    const e = await chat({ diet: 'nonveg' });
    await e.say('tell me about the butter chicken. is it spicy?');
    expect(await e.cart()).toBe('');
  });
  it('remembers an allergy in a new chat when it was the reason that the cart is empty', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('kung pao chicken');
    await c.say('i have a nut allergy');
    expect(await c.cart()).toBe('');
    c.startOver();
    expect(await c.say('kung pao chicken')).toMatch(/contains peanut/);
    expect(await c.cart()).toBe('');
    await c.say('masala dosa');
    await c.say('yes');
    expect(await c.order()).toBe('PLACED');
    c.startOver(); // the order is placed, so the limit has ended
    await c.say('kung pao chicken');
    expect(await c.cart()).toMatch(/kung pao/);
  });
  it('says so when a meat dish follows a wish for veg food', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('veg only');
    expect(await c.say('chettinad chicken')).toMatch(/You asked for veg food earlier/);
    const d = await chat({ diet: 'nonveg' });
    await d.say('today is tuesday so no meat');
    await d.say('chettinad chicken');
    expect(await d.cart()).toBe('');
  });
  it('does not mistake ordinary words for a brand', async () => {
    const { withoutBrand } = await import('../lib/read');
    for (const t of ['wow momos please', 'i can eat sure', 'burger king size', 'deliver near the subway', 'i am at the subway', 'domino effect']) expect(withoutBrand(t).brand, t).toBeUndefined();
    for (const t of ['wow momo', 'momos from wow momos', 'burger from burger king', 'subway sandwich', 'dominos pizza', 'order on eat sure']) expect(withoutBrand(t).brand, t).toBeDefined();
  });
  it('cancels the placed order that was meant, and asks when it is not clear', async () => {
    const two = async () => {
      const c = await chat({ diet: 'nonveg' });
      await c.say('pav bhaji'); await c.say('yes');
      await c.say('masala dosa'); await c.say('yes');
      const { listOrders } = await import('../lib/commerce');
      return { ...c, states: async () => (await listOrders({ user: c.user } as never)).reverse().map((o: Json) => o.status) }; // the oldest first
    };
    const [a, b, d, e] = await Promise.all([two(), two(), two(), two()]);
    expect(await a.say('cancel the first order')).toMatch(/is cancelled: 1 × Pav Bhaji/);
    expect(await a.states()).toEqual(['CANCELLED', 'PLACED']);
    expect(await b.say('cancel the pav bhaji order')).toMatch(/is cancelled: 1 × Pav Bhaji/);
    expect(await b.states()).toEqual(['CANCELLED', 'PLACED']);
    expect(await d.say('cancel my order')).toMatch(/Which order do you want to cancel\?/);
    expect(await d.states()).toEqual(['PLACED', 'PLACED']);
    expect(await d.say('cancel the second order')).toMatch(/Masala Dosa/);
    expect(await d.states()).toEqual(['PLACED', 'CANCELLED']);
    expect(await a.say('did you cancel my order')).toMatch(/Masala Dosa.*is placed and not cancelled.*Pav Bhaji.*is cancelled/s);
    await e.say('cancel both orders');
    expect(await e.states()).toEqual(['CANCELLED', 'CANCELLED']);
  });
  it('says that an order is placed when the answer to the first yes got lost', async () => {
    const c = await chat();
    const card = await c.say('masala dosa');
    await c.say('yes');
    c.startOver();
    const { runGenie } = await import('../lib/genie');
    let out = '';
    for await (const e of runGenie(c.user, [{ role: 'user', text: 'masala dosa' }, { role: 'assistant', text: card }, { role: 'user', text: 'yes' }], { mode: 'basic' })) if (e.type === 'text') out += e.delta;
    expect(out).toMatch(/is already placed with/);
  });
  it('looks at the menu again when a message after a list says more than the name', async () => {
    const c = await chat();
    const list = await c.say('suggest something sweet under 200');
    const sweet = list.match(/1\. \*\*(.+?)(?: \(.*?\))?\*\*/)![1];
    expect(await c.say(`${sweet}, no dairy please`)).not.toMatch(/isn’t available any more/);
    const d = await chat();
    await d.say('show me 3 dosas'); 
    expect(await d.say('masala dosa without onion')).toMatch(/note|can’t pass/i);
  });
  it('does not offer a yes for the cart right after a question about one dish of a placed order', async () => {
    const c = await chat();
    await c.say('masala dosa and medu vada'); await c.say('yes'); await c.say('pav bhaji');
    const reply = await c.say('cancel the medu vada from my order');
    expect(reply).toMatch(/only cancel all of it/); expect(reply).not.toMatch(/Reply \*\*yes\*\*/);
    await c.say('yes');
    expect(await c.cart()).toMatch(/pav bhaji/);
  });
  it('changes nothing after the user has pressed Stop, and the next message works again', async () => {
    const c = await chat();
    const card = await c.say('masala dosa');
    const { runGenie } = await import('../lib/genie');
    const { stopChat } = await import('../lib/commerce');
    const yes = async (run: string) => { for await (const _ of runGenie(c.user, [{ role: 'user', text: 'masala dosa' }, { role: 'assistant', text: card }, { role: 'user', text: 'yes' }], { mode: 'basic', run })) void _; };
    await stopChat(c.user.id, 'a'); await yes('a');
    expect(await c.order()).toBeNull();
    for await (const _ of runGenie(c.user, [{ role: 'user', text: 'add 2 medu vada' }], { mode: 'basic', run: 'a' })) void _;
    expect(await c.cart()).toBe('1 masala dosa (combo)');
    // A second Stop does not bring the first request back.
    await stopChat(c.user.id, 'c'); await stopChat(c.user.id, 'd'); await yes('c'); await yes('a');
    expect(await c.order()).toBeNull();
    await yes('b');
    expect(await c.order()).toBe('PLACED');
  });
  it('takes the chai in "a snack with chai" as company, not as the order', async () => {
    const { askedDishes } = await import('../lib/basic');
    for (const t of ['Something to snack on with chai', 'something to go with my coffee', 'chai ke saath kuch']) expect(askedDishes(t), t).toEqual([]);
    expect(askedDishes('chai and a dosa').flat()).toContain('chai');
    expect(askedDishes('idli with coffee for breakfast').flat()).toContain('coffee'); // no menu has it, and Genie should say so
    const c = await chat();
    await c.say('Something to snack on with chai');
    expect(await c.cart()).not.toBe('');
  });
  it('brings the dish that was shown: that restaurant, that size and that price', async () => {
    const c = await chat();
    await c.say('dosa from sweet corner 85');
    c.startOver();
    expect(await c.say('Masala Dosa (Combo) from Chaat Hub 1')).toMatch(/Should I replace it with \*\*1 × Masala Dosa \(Combo\)\*\* at ₹\d+ from \*\*Chaat Hub 1\*\*\?/);
    expect(await c.cart()).toBe('1 masala dosa (large)');
    await c.say('yes, replace it');
    expect(await c.cart()).toBe('1 masala dosa (combo)');
  });
  it.each(['suggest some dinner under 300', 'rice options under 250', 'suggest something spicy under 300'])('gives every row of "%s" at the price in the list', async (text) => {
    const list = await (await chat()).say(text);
    const rows = [...list.matchAll(/^\d\. \*\*(.+?)\*\* from \*\*(.+?)\*\*, ₹([\d,]*\d)/gm)];
    expect(rows.length).toBeGreaterThan(1);
    for (const [i, [, name, place, price]] of rows.entries()) {
      const c = await chat();
      expect(await c.say(text)).toBe(list);
      expect(await c.say(['the first one', 'the second one', 'the third one'][i]), name).toContain(`from **${place}**:\n\n- 1 × ${name}, ₹${price}\n`);
    }
  });
  it('keeps the price of the card when a cart is replaced', async () => {
    const c = await chat({ diet: 'jain', budget: 200 });
    await c.say('khichdi');
    const { goodNow } = await import('../lib/home');
    for (const d of (await goodNow(c.user, 13)).dishes.slice(0, 4)) {
      const reply = await c.say(d.ask);
      expect(/Should I replace it/.test(reply) ? await c.say('Yes, replace it') : reply, d.ask).toContain(`₹${d.price}\n`);
    }
  });
  it('gives the listed dish at the listed price when it is named, and a card its own price next to the same dish', async () => {
    const c = await chat();
    const list = await c.say('suggest some dinner under 300');
    const [, name, , price] = list.match(/^\d\. \*\*(Masala Dosa.*?)\*\* from \*\*(.+?)\*\*, ₹(\d+)/m)!;
    expect(await c.say('2 masala dosa')).toContain(`- 2 × ${name}, ₹${2 * Number(price)}\n`);
    c.startOver();
    expect(await c.say(`${name} from Chaat Hub 1 at ₹343`)).toMatch(/× Masala Dosa \(Combo\), ₹343\n/);
  });
  it('never takes a yes to "cancel this order?" for the cart', async () => {
    for (const answer of ['yes', 'yes cancel it', 'cancel it']) {
      const c = await chat();
      await c.say('masala dosa'); await c.say('yes'); await c.say('pav bhaji');
      expect(await c.say('cancel my order')).toMatch(/Do you want to cancel this order\?/);
      expect(await c.say(answer), answer).toMatch(/^Order \*\*TWG-\S+ is cancelled: 1 × Masala Dosa/);
      expect(await c.cart()).toMatch(/^1 pav bhaji/);
      expect(await c.say('yes'), answer).toMatch(/Shall I place it/); // shown again before a yes can buy it
      expect(await c.order()).toBe('CANCELLED');
    }
  });
  it('keeps the cart when "cancel" is not a clear request', async () => {
    const c = await chat();
    await c.say('pav bhaji');
    for (const t of ['should i cancel', 'is cancel free', 'can you cancel orders?', 'do you cancel orders', 'cancel charges', 'cancel policy', 'cancel ho sakta hai kya', 'cancel button kaha hai', 'the restaurant may cancel my order']) {
      expect(await c.say(t), t).toMatch(/I haven’t cancelled anything/);
      expect(await c.cart(), t).toMatch(/^1 pav bhaji/);
    }
    expect(await c.order()).toBeNull();
  });
  it('says how the newest order stands when asked whether it is cancelled', async () => {
    const c = await chat();
    await c.say('masala dosa'); await c.say('yes');
    const asked = ['is my order cancelled?', 'was my order cancelled', 'did you cancel my order'];
    for (const t of asked) expect(await c.say(t), t).toMatch(/^No, order \*\*TWG-\S+ is placed/);
    expect(await c.order()).toBe('PLACED');
    await c.say('cancel my order');
    for (const t of asked) expect(await c.say(t), t).toMatch(/^Yes, order \*\*TWG-\S+ is cancelled\.$/);
  });
});

describe('"same, but" after nothing fitted', () => {
  const tip = (reply: string) => reply.match(/Say \*\*(same, but [^*]+)\*\* to change only that/)?.[1] as string;

  it('repeats the request with only that limit changed, and orders nothing', async () => {
    const c = await chat();
    const first = await c.say('something under 50');
    expect(tip(first)).toMatch(/^same, but up to ₹\d+$/);
    expect(await c.say(tip(first))).toContain('Which one would you like?');
    const d = await chat();
    const none = await d.say('masala dosa in 10 minutes');
    expect(tip(none)).toMatch(/^same, but up to \d+ minutes$/);
    expect(await d.say(tip(none))).toContain('Shall I place it');
    expect(await d.cart()).toMatch(/masala dosa/);
    expect(await d.order()).toBeNull();
  });

  it('gives the price for both plates, and both plates after the tap', async () => {
    const c = await chat();
    const first = await c.say('masala dosa for two under 100');
    const amount = Number(tip(first).match(/₹([\d,]+)/)![1].replace(/,/g, ''));
    expect(await c.say(tip(first))).toContain(`Total ₹${amount.toLocaleString('en-IN')}`);
    expect(await c.cart()).toMatch(/^2 masala dosa/);
  });

  it('keeps the other limits of the request, and allergies from the chat and the profile', async () => {
    for (const c of [await chat({ allergens: ['dairy'] }), await chat()]) {
      const first = await c.say(c.user.allergens.length ? 'spicy chinese under 100' : 'spicy chinese under 100, no dairy');
      expect(tip(first)).toMatch(/^same, but up to ₹/);
      await c.say(tip(first));
      const items = (await viewCart({ user: c.user })).items;
      expect(items).toHaveLength(1);
      expect(items[0].spice_level).toBeGreaterThanOrEqual(3);
      expect(items[0].allergens).not.toContain('dairy');
    }
  });

  it('keeps the loosened limit for "something else"', async () => {
    const c = await chat();
    await c.say(tip(await c.say('chinese dosa')));
    expect(await c.cart()).toMatch(/dosa/);
    const before = await c.cart();
    await c.say('something else');
    expect(await c.cart()).not.toBe(before);
    expect(await c.cart()).not.toMatch(/noodle|manchurian|schezwan|chilli|fried rice/); // it does not go back to "chinese"
  });

  it('changes nothing without a tip before it', async () => {
    const c = await chat();
    await c.say('hello');
    await c.say('same, but from any cuisine');
    await c.say('same, but up to ₹500');
    expect(await c.cart()).toBe('');
  });

  it('keeps a full cart, or asks before it replaces it', async () => {
    const c = await chat();
    await c.say('gulab jamun');
    const before = await c.cart();
    const none = await c.say('masala dosa in 10 minutes');
    expect(tip(none)).toBeTruthy();
    expect(await c.cart()).toBe(before);
    expect(await c.say(tip(none))).toContain('Should I replace it with');
    expect(await c.cart()).toBe(before);
  });
});

describe('the kind of food asked for stays with "cheaper" and the like', () => {
  /** The veg types of what the last reply shows: the cart, and the rows or the dish of a suggestion. */
  async function kinds(c: Awaited<ReturnType<typeof chat>>, reply: string) {
    const items = ((await viewCart({ user: c.user } as never)) as Json).items as Json[];
    const names = [...reply.matchAll(/^\d\. \*\*(.+?)\*\*|Would you like \*\*(.+?)\*\*|closest safe option is \*\*(.+?)\*\*|also has (.+?) \(₹/gm)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
    const sql = await (await import('../lib/db')).db();
    const listed = names.length ? await sql<{ veg_type: string }[]>`select distinct on (name) veg_type from dishes where name in ${sql(names)}` : [];
    return [...items.map((i) => i.veg_type), ...listed.map((d) => d.veg_type)] as string[];
  }
  async function only(kind: string, ...turns: string[]) {
    const c = await chat({ diet: 'nonveg' });
    for (const t of turns) {
      const reply = await c.say(t);
      const tapped = reply.match(/Say \*\*(same, but [^*]+)\*\*/)?.[1];
      for (const [said, out] of [[t, reply], ...(tapped && turns.includes('(loosen)') ? [[tapped, await c.say(tapped)]] : [])]) {
        expect((await kinds(c, out)).filter((k) => k !== kind), `${turns.join(' | ')} -> ${said}\n${out}`).toEqual([]);
      }
    }
    return c;
  }
  it.each(['cheaper', 'something else', 'less spicy', 'spicier', 'faster', 'show me another', 'other options', 'what else is there?', 'more ideas', 'something cheaper'])('after "veg dinner", "%s" offers only veg', async (t) => {
    await only('veg', 'veg dinner under 300', t);
    await only('veg', 'suggest veg dinner', t);
    await only('veg', 'veg food under 100', t);
  }, 60_000);
  it('also after several in a row, the loosen button and a list', async () => {
    await only('veg', 'veg dinner under 300', 'cheaper', 'cheaper', 'something else', 'something else', 'spicier', 'faster', 'cheaper');
    await only('veg', 'veg food under 30', '(loosen)', 'something else', 'cheaper');
    await only('veg', 'suggest veg dinner', 'cheaper', 'other options', 'more ideas', 'the first one', 'something else', 'cheaper');
    await only('veg', 'veg dinner under 300', 'is there a chicken one?', 'make it 2', 'cheaper');
  }, 60_000);
  it('holds for egg, vegan and jain food', async () => {
    await only('egg', 'egg dinner under 300', 'cheaper', 'something else', 'something else', 'faster');
    await only('veg', 'vegan dinner under 300', 'cheaper', 'something else');
    await only('veg', 'jain snacks', 'something else', 'cheaper');
  }, 60_000);
  it('ends with a clear wish for something else, and not with a new request', async () => {
    for (const wish of ['chicken instead', 'rogan josh instead', 'non veg is fine, something else', 'something else with chicken']) {
      const c = await only('veg', 'veg dinner under 300');
      await c.say(wish);
      if (wish.startsWith('non veg')) await c.say('cheaper');
      else expect(await c.cart(), wish).toMatch(/chicken|rogan/);
    }
    const loose = await only('veg', 'veg dinner under 300');
    await loose.say('it does not have to be veg');
    await loose.say('cheaper');
    expect(await loose.cart()).toMatch(/rogan|chicken/);
    const c = await chat({ diet: 'nonveg' });
    for (const t of ['veg dinner under 300', 'clear my cart', 'food under 100', 'something else']) await c.say(t);
    expect(await c.cart()).not.toMatch(/chicken|rogan/); // a new request is no end of "veg"
    expect(await c.cart()).not.toBe('');
  }, 60_000);
});

describe('an allergy question stays until it is answered', () => {
  it('comes back after another request, before any order question', async () => {
    const c = await chat({ diet: 'nonveg' });
    expect(await c.say('prawns + me = hospital, food under 50')).toMatch(/Should I leave \*\*shellfish\*\* out of this order\?$/);
    for (const t of ['food under 100', 'something else', 'suggest dinner', 'check out']) {
      const out = await c.say(t);
      expect(out, t).toMatch(/Should I leave \*\*shellfish\*\* out of this order\?$/);
      expect(out, t).not.toContain('Shall I place it');
      expect(out, t).not.toMatch(/prawn curry/i);
    }
    expect(await c.say('yes')).toContain('Shall I place it');
    expect(await c.order()).toBeNull();
    expect(await c.say('food under 200')).not.toContain('Should I leave');
  }, 30_000);
  it('is the only question in its reply', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('prawns + me = hospital, food under 50');
    const out = await c.say('lobster thermidor biryani');
    expect(out.match(/\?/g), out).toHaveLength(1);
  });
  it('is answered by a no', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('prawns + me = hospital, food under 50');
    await c.say('food under 100');
    expect(await c.say('no')).toContain('Shall I place it');
    expect(await c.say('food under 200')).not.toContain('Should I leave');
  });
});

/** The questions of ours that a reply holds. A list to choose from is one too. */
const questions = (reply: string) => [/Should I replace it with/, /Should I leave \*\*/, /Should I keep the whole order/, /Do you want to cancel this order\?|Which order do you want to cancel\?/, /Would you like that instead\?/, /Would you like \*\*/, /Would you like \d+\?/, /Which one would you like\?/, /Shall I place it\?/, /Do you still want to order\?/, /How many of each\?/, /What are you in the mood for\?/, /What would you like/, /Would you like something else/, /Which dish (?:or cuisine )?would you like/]
  .filter((q) => q.test(reply)).length;

describe('a reply asks exactly one question', () => {
  const one = (reply: string, chatSoFar: string) => {
    expect(questions(reply), `${chatSoFar}\n${reply}`).toBeLessThanOrEqual(1);
    expect(reply.match(/\?/g)?.length ?? 0, `${chatSoFar}\n${reply}`).toBeLessThanOrEqual(1);
  };
  async function run(turns: string[], profile: Json = { diet: 'nonveg' }) {
    const c = await chat(profile);
    const { viewCart, trackOrder } = await import('../lib/commerce');
    let id = '', out = '';
    const replies: string[] = [];
    for (const t of turns) {
      out = await c.say(t.replace('{id}', id));
      replies.push(out);
      id ||= out.match(/Order \*\*(TWG-[0-9A-F]+)\*\* is placed/)?.[1] ?? '';
      one(out, turns.slice(0, replies.length).join(' | '));
    }
    return { c, replies };
  }
  it('keeps the dish asked for when the allergy question waits under "replace it?"', async () => {
    const { c, replies } = await run(['pav bhaji', 'prawns + me = hospital', 'masala dosa from chaat hub 1']);
    expect(replies[2]).toContain('Should I replace it with');
    expect(replies[2]).not.toContain('shellfish');
    const after = await c.say('yes');
    expect(await c.cart()).toMatch(/masala dosa/);
    expect(after).toMatch(/Should I leave \*\*shellfish\*\* out of this order\?$/);
    expect(after).not.toContain('Shall I place it');
    expect(await c.say('yes')).toContain('Shall I place it');
  }, 30_000);
  it('asks it after "no, keep my cart" too, also when the doubt came with the other question', async () => {
    const { c, replies } = await run(['pav bhaji', 'prawns + me = hospital, masala dosa from chaat hub 1']);
    expect(replies[1]).toContain('Should I replace it with');
    expect(await c.say('no, keep my cart')).toMatch(/Should I leave \*\*shellfish\*\* out of this order\?$/);
    expect(await c.cart()).toMatch(/pav bhaji/);
  }, 30_000);
  it('takes the place of "which one?" under a list, and the list can still be picked from', async () => {
    const { c, replies } = await run(['prawns + me = hospital', 'suggest dinner']);
    expect(replies[1]).toMatch(/1\. \*\*.*choose by number or name.*Should I leave \*\*shellfish\*\* out of this order\?$/s);
    expect(await c.say('2')).toMatch(/Should I leave \*\*shellfish\*\*/);
    expect(await c.cart()).not.toBe('');
  }, 30_000);
  it('waits under "which order should I cancel?" and "would you like that instead?", for a diet too', async () => {
    for (const doubt of ['prawns + me = hospital', 'hum log zameen ke neeche uga hua nahi khate']) {
      const { replies } = await run(['pav bhaji', 'yes', doubt, 'cancel my order', 'butter naan', 'check out'], { diet: 'nonveg', city: 'Mumbai' });
      expect(replies[3]).not.toMatch(/Should I (?:leave|keep)/);
    }
  }, 60_000);
  it('in many combinations', async () => {
    const doubts = ['prawns + me = hospital', 'hum log zameen ke neeche uga hua nahi khate', 'prawns + me = hospital, masala dosa from chaat hub 1'];
    const then = [['pav bhaji'], ['masala dosa from chaat hub 1'], ['suggest dinner', '2'], ['butter naan'], ['cancel my order'], ['order {id} again'], ['check out'], ['something cheaper'], ['veg dinner under 20'], ['what is the total?'], ['lobster thermidor biryani']];
    const last = [['yes'], ['no'], ['check out'], ['food under 200']];
    let n = 0;
    for (const doubt of doubts) for (const a of then) {
      const b = then[(n + 3) % then.length], z = last[n++ % last.length];
      await run(['pav bhaji', 'yes', 'dal makhani', doubt, ...a, ...z, ...b, 'yes']);
    }
  }, 300_000);
});

describe('veg holds until it is clearly ended', () => {
  const after = async (...turns: string[]) => {
    const c = await chat({ diet: 'nonveg' });
    let out = '';
    const replies: string[] = [];
    for (const t of turns) replies.push(out = await c.say(t));
    const items = ((await viewCart({ user: c.user } as never)) as Json).items as Json[];
    return { c, out, replies, meat: items.filter((i) => i.veg_type !== 'veg').map((i) => i.name), items };
  };
  it.each(['dinner under 280', 'something spicy', 'i hate meat', 'meat is not ok', 'no meat', 'biryani', 'something sweet'])('"%s" stays veg', async (t) => {
    for (const before of ['veg dinner under 300', 'eggless dinner under 300']) {
      const r = await after(before, t, 'cheaper', 'something else');
      expect(r.meat, r.replies.join('\n')).toEqual([]);
    }
  }, 30_000);
  it('says so once, on the first reply that relies on it', async () => {
    const r = await after('veg dinner under 300', 'dinner under 280', 'something spicy', 'cheaper');
    expect(r.replies[0]).not.toContain('Keeping it veg.');
    expect(r.replies[1]).toContain('Keeping it veg.');
    expect(r.replies.join('\n').match(/Keeping it veg\./g)).toHaveLength(1);
    for (const profile of [{ diet: 'veg' }, { diet: 'jain' }]) {
      const c = await chat(profile);
      for (const t of ['veg dinner under 300', 'dinner under 280', 'cheaper']) expect(await c.say(t)).not.toContain('Keeping it');
    }
  }, 30_000);
  it('names the kind when nothing fits', async () => {
    const r = await after('veg dinner under 300', 'dinner under 20');
    expect(r.out).toMatch(/veg/i);
  });
  it.each(['chicken instead', 'rogan josh', 'non veg', 'non veg is fine', 'it does not have to be veg', 'anything is fine', 'anything non veg?', 'not only veg', 'i want meat'])('"%s" ends it', async (t) => {
    const { foodKind } = await import('../lib/basic');
    expect(foodKind([{ role: 'user', text: 'veg dinner under 300' }, { role: 'user', text: t }])).toBeUndefined();
    const r = await after('veg dinner under 300', t);
    expect(r.out).not.toContain('veg food only');
  });
  it('names the kind of a dish it cannot find', async () => {
    expect((await after('veg dinner under 300', 'brownie')).out).toContain('veg **Brownie**');
    expect((await after('veg dinner under 300', 'biryani')).out).toContain('veg **Biryani**');
  });
  it.each(['anything non veg?', 'not only veg'])('answers "%s" after a veg request', async (t) => {
    const r = await after('veg dinner under 300', t);
    expect(r.out).toContain('not only veg any more');
  });
  it('is kept with a filled cart for a new chat, and forgotten with the limits', async () => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('veg dinner under 300');
    const sql = await (await import('../lib/db')).db();
    const kind = async () => (await sql`select stated from carts where user_id=${c.user.id}`)[0].stated.kind;
    expect(await kind()).toBe('veg'); // saved with the first dish already
    const { addToCart, viewCart: view } = await import('../lib/commerce');
    const [dish] = ((await view({ user: c.user } as never)) as Json).items;
    await addToCart({ user: c.user, keep: {} } as never, { dish_id: dish.dish_id }, undefined); // no kind said
    expect(await kind()).toBe('veg');
    c.startOver();
    await c.say('something cheaper');
    expect(((await view({ user: c.user } as never)) as Json).items.map((i: Json) => i.veg_type)).toEqual(['veg']);
    await c.say('clear my cart');
    c.startOver();
    expect((await sql`select stated from carts where user_id=${c.user.id}`)[0].stated).toEqual({});
  }, 30_000);
});

describe('words about veg', () => {
  const kind = async (text: string) => (await import('../lib/basic')).foodKind([{ role: 'user', text: 'veg dinner under 300' }, { role: 'user', text }]);
  it.each(['anything is fine as long as it is veg', 'my friend eats meat but i dont', 'do you have meat?'])('"%s" keeps veg', async (t) => expect(await kind(t)).toBe('veg'));
  it.each(['forget veg', 'no more veg', 'veg not needed'])('"%s" ends veg', async (t) => {
    expect(await kind(t)).toBeUndefined();
    const c = await chat({ diet: 'nonveg' });
    await c.say('veg dinner under 300');
    expect(await c.say(t)).not.toContain('veg food only');
  });
});

describe('a food named again before the question was shown', () => {
  it.each([['chicken biryani, eggs and me = hospital', 'egg fried rice', 'egg'], ['milk and my son bad idea', 'paneer butter masala', 'dairy']])('"%s" then "%s" asks before an order', async (first, second, food) => {
    const c = await chat({ diet: 'nonveg' });
    const replies = [await c.say(first), await c.say(second), await c.say('yes')];
    expect(await c.order(), replies.join('\n---\n')).toBeNull();
    expect(replies.join('\n'), replies.join('\n---\n')).toContain(`Should I leave **${food}**`);
  }, 30_000);
});

describe('a no to the allergy question', () => {
  it.each([['prawns + me = hospital', 'prawns are fine'], ['eggs and me = hospital', 'eggs are fine']])('after "%s", "%s" answers it', async (first, t) => {
    const c = await chat({ diet: 'nonveg' });
    await c.say(first);
    expect(await c.say(t)).not.toContain('Should I leave');
    expect(await c.say('food under 200')).not.toContain('Should I leave');
  });
  it.each(['no, I can eat them', "I'm not allergic", 'no need', 'no problem', 'no thanks', 'ignore that', "don't leave it out"])('"%s"', async (t) => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('prawns + me = hospital, food under 50');
    await c.say(t);
    expect(await c.say('food under 100')).not.toContain('Should I leave');
  });
  it.each(['not really', 'no idea', 'not sure'])('"%s" is not clear, so it asks again', async (t) => {
    const c = await chat({ diet: 'nonveg' });
    await c.say('prawns + me = hospital, food under 50');
    const out = await c.say(t);
    // under a list it waits, and it is asked before anything can be ordered
    expect(out.includes('Which one would you like?') ? await c.say('food under 100') : out).toContain('Should I leave **shellfish**');
  });
});
