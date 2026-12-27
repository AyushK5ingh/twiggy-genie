import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
type Json = any;

/** Talks to basic mode the way the chat does: the whole history is sent each time. */
async function chat() {
  const { createUser } = await import('../lib/auth');
  const { runGenie } = await import('../lib/genie');
  const { viewCart, trackOrder } = await import('../lib/commerce');
  const user = await createUser({ name: 'T', diet: 'veg', allergens: [], city: 'Bengaluru' } as never, { kind: 'eval' });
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
  return { say, cart, order };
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
    expect(await c.say('remove the biryani')).toMatch(/isn’t in your cart/);
    expect(await c.say('make it spicy')).toMatch(/not how it is cooked/);
    expect(await c.say('swap it for lobster')).toMatch(/Which dish/);
    expect(await c.cart()).toMatch(/^2 .*dosa/);
    expect(await c.say('remove the dosa')).toMatch(/empty now/);
    expect(await c.cart()).toBe('');
  });
});
