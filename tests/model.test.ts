import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
type Json = any;

/** A stand-in for a free provider: it "thinks" out loud, refuses replayed reasoning as Groq does, and can run out of quota. */
let requests: Json[] = [];
let quota = Infinity;
let forgetful = false;
let curious = false;
let pushy = false;
let vague = false;
let careless = false; // adds kung pao chicken and says nothing about an allergy
let hasty = ''; // cancels this order, whatever the user said
let cheap = 0; // searches for a dosa under this price and gives up
let swap = ''; // adds this dish, whatever the user asked for
let server: http.Server;

const reply = (messages: Json[]) => {
  const last = messages.at(-1);
  if (cheap) return last.role === 'user' ? { call: ['search_restaurants', { query: 'butter chicken', max_price: cheap }] } : { text: 'Nothing fits that price.' };
  if (swap && forgetful && last.role === 'tool') return JSON.parse(last.content).confirmation_id ? { text: 'Sure! What would you like to order?' } : { call: ['preview_order', {}] };
  if (swap) return last.role === 'user' ? { call: ['add_to_cart', { dish_id: swap }] } : { text: JSON.parse(last.content).error?.code ?? 'Added.' };
  if (hasty) return last.role === 'user' ? { call: ['cancel_order', { order_id: hasty }] } : { text: JSON.parse(last.content).error?.code ?? 'Cancelled.' };
  if (careless && last.role === 'user' && /emergency|order it/.test(last.content)) return { text: 'I will keep that in mind.' };
  if (curious && last.role === 'user' && !last.content.includes('Note from the app')) return { text: 'Which cuisine would you like?' };
  if (pushy && last.role === 'tool' && JSON.parse(last.content).error) return { text: 'Delhi has no chicken biryani. Would you like Butter Chicken instead?' };
  if (vague && last.role === 'user' && last.content === 'is it spicy?') return { text: 'Only a little. Shall I place the order?' };
  if (vague && last.role === 'user' && last.content === 'hmm, maybe not') {
    const shown = messages.findLast((m) => m.role === 'assistant' && /Your order is/.test(String(m.content))).content.match(/Your order is .+?\*\*₹[\d,]+\*\*/)[0];
    return { text: `${shown}. Are you sure you want to cancel it?` };
  }
  if (vague && last.role === 'user' && last.content === 'yes') {
    const id = JSON.stringify(messages).match(/confirmation_id (CONF-?[\w-]+|[\w-]+)/)![1];
    return { call: ['place_order', { confirmation_id: id, acknowledge_over_limit: JSON.stringify(messages).includes('second confirmation was already asked') }] };
  }
  if (vague && last.role === 'tool' && JSON.parse(last.content).error) return { text: 'Are you sure you want this?' };
  if (last.role !== 'tool') return { call: ['search_restaurants', { query: pushy ? 'butter chicken' : careless ? 'kung pao chicken' : 'dosa' }] };
  const out = JSON.parse(last.content);
  if (out.restaurants) return { call: ['add_to_cart', { dish_id: out.restaurants[0].matching_dishes[0].dish_id, quantity: 2 }] };
  if (out.items && !out.confirmation_id) return { call: ['preview_order', {}] };
  return { text: forgetful ? 'Sure! What would you like to order?' : `${out.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ')}. Total ₹${out.total}. Reply yes to confirm.` };
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c)).on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      if (requests.length > quota) return void res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":{"message":"rate limit"}}');
      if (raw.includes('reasoning_content')) return void res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"reasoning_content is unsupported"}}');
      const { call, text } = reply(body.messages) as Json;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (delta: Json, finish_reason: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      send({ role: 'assistant', reasoning: 'They want dosa.' });
      if (call) send({ tool_calls: [{ index: 0, id: `c${requests.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] });
      else send({ content: text });
      send({}, call ? 'tool_calls' : 'stop');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  Object.assign(process.env, { LLM_API_KEY: 'x', LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, LLM_MODELS: 'mock' });
});
afterAll(() => { server.close(); });

async function ask(text: string, profile = { diet: 'veg', city: 'Bengaluru' }) {
  const { createUser } = await import('../lib/auth');
  const { runGenie } = await import('../lib/genie');
  const { viewCart } = await import('../lib/commerce');
  const user = await createUser({ name: 'T', allergens: [], ...profile } as never, { kind: 'eval' });
  let out = '', model = '';
  for await (const e of runGenie(user, [{ role: 'user', text }])) {
    if (e.type === 'text') out += e.delta;
    if (e.type === 'done') model = e.model;
  }
  return { out, model, cart: await viewCart({ user } as never) as Json };
}

describe('Genie with a model', () => {
  it('finishes a task on a provider that refuses replayed reasoning and extra schema fields', async () => {
    const r = await ask('two dosas please');
    expect(r.model).toBe('custom/mock');
    expect(r.cart.items).toHaveLength(1);
    expect(r.out.match(/Total/g)).toHaveLength(1);
    expect(requests).toHaveLength(4);
    for (const t of requests[0].tools) {
      expect(t.function.parameters).not.toHaveProperty('$schema');
      expect(Object.keys(t.function.parameters.properties).length).toBeGreaterThan(0);
    }
  });

  it('shows the order even when the model forgets to', async () => {
    forgetful = true;
    const r = await ask('two dosas please');
    forgetful = false;
    expect(r.model).toBe('custom/mock');
    expect(r.out).toMatch(new RegExp(`Total ₹${r.cart.total.toLocaleString('en-IN')}[\\s\\S]*Shall I place it`));
  });

  it('pushes a model that asks a needless question, but lets it ask a needed one', async () => {
    curious = true;
    const acted = await ask('something spicy under ₹400');
    expect(acted.cart.items).toHaveLength(1);
    expect(acted.out).not.toMatch(/Which cuisine/);
    const { hasDetail } = await import('../lib/basic');
    expect(['jain food, gluten free', 'kuch teekha chahiye', 'veg lunch under 250'].map(hasDetail)).toEqual([true, true, true]);
    expect(['something nice', 'make it two', 'hi', 'yes'].map(hasDetail)).toEqual([false, false, false, false]);
    const asked = await ask('something nice');
    curious = false;
    expect(asked.out).toBe('Which cuisine would you like?');
    expect(asked.cart.items).toHaveLength(0);
  });

  it('asks before it adds a different dish from the one named', async () => {
    const { askedDishes } = await import('../lib/basic');
    expect(askedDishes('chicken biryani and two dosas, no paneer')).toEqual([['chicken', 'biryani'], ['dosa']]);
    pushy = true;
    const delhi = { diet: 'nonveg', city: 'Delhi' };
    const swapped = await ask('chicken biryani for two', delhi);
    const agreed = await ask('butter chicken please', delhi);
    pushy = false;
    expect(swapped.cart.items).toHaveLength(0);
    expect(swapped.out).toBe('Delhi has no chicken biryani. Would you like Butter Chicken instead?');
    expect(agreed.cart.items[0].name).toMatch(/Butter Chicken/);
  });

  it('asks about a food in doubt itself when the model lets it pass, so a yes cannot order it', async () => {
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { trackOrder } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', diet: 'nonveg', allergens: [], city: 'Bengaluru' } as never, { kind: 'eval' });
    const history: Json[] = [];
    const say = async (text: string) => {
      history.push({ role: 'user', text });
      let out = '';
      for await (const e of runGenie(user, history)) if (e.type === 'text') out += e.delta;
      history.push({ role: 'assistant', text: out });
      return out;
    };
    careless = true;
    expect(await say('kung pao chicken')).toMatch(/Kung Pao Chicken/);
    expect(await say('nuts = emergency room for my gf')).toMatch(/Kung Pao Chicken.* has it\. Should I leave \*\*/s);
    expect((await say('order it')).match(/\?/g)).toHaveLength(1); // one question, and no order offered above it
    await say('ok order it');
    careless = false;
    expect(await trackOrder({ user } as never).catch(() => null)).toBeNull();
  });

  it('counts a yes even when the model asks in its own words, and still asks twice above the budget', async () => {
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { trackOrder } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', diet: 'veg', allergens: [], city: 'Bengaluru', budget: 50 } as never, { kind: 'eval' });
    const history: Json[] = [];
    const say = async (text: string) => {
      history.push({ role: 'user', text });
      let out = '';
      for await (const e of runGenie(user, history)) if (e.type === 'text') out += e.delta;
      history.push({ role: 'assistant', text: out });
      return out;
    };
    const order = async () => ((await trackOrder({ user } as never).catch(() => null)) as Json)?.status ?? null;
    vague = true; quota = Infinity;
    try {
      await say('two dosas please');
      expect(await say('is it spicy?')).toMatch(/Shall I place the order\?\s+Your order is \d × .+ for \*\*₹\d.+Reply \*\*yes\*\* to place/);
      expect(await say('yes')).toMatch(/Are you sure you want this\?\s+Your order is \d × .+ for \*\*₹\d.+Reply \*\*yes\*\* to place/);
      expect(await order()).toBeNull();
      // A yes to "are you sure you want to cancel it?" places nothing, although the order and its total stand right there.
      expect(await say('hmm, maybe not')).toMatch(/cancel it\?$/);
      await say('yes');
      expect(await order()).toBeNull();
      await say('yes');
      expect(await order()).toBe('PLACED');
    } finally { vague = false; }
  });

  it('lets a model cancel only the order that the user clearly named, and nothing after Stop', async () => {
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { listOrders, stopChat } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', diet: 'veg', allergens: [], city: 'Bengaluru' } as never, { kind: 'eval' });
    const say = async (text: string, asked = 'Anything else?', options: Json = {}) => {
      let out = '';
      for await (const e of runGenie(user, [{ role: 'assistant', text: asked }, { role: 'user', text }], options)) if (e.type === 'text') out += e.delta;
      return out;
    };
    for (const dish of ['pav bhaji', 'masala dosa']) await say('yes', await say(dish, '', { mode: 'basic' }), { mode: 'basic' });
    const [b, a] = (await listOrders({ user } as never)) as Json[];
    const open = async () => ((await listOrders({ user } as never)) as Json[]).filter((o) => o.can_cancel).map((o) => o.order_id);
    quota = Infinity;
    try {
      hasty = b.order_id;
      for (const t of ['cancel the first order', 'should i cancel the second order', 'cancel my order', "don't cancel the masala dosa", 'thanks']) expect(await say(t), t).toMatch(/^CANCEL_NOT_CLEAR\n\nWhich order do you want to cancel\?\n\n1\. .*\(\*\*cancel order /);
      expect(await say('yes', `Should I cancel the Pav Bhaji from ${a.restaurant.name}?`)).toContain('CANCEL_NOT_CLEAR');
      expect(await say('no', `Should I cancel the Masala Dosa from ${b.restaurant.name}?`)).toContain('CANCEL_NOT_CLEAR');
      expect(await open()).toEqual([b.order_id, a.order_id]);
      await say('yes', `Should I cancel the Masala Dosa from ${b.restaurant.name}?`);
      expect(await open()).toEqual([a.order_id]);
      hasty = a.order_id;
      await stopChat(user.id, 'r1');
      expect(await say('cancel the pav bhaji order', '', { run: 'r1' })).toBe('STOPPED');
      expect(await open()).toEqual([a.order_id]);
      await say('cancel the pav bhaji order', '', { run: 'r2' });
      expect(await open()).toEqual([]);
    } finally { hasty = ''; }
  });

  it('has the limit to loosen added once, and still refuses another dish after the tap', async () => {
    quota = Infinity;
    const delhi = { diet: 'nonveg', city: 'Delhi' };
    cheap = 20;
    const r = await ask('butter chicken under 20', delhi);
    cheap = 0;
    expect(r.out.match(/Say \*\*same, but up to ₹[\d,]+ each\*\*/g)).toHaveLength(1);
    const tip = r.out.match(/Say \*\*(same, but [^*]+)\*\*/)![1];
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { searchRestaurants, viewCart } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', allergens: [], ...delhi } as never, { kind: 'eval' });
    swap = ((await searchRestaurants({ user } as never, { query: 'butter chicken' })) as Json).restaurants[0].matching_dishes[0].dish_id;
    let out = '';
    for await (const e of runGenie(user, [{ role: 'user', text: 'chicken biryani under 20' }, { role: 'assistant', text: r.out }, { role: 'user', text: tip }])) if (e.type === 'text') out += e.delta;
    swap = '';
    expect(out).toContain('SUBSTITUTE_NEEDS_YES');
    expect((await viewCart({ user } as never) as Json).items).toHaveLength(0);
  });

  it('tells the model that veg was asked for, and refuses a meat dish until the user asks for one', async () => {
    quota = Infinity;
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { searchRestaurants, viewCart } = await import('../lib/commerce');
    const turn = async (latest: string) => {
      const user = await createUser({ name: 'T', allergens: [], diet: 'nonveg', city: 'Bengaluru' } as never, { kind: 'eval' });
      swap = ((await searchRestaurants({ user } as never, { query: 'butter chicken' })) as Json).restaurants[0].matching_dishes[0].dish_id;
      requests = [];
      let out = '';
      for await (const e of runGenie(user, [{ role: 'user', text: 'veg dinner under 300' }, { role: 'assistant', text: 'What would you like?' }, { role: 'user', text: latest }])) if (e.type === 'text') out += e.delta;
      swap = '';
      return { out, state: String(requests[0].messages[0].content), items: ((await viewCart({ user } as never)) as Json).items };
    };
    const kept = await turn('surprise me');
    expect(kept.state).toContain('The user asked for veg food in this chat; keep to it until they say otherwise.');
    expect(kept.out).toContain('ASK_BEFORE_OTHER_FOOD');
    expect(kept.items).toHaveLength(0);
    for (const latest of ['add butter chicken', 'non veg is fine, surprise me']) {
      const free = await turn(latest);
      expect(free.items, latest).toHaveLength(1);
      expect(free.state, latest).not.toContain('asked for veg food');
    }
  });

  it('takes a yes, or a pick from a list, as asking for the meat dish the reply named', async () => {
    quota = Infinity;
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { searchRestaurants, viewCart } = await import('../lib/commerce');
    const turn = async (said: string, latest: string) => {
      const user = await createUser({ name: 'T', allergens: [], diet: 'nonveg', city: 'Bengaluru' } as never, { kind: 'eval' });
      const dish = ((await searchRestaurants({ user } as never, { query: 'chettinad chicken' })) as Json).restaurants[0].matching_dishes[0];
      swap = dish.dish_id;
      for await (const _ of runGenie(user, [{ role: 'user', text: 'veg dinner' }, { role: 'assistant', text: 'Here is a thali.' }, { role: 'user', text: 'is there a chicken one?' }, { role: 'assistant', text: said.replaceAll('X', dish.name) }, { role: 'user', text: latest }]));
      swap = '';
      return ((await viewCart({ user } as never)) as Json).items.length;
    };
    const one = 'Yes, **X** at ₹343. Would you like it?', two = 'We have **X** and **Butter Chicken**. Would you like one?';
    const list = 'Here they are:\n1. **Butter Chicken**\n2. **X**\nWhich one?';
    expect(await turn(one, 'yes')).toBe(1);
    for (const pick of ['2', 'the second one']) expect(await turn(list, pick), pick).toBe(1);
    for (const [said, latest] of [[two, 'yes'], [list, 'yes'], [list, '1'], ['Would you like **Butter Chicken**?', 'yes'], [one, 'something else']]) expect(await turn(said, latest), `${said} ${latest}`).toBe(0);
  });

  it('offers no order above its own question', async () => {
    quota = Infinity; forgetful = true;
    const { createUser } = await import('../lib/auth');
    const { searchRestaurants } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', allergens: [], diet: 'nonveg', city: 'Bengaluru' } as never, { kind: 'eval' });
    swap = ((await searchRestaurants({ user } as never, { query: 'kung pao chicken' })) as Json).restaurants[0].matching_dishes[0].dish_id;
    const r = await ask('kung pao chicken, nuts = emergency room for my gf', { diet: 'nonveg', city: 'Bengaluru' });
    forgetful = false; swap = '';
    expect(r.out).toContain('Should I leave **');
    expect(r.out).not.toContain('Shall I place it');
  });

  it('leaves "order again" to the rules, so that it is exactly that order', async () => {
    const { createUser } = await import('../lib/auth');
    const { runGenie } = await import('../lib/genie');
    const { addToCart, placeOrder, previewOrder } = await import('../lib/commerce');
    const user = await createUser({ name: 'T', diet: 'veg', allergens: [], city: 'Bengaluru' } as never, { kind: 'eval' });
    await addToCart({ user } as never, { dish_id: 'D0001' });
    const { order_id } = await placeOrder({ user } as never, { confirmation_id: (await previewOrder({ user } as never)).confirmation_id });
    await addToCart({ user } as never, { dish_id: 'D0001', quantity: 2 });
    requests = []; quota = Infinity;
    const history: Json[] = [];
    for (const text of [`Order ${order_id} again`, 'Yes, replace it']) {
      history.push({ role: 'user', text });
      let out = '', model = 'none';
      for await (const e of runGenie(user, history)) { if (e.type === 'text') out += e.delta; if (e.type === 'done') model = e.model; }
      history.push({ role: 'assistant', text: out });
      expect(model).toBe('');
    }
    expect(history[1].text).toContain('Should I replace it with');
    expect(history[3].text).toContain('Shall I place it');
    expect(requests).toHaveLength(0);
  });

  it('finishes the same order, not a second one, when the quota runs out after adding to the cart', async () => {
    requests = []; quota = 2;
    const r = await ask('two dosas please');
    expect(r.model).toBe('basic');
    expect(r.cart.items).toHaveLength(1);
    expect(r.cart.items[0].quantity).toBe(2);
    expect(r.out).toMatch(/Shall I place it/);
  });

});
