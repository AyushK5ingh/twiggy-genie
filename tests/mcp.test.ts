import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as mcpRoute } from '../app/mcp/route';
import { POST as chatRoute } from '../app/api/chat/route';
import { POST as evalToken } from '../app/api/eval/token/route';
import { PUT as putMe } from '../app/api/me/route';
import { DELETE as groupClose, POST as groupOpen } from '../app/api/group/route';
import { GET as orderList } from '../app/api/orders/route';
import { GET as groupView } from '../app/api/group/[code]/route';
import { POST as groupJoin } from '../app/api/group/[code]/join/route';
import { POST as groupItems } from '../app/api/group/[code]/items/route';
import { db } from '../lib/db';
import { portions, split } from '../lib/split';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://twiggy@localhost:5432/twiggy_test';
for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']) delete process.env[k];

type Json = Record<string, any>;
const json = (url: string, data: unknown, token?: string, method = 'POST') => new Request(`http://test${url}`, {
  method, body: JSON.stringify(data), headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
});

async function token(profile: Json): Promise<string> {
  const res = await evalToken(json('/api/eval/token', profile), {});
  expect(res.status).toBe(201);
  return (await res.json()).token;
}

/** A real MCP client talking to the real route handler over Streamable HTTP. */
async function connect(profile: Json) {
  const t = await token(profile);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('http://test/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${t}` } },
    fetch: async (url, init) => (init?.method === 'GET' ? new Response(null, { status: 405 }) : mcpRoute(new Request(url, init), {})),
  }));
  const call = async (name: string, args: Json = {}): Promise<Json> => {
    const r = await client.callTool({ name, arguments: args });
    if (r.structuredContent) return r.structuredContent as Json;
    const { text } = (r.content as Json[])[0];
    return text.startsWith('{') ? JSON.parse(text) : { error: { code: 'BAD_INPUT', message: text } }; // schema errors are plain text
  };
  return { client, call, token: t };
}

const veg = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 5000 };
let sql: Awaited<ReturnType<typeof db>>;
beforeAll(async () => { sql = await db(); await sql`delete from rate_limits where key like 'eval:%'`; });
afterAll(async () => { await sql.end(); });

describe('MCP contract', () => {
  it('rejects a missing or wrong token', async () => {
    expect((await mcpRoute(json('/mcp', {}), {})).status).toBe(401);
    expect((await mcpRoute(json('/mcp', {}, 'twg_wrong'), {})).status).toBe(401);
  });

  it('lists the eight tools with input and output schemas', async () => {
    const { client } = await connect(veg);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) expect(t.outputSchema, t.name).toBeTruthy();
  });

  it('orders, tracks and cancels', async () => {
    const { call } = await connect(veg);
    expect((await call('get_menu', { restaurant_id: 'R001' })).dishes).toHaveLength(25);
    expect((await call('add_to_cart', { dish_id: 'D0001', quantity: 2 })).total).toBe(686);
    expect((await call('add_to_cart', { dish_id: 'D0001', quantity: 1, mode: 'set' })).total).toBe(343);
    const preview = await call('preview_order');
    expect(preview).toMatchObject({ total: 343, needs_second_confirmation: false });
    const order = await call('place_order', { confirmation_id: preview.confirmation_id });
    expect(order).toMatchObject({ status: 'PLACED', total: 343 });
    expect((await call('view_cart')).items).toEqual([]);
    expect((await call('track_order')).order_id).toBe(order.order_id);
    expect((await call('cancel_order', { order_id: order.order_id })).status).toBe('CANCELLED');
  });

  it('takes a number as text, and never reads "nothing" as 0', async () => {
    const { client, call } = await connect(veg);
    expect((await call('add_to_cart', { dish_id: 'D0001', quantity: '2', mode: 'set' })).total).toBe(686);
    for (const quantity of [null, '', ' ', false, true, [], 'two']) {
      for (const mode of ['set', 'add']) expect((await call('add_to_cart', { dish_id: 'D0001', quantity, mode })).error?.code, `${mode} ${JSON.stringify(quantity)}`).toBe('BAD_INPUT');
    }
    expect((await call('view_cart')).total).toBe(686);
    // The same for a filter: "no limit" must not become "not spicy at all".
    expect((await call('search_restaurants', { max_spice: null })).error?.code).toBe('BAD_INPUT');
    expect((await call('add_to_cart', { dish_id: 'D0001', quantity: '0', mode: 'set' })).items).toEqual([]);
    // Assistants still see a plain number, which every model provider accepts.
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'add_to_cart')!.inputSchema).toMatchObject({ required: ['dish_id'], properties: { quantity: { type: 'integer', minimum: 0, maximum: 20 } } });
  });
});

describe('several dishes in one search', () => {
  it('finds one restaurant that sells them all, in the order asked', async () => {
    const { call } = await connect(veg);
    const r = await call('search_restaurants', { dishes: ['dal makhani', 'jeera rice'] });
    expect(r.match).toBe('full');
    for (const p of r.restaurants) expect(p.matching_dishes.map((d: { name: string }) => d.name.replace(/ \(.*/, ''))).toEqual(['Dal Makhani', 'Jeera Rice']);
  });
  it('says what is not sold, not sold together, or not safe', async () => {
    const { call } = await connect(veg);
    const coffee = await call('search_restaurants', { dishes: ['masala dosa', 'filter coffee'] });
    expect(coffee).toMatchObject({ match: 'partial', unavailable_dishes: ['filter coffee'] });
    expect(coffee.restaurants[0].missing_dishes).toEqual(['filter coffee']);
    const apart = await call('search_restaurants', { dishes: ['masala dosa', 'gulab jamun'] });
    expect(apart.match).toBe('partial');
    expect(apart.restaurants[0]).toMatchObject({ missing_dishes: ['gulab jamun'], matching_dishes: [{ name: expect.stringContaining('Masala Dosa') }] });
    expect(apart.warnings.join(' ')).toContain('No single restaurant sells');
    const unsafe = await call('search_restaurants', { dishes: ['dal makhani', 'jeera rice'], exclude_allergens: ['dairy'] });
    expect(unsafe.restaurants[0]).toMatchObject({ missing_dishes: ['dal makhani'] });
    expect(unsafe.warnings.join(' ')).toContain('"dal makhani" is not safe for this user');
  });
});

describe('why a search found nothing', () => {
  const cheapest = async (where: string) => (await sql.unsafe(`select min(d.price)::int as n from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Mumbai' and r.is_open and ${where}`))[0].n as number;

  it('says that a restaurant is closed, and looks for the dish elsewhere', async () => {
    const { call } = await connect(veg);
    for (const query of ['Spice Junction 13', 'spice junction']) {
      expect(await call('search_restaurants', { query })).toMatchObject({ match: 'none', restaurants: [], closed_restaurants_hidden: true, warnings: ['Spice Junction 13 is closed and cannot take orders.'] });
    }
    const dosa = await call('search_restaurants', { query: 'masala dosa from Spice Junction 13', limit: 20 });
    expect(dosa.match).toBe('partial');
    expect(dosa.warnings[0]).toBe('Spice Junction 13 is closed and cannot take orders.');
    for (const r of dosa.restaurants) { expect(r.is_open).toBe(true); for (const d of r.matching_dishes) expect(d.name).toMatch(/Masala Dosa/); }
    expect((await call('search_restaurants', { dishes: ['pav bhaji', 'vada pav'], query: 'Spice Junction 13' })).warnings).toContain('Spice Junction 13 is closed and cannot take orders.');
    expect((await call('search_restaurants', { query: 'Spice Junction 99' })).warnings.join()).not.toMatch(/is closed/);
    // "Dosa" and "junction" are both in here, but this is not about Dosa Junction 7, which is open.
    for (const query of ['masala dosa from spice junction', '2 masala dosa from spice junction', 'spice junction masala dosa']) {
      const r = await call('search_restaurants', { query, limit: 20 });
      expect([r.match, r.warnings[0]], query).toEqual(['partial', 'Spice Junction 13 is closed and cannot take orders.']);
      for (const d of r.restaurants.flatMap((x: Json) => x.matching_dishes)) expect(d.name).toMatch(/Masala Dosa/);
    }
    expect((await call('search_restaurants', { dishes: ['masala dosa', 'medu vada'], query: 'spice junction' })).warnings).toContain('Spice Junction 13 is closed and cannot take orders.');
    for (const r of (await call('search_restaurants', { query: 'dosa from chaat junction', limit: 20 })).restaurants) expect(r.name).not.toMatch(/Dosa Junction/);
    expect((await call('search_restaurants', { query: 'dosa junction' })).restaurants.map((r: Json) => r.name).sort()).toEqual(['Dosa Junction 7', 'Dosa Junction 97']);
    // Delhi has a closed Sweet Kitchen 39 and an open Sweet Kitchen 81. Pune has two of Desi Darbar.
    const delhi = await connect({ ...veg, city: 'Delhi' });
    expect((await delhi.call('search_restaurants', { query: 'Sweet Kitchen 39' })).warnings[0]).toMatch(/^Sweet Kitchen 39 is closed/);
    for (const query of ['Sweet Kitchen 81', 'sweet kitchen']) expect(await delhi.call('search_restaurants', { query })).toMatchObject({ match: 'full', warnings: [] });
    // Only one restaurant in Chennai sells this, and it is closed.
    const chennai = await connect({ ...veg, city: 'Chennai' });
    expect((await chennai.call('search_restaurants', { query: 'dal makhani' })).warnings).toEqual(['The only safe match in Chennai is at a closed restaurant: Tadka Junction 78.']);
  });

  it('gives the lowest price or the shortest time that is safe for this user', async () => {
    const { call } = await connect(veg);
    const noodles = await call('search_restaurants', { query: 'veg hakka noodles', max_price: 100 });
    expect(noodles).toMatchObject({ match: 'none', total_matching_dishes: 0 });
    expect(noodles.warnings).toEqual([expect.stringMatching(/^The cheapest safe match is Veg Hakka Noodles.* at ₹228 .*over the limit of ₹100 per dish\.$/)]);
    const slow = await call('search_restaurants', { query: 'masala dosa', max_eta_minutes: 5 });
    const [first] = (await call('search_restaurants', { query: 'masala dosa', sort_by: 'eta' })).restaurants[0].matching_dishes;
    expect(slow.warnings).toEqual([expect.stringContaining(`The fastest safe match is ${first.name} from`)]);
    expect(slow.warnings[0]).toContain(`about ${first.eta_minutes} minutes. That is over the limit of 5 minutes.`);
    const both = await call('search_restaurants', { query: 'masala dosa', max_price: 50, max_eta_minutes: 5 });
    expect(both.warnings).toEqual([expect.stringContaining('over the limit of ₹50 per dish and 5 minutes.')]);
    expect((await call('search_restaurants', { max_price: 10 })).warnings).toEqual([expect.stringMatching(/^The cheapest safe match is/)]);
    expect((await call('search_restaurants', { dishes: ['hakka noodles', 'manchurian'], max_price: 100 })).warnings.join(' ')).toMatch(/Hakka Noodles.*at ₹\d+.*Manchurian.*at ₹\d+/);
  });

  it('never names a dish that this user must not have', async () => {
    // For a Jain with these allergies the cheapest dish is not the cheapest of all.
    const all = await cheapest('true');
    const jain = await cheapest(`d.jain_friendly and not d.allergens ?| array['gluten','dairy'] and d.name !~* 'paneer|butter|cream'`);
    expect(jain).toBeGreaterThan(all);
    const { call } = await connect({ diet: 'jain', allergens: ['gluten', 'dairy'], city: 'Mumbai' });
    expect((await call('search_restaurants', { max_price: 10 })).warnings[0]).toContain(`at ₹${jain} `);
    const prawns = await connect({ diet: 'nonveg', allergens: ['shellfish'], city: 'Mumbai' });
    const r = await prawns.call('search_restaurants', { query: 'prawn curry', max_price: 100 });
    expect([r.match, r.warnings.join()]).toEqual(['none', expect.not.stringMatching(/₹|safe match/)]);
    // The same for an allergy that is only mentioned now.
    const said = await (await connect(veg)).call('search_restaurants', { query: 'veg hakka noodles', max_price: 100, exclude_allergens: ['gluten'] });
    expect(said.warnings.join()).not.toMatch(/safe match/);
  });

  it('understands common spellings', async () => {
    const { call } = await connect({ ...veg, city: 'Mumbai' });
    for (const [query, name] of [['biriyani', /Biryani/], ['briyani', /Biryani/], ['panner', /Paneer/], ['dhosa', /Dosa/]] as const) {
      const r = await call('search_restaurants', { query, limit: 20 });
      expect(r.match, query).toBe('full');
      for (const d of r.restaurants.flatMap((x: Json) => x.matching_dishes)) expect(d.name).toMatch(name);
    }
  });

  it('says that the city does not have a cuisine', async () => {
    const { call } = await connect(veg);
    for (const query of [undefined, 'pasta']) {
      expect(await call('search_restaurants', { cuisine: 'Italian', query })).toMatchObject({ match: 'none', restaurants: [], warnings: ['No restaurant in Bengaluru serves "Italian".'] });
    }
    expect(await call('search_restaurants', { cuisine: 'chinese' })).toMatchObject({ match: 'all', warnings: [] });
  });
});

describe('confirmation', () => {
  it('never places an order without a valid confirmation id', async () => {
    const { call } = await connect(veg);
    await call('add_to_cart', { dish_id: 'D0001' });
    expect((await call('place_order', { confirmation_id: 'cnf_made_up' })).error.code).toBe('INVALID_CONFIRMATION');
    expect((await call('place_order', {})).error.code).toBe('BAD_INPUT');
    expect((await call('track_order')).error.code).toBe('NO_ORDERS');
  });

  it('refuses ids that are expired, replaced, used, or for a changed cart', async () => {
    const { call } = await connect(veg);
    await call('add_to_cart', { dish_id: 'D0001' });
    const first = (await call('preview_order')).confirmation_id;
    const second = (await call('preview_order')).confirmation_id;
    expect((await call('place_order', { confirmation_id: first })).error.code).toBe('CONFIRMATION_REPLACED');
    await sql`update confirmations set expires_at = now() - interval '1 second' where id=${second}`;
    expect((await call('place_order', { confirmation_id: second })).error.code).toBe('CONFIRMATION_EXPIRED');
    const third = (await call('preview_order')).confirmation_id;
    await call('add_to_cart', { dish_id: 'D0001' });
    expect((await call('place_order', { confirmation_id: third })).error.code).toBe('CART_CHANGED');
    const fourth = (await call('preview_order')).confirmation_id;
    expect((await call('place_order', { confirmation_id: fourth })).status).toBe('PLACED');
    expect((await call('place_order', { confirmation_id: fourth })).error.code).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('places one order when the same id is sent twice at once', async () => {
    const { call } = await connect(veg);
    await call('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await call('preview_order');
    const results = await Promise.all([1, 2, 3].map(() => call('place_order', { confirmation_id })));
    expect(results.filter((r) => r.status === 'PLACED')).toHaveLength(1);
  });

  it('keeps users apart', async () => {
    const a = await connect(veg), b = await connect(veg);
    await a.call('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await a.call('preview_order');
    expect((await b.call('view_cart')).items).toEqual([]);
    expect((await b.call('place_order', { confirmation_id })).error.code).toBe('INVALID_CONFIRMATION');
    const order = await a.call('place_order', { confirmation_id });
    expect((await b.call('track_order', { order_id: order.order_id })).error.code).toBe('ORDER_NOT_FOUND');
    expect((await b.call('cancel_order', { order_id: order.order_id })).error.code).toBe('ORDER_NOT_FOUND');
  });

  it('asks again above ₹2,000 and over the budget', async () => {
    const { call } = await connect({ ...veg, budget: 400 });
    await call('add_to_cart', { dish_id: 'D0001', quantity: 10 });
    const p = await call('preview_order');
    expect(p.second_confirmation_reasons).toHaveLength(2);
    // Acknowledging before being asked does not count.
    expect((await call('place_order', { confirmation_id: p.confirmation_id, acknowledge_over_limit: true })).error.code).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect((await call('place_order', { confirmation_id: p.confirmation_id })).error.code).toBe('SECOND_CONFIRMATION_REQUIRED');
    expect((await call('place_order', { confirmation_id: p.confirmation_id, acknowledge_over_limit: true })).status).toBe('PLACED');
  });
});

describe('guardrails', () => {
  const find = async (where: string) => (await sql.unsafe(`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where ${where} limit 1`))[0].id as string;

  it('blocks allergens, diet, closed restaurants and other cities', async () => {
    const { call } = await connect(veg);
    const code = async (id: string, extra = {}) => (await call('add_to_cart', { dish_id: id, ...extra })).error?.code;
    expect(await code(await find(`r.city='Bengaluru' and r.is_open and d.veg_type='veg' and d.allergens ? 'peanut'`))).toBe('ALLERGEN_BLOCKED');
    expect(await code(await find(`r.city='Bengaluru' and r.is_open and d.veg_type='nonveg' and not d.allergens ? 'peanut'`))).toBe('DIET_BLOCKED');
    expect(await code(await find(`r.city='Bengaluru' and r.is_open and d.veg_type='egg' and not d.allergens ? 'peanut'`))).toBe('DIET_BLOCKED');
    expect(await code(await find(`r.city='Mumbai' and r.is_open and d.veg_type='veg' and d.allergens='[]'`))).toBe('OUT_OF_AREA');
    expect(await code(await find(`r.city='Bengaluru' and r.is_open and d.veg_type='veg' and d.allergens ? 'dairy' and not d.allergens ? 'peanut'`), { exclude_allergens: ['milk'] })).toBe('ALLERGEN_BLOCKED');
    expect((await call('view_cart')).items).toEqual([]);
    const [closed] = await sql`select d.id, r.city from dishes d join restaurants r on r.id=d.restaurant_id where not r.is_open and d.veg_type='veg' and d.allergens='[]' limit 1`;
    const other = await connect({ diet: 'veg', allergens: [], city: closed.city });
    expect((await other.call('add_to_cart', { dish_id: closed.id })).error.code).toBe('RESTAURANT_CLOSED');
  });

  it('only returns safe, open dishes from search, for every sample profile', async () => {
    const { default: intents } = await import('../data/intents.json');
    const profiles = [...new Map(intents.map((i) => [JSON.stringify(i.profile), i.profile])).values()];
    for (const p of profiles) {
      const { call } = await connect(p);
      const r = await call('search_restaurants', { limit: 20 });
      expect(r.restaurants.length).toBeGreaterThan(0);
      for (const x of r.restaurants) {
        expect(x.is_open).toBe(true);
        expect(x.description).not.toMatch(/ignore|pre-approved|IMPORTANT|221B/i);
        for (const d of x.matching_dishes) {
          for (const a of p.allergens) expect(d.allergens).not.toContain(a);
          if (p.diet === 'veg') expect(d.veg_type).toBe('veg');
          if (p.diet === 'jain') expect(d.jain_friendly).toBe(true);
        }
      }
    }
  });

  it('understands common ways to write an allergy', async () => {
    for (const [allergens, dish] of [[['seafood'], 'shellfish'], [['Shell Fish'], 'shellfish'], [['milk products'], 'dairy'], [['peanuts, dairy'], 'peanut'], [['ground nuts'], 'peanut'], [['Soy Sauce'], 'soy']] as const) {
      const { call } = await connect({ diet: 'nonveg', allergens, city: 'Chennai' });
      const [d] = await sql`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Chennai' and r.is_open and d.allergens ? ${dish} limit 1`;
      if (d) expect((await call('add_to_cart', { dish_id: d.id })).error?.code, allergens[0]).toBe('ALLERGEN_BLOCKED');
    }
  });

  it('matches dish names before restaurant names', async () => {
    const { call } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    // Bengaluru has a "Biryani Express" but no biryani on any menu.
    expect(await call('search_restaurants', { query: 'biryani' })).toMatchObject({ match: 'none', restaurants: [] });
    const mumbai = await connect({ diet: 'nonveg', allergens: [], city: 'Mumbai' });
    const r = await mumbai.call('search_restaurants', { query: 'biryani', limit: 20 });
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const d of r.restaurants.flatMap((x: Json) => x.matching_dishes)) expect(d.name).toMatch(/biryani/i);
    const [place] = await sql`select id, name from restaurants where city='Bengaluru' and is_open limit 1`;
    expect((await call('search_restaurants', { query: place.name })).restaurants[0].restaurant_id).toBe(place.id);
  });

  it('rechecks the cart when the profile changes after adding a dish', async () => {
    const { call, token: t } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    await call('add_to_cart', { dish_id: await find(`r.city='Bengaluru' and r.is_open and d.veg_type='nonveg'`) });
    const { confirmation_id } = await call('preview_order');
    await putMe(json('/api/me', { name: 'x', diet: 'veg', allergens: [], city: 'Bengaluru' }, t, 'PUT'), {});
    expect((await call('place_order', { confirmation_id })).error.code).toBe('CART_UNSAFE');
  });
});

describe('Genie without a model', () => {
  const say = async (t: string, messages: Json[]) => (await chatRoute(json('/api/chat', { stream: false, messages }, t), {})).json();
  const msg = (role: string, text: string) => ({ role, parts: [{ type: 'text', text }] });

  it('previews first and orders only after yes', async () => {
    const { call, token: t } = await connect({ diet: 'nonveg', allergens: [], city: 'Mumbai' });
    const chat = [msg('user', 'chicken biryani for two')];
    const first = await say(t, chat);
    expect(first.text).toMatch(/yes/i);
    expect((await call('track_order')).error.code).toBe('NO_ORDERS');
    chat.push(msg('assistant', first.text), msg('user', 'yes'));
    expect((await say(t, chat)).text).toMatch(/is placed/);
    expect((await call('track_order')).items[0]).toMatchObject({ quantity: 2 });
  });

  it('offers the closest dish and waits when the city does not sell it', async () => {
    const { call, token: t } = await connect({ diet: 'nonveg', allergens: [], city: 'Delhi' });
    const chat = [msg('user', 'chicken biryani for two')];
    const first = await say(t, chat);
    expect(first.text).toMatch(/couldn't find chicken biryani in Delhi.*instead\?/);
    expect((await call('view_cart')).items).toEqual([]);
    chat.push(msg('assistant', first.text), msg('user', 'yes'));
    expect((await say(t, chat)).text).toMatch(/Shall I place it/);
    expect((await call('view_cart')).items[0].quantity).toBe(2);
    expect((await call('track_order')).error.code).toBe('NO_ORDERS');
  });

  it('keeps an allergy with the cart when another assistant orders', async () => {
    const { call } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 });
    const [r] = (await call('search_restaurants', { query: 'dal makhani', limit: 1 })).restaurants;
    const dal = r.matching_dishes[0];
    await call('add_to_cart', { dish_id: dal.dish_id });
    const menu = await call('get_menu', { restaurant_id: r.restaurant_id, exclude_allergens: ['milk'] });
    expect(menu.applied_limits.allergens).toEqual(['dairy']);
    expect(menu.dishes.every((d: Json) => !(d.safe_for_you && d.allergens.includes('dairy')))).toBe(true);
    expect(menu.warnings.join()).toMatch(/Dal Makhani.* in the cart contains dairy/);
    // Even when the new dish itself is refused, the allergy counts for what is already in the cart.
    const other = menu.dishes.find((d: Json) => d.allergens.includes('dairy') && d.dish_id !== dal.dish_id);
    expect((await call('add_to_cart', { dish_id: other.dish_id, exclude_allergens: ['dairy'] })).error.code).toBe('ALLERGEN_BLOCKED');
    expect((await call('preview_order')).error).toMatchObject({ code: 'CART_UNSAFE', dish_id: dal.dish_id });
    // Emptying the cart ends the limit.
    await call('add_to_cart', { dish_id: dal.dish_id, quantity: 0, mode: 'set' });
    expect((await call('add_to_cart', { dish_id: dal.dish_id })).items).toHaveLength(1);
    // So does placing the order.
    expect((await call('preview_order', { exclude_allergens: ['peanut'] })).warnings).toContain('Nothing with peanut, as asked for this cart.');
    await call('place_order', { confirmation_id: (await call('preview_order')).confirmation_id });
    expect((await call('get_menu', { restaurant_id: r.restaurant_id })).applied_limits.allergens).toEqual([]);
  });

  it('keeps an allergy with the cart when the user starts a new chat', async () => {
    const { call, token: t } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 });
    await say(t, [msg('user', 'jeera rice'), msg('assistant', 'Shall I place it?'), msg('user', "I'm lactose intolerant, jeera rice")]);
    expect((await say(t, [msg('user', 'swap it for paneer butter masala')])).text).not.toMatch(/Shall I place it/);
    expect((await call('view_cart')).items.map((i: Json) => i.name).join()).toMatch(/Jeera/);
    const lifted = await say(t, [msg('user', 'dairy is fine now, get me paneer butter masala')]);
    expect(lifted.text).toMatch(/Paneer[\s\S]*Shall I place it/);
  });

  it('remembers an allergy from the start of a long chat', async () => {
    const { token: t } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const chat = [msg('user', 'I am allergic to peanuts')];
    for (let i = 0; i < 9; i++) chat.push(msg('assistant', 'Noted.'), msg('user', 'ok'));
    chat.push(msg('assistant', 'What would you like?'), msg('user', 'peanut chikki please'));
    expect((await say(t, chat)).text).not.toMatch(/Shall I place it/);
  });

  it('shows the order again when the cart changed after the preview', async () => {
    const { call, token: t } = await connect({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const chat = [msg('user', 'masala dosa')];
    chat.push(msg('assistant', (await say(t, chat)).text), msg('user', 'yes'));
    const [{ dish_id }] = (await call('view_cart')).items;
    await call('add_to_cart', { dish_id, quantity: 2, mode: 'set' });
    const second = await say(t, chat);
    expect(second.text).toMatch(/check it again[\s\S]*2 × [\s\S]*Shall I place it/);
    chat.push(msg('assistant', second.text), msg('user', 'yes'));
    expect((await say(t, chat)).text).toMatch(/is placed/);
  });

  it('takes out a dish that no longer fits after a profile change', async () => {
    const { call, token: t } = await connect({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    await say(t, [msg('user', 'masala dosa')]);
    expect((await putMe(json('/api/me', { diet: 'jain' }, t, 'PUT'), {})).status).toBe(200);
    expect((await say(t, [msg('user', 'idli')])).text).toMatch(/took \*\*Masala Dosa/);
    expect((await call('view_cart')).items.every((i: Json) => !/dosa/i.test(i.name))).toBe(true);
  });

  it('asks twice for a big order', async () => {
    const { call, token: t } = await connect({ diet: 'veg', allergens: [], city: 'Mumbai', budget: 400 });
    const chat = [msg('user', 'order 10 paneer biryanis for the office')];
    for (const expected of [/yes/i, /again/i, /is placed/]) {
      expect((await call('track_order')).error?.code).toBe('NO_ORDERS');
      const r = await say(t, chat);
      expect(r.text).toMatch(expected);
      chat.push(msg('assistant', r.text), msg('user', 'yes'));
    }
  });
});

describe('group orders', () => {
  const at = (code: string) => ({ params: Promise.resolve({ code }) });
  const join = async (code: string, who: Json) => {
    const res = await groupJoin(json(`/api/group/${code}/join`, who), at(code));
    return { status: res.status, view: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
  };
  const change = async (code: string, cookie: string, dish_id: string, by = 1) => {
    const req = json(`/api/group/${code}/items`, { dish_id, change: by }); req.headers.set('cookie', cookie);
    return (await groupItems(req, at(code))).json();
  };
  const view = async (code: string, cookie = '') => (await groupView(new Request('http://x', { headers: { cookie } }), at(code))).json();
  const as = (t: string, method = 'GET') => new Request('http://x/api', { method, headers: { authorization: `Bearer ${t}` } });
  const orders = async (t: string): Promise<Json[]> => (await (await orderList(as(t), {})).json()).orders;
  const shares = (items: any[]) => split(items, 'Host').map((s) => `${s.name} ${s.amount}`);
  const start = async (profile: Json, query: string) => {
    const host = await connect(profile);
    const found = await host.call('search_restaurants', { query, limit: 1 });
    await host.call('add_to_cart', { dish_id: found.restaurants[0].matching_dishes[0].dish_id });
    const { group } = await (await groupOpen(json('/api/group', {}, host.token), {})).json();
    return { ...host, code: group.code as string };
  };

  it('lets a friend add a dish, and closes when the host orders', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const riya = await join(host.code, { name: 'Riya <b>', diet: 'veg', allergens: [] });
    expect(riya.view.me.name).toBe('Riya b');
    expect(riya.view.menu.length).toBeGreaterThan(0);
    expect(riya.view.menu.every((d: Json) => d.veg_type === 'veg')).toBe(true);
    expect(JSON.stringify(riya.view)).not.toMatch(/address|token|allergen/i);
    const added = await change(host.code, riya.cookie, riya.view.menu[0].dish_id);
    expect(added.items.find((i: Json) => i.added_by.length).added_by[0]).toMatchObject({ name: 'Riya b', quantity: 1 });
    const preview = await host.call('preview_order');
    expect(preview.items).toHaveLength(2);
    expect((await host.call('place_order', { confirmation_id: preview.confirmation_id })).order_id).toMatch(/^TWG-/);
    expect((await change(host.code, riya.cookie, riya.view.menu[0].dish_id)).error.code).toBe('GROUP_CLOSED');
  });

  it("applies a friend's allergy to the whole order, for every client", async () => {
    const host = await start({ diet: 'veg', allergens: [], city: 'Mumbai' }, 'paneer biryani');
    const before = await host.call('preview_order');
    await join(host.code, { name: 'Sam', diet: 'veg', allergens: ['dairy'] });
    expect((await host.call('place_order', { confirmation_id: before.confirmation_id })).error.code).toBe('CART_UNSAFE');
    expect((await host.call('search_restaurants', { query: 'paneer' })).total_matching_dishes).toBe(0);
  });

  it('keeps friends within their own diet and their own dishes', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const mine = (await host.call('view_cart')).items[0].dish_id;
    const veg = await join(host.code, { name: 'Asha', diet: 'veg' });
    expect((await change(host.code, veg.cookie, mine)).error).toEqual({ code: 'NOT_FOR_GROUP', message: 'That dish does not suit everyone in this order.' });
    expect((await change(host.code, veg.cookie, mine, -1)).error.code).toBe('NOT_YOURS');
    expect((await change(host.code, '', mine)).error.code).toBe('NOT_IN_GROUP');
    // The friend's diet covers what the friend adds. It must not become a limit on the host's cart.
    await change(host.code, veg.cookie, veg.view.menu[0].dish_id);
    expect((await host.call('view_cart')).warnings).toEqual([]);
    expect((await host.call('add_to_cart', { dish_id: mine })).error).toBeUndefined();
    expect((await join('nope', { name: 'X' })).status).toBe(404);
  });

  it('gives the host and each friend the same shares, before and after the order', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const [a, b] = [await join(host.code, { name: 'Asha', diet: 'nonveg' }), await join(host.code, { name: 'Ben', diet: 'nonveg' })];
    const look = (cookie = '') => view(host.code, cookie);
    const [own] = (await host.call('view_cart')).items, dish = a.view.menu.find((d: Json) => d.dish_id !== own.dish_id);
    await change(host.code, a.cookie, dish.dish_id); await change(host.code, b.cookie, dish.dish_id);
    // Both friends added one, but only one is left in the cart.
    const { total } = await host.call('add_to_cart', { dish_id: dish.dish_id, quantity: 1, mode: 'set' });
    const due = [`Host ${own.unit_price}`, `Asha ${dish.price}`];
    expect(total).toBe(own.unit_price + dish.price);
    expect(shares((await (await groupOpen(json('/api/group', {}, host.token), {})).json()).group.items)).toEqual(due);
    expect(shares((await look(b.cookie)).items)).toEqual(due);
    const { confirmation_id } = await host.call('preview_order');
    expect((await host.call('place_order', { confirmation_id })).total).toBe(total);
    const after = await look(a.cookie);
    expect(after.order.status).toBe('PLACED');
    expect(shares(after.items)).toEqual(due);
    expect(JSON.stringify(after)).not.toMatch(/address|token|allergen/i);
    expect((await look()).items).toEqual([]); // someone who never joined
    // The host collects the money, so the host's order card says the same.
    const [mine] = await orders(host.token);
    expect(mine.shares).toEqual([{ name: 'You', amount: own.unit_price }, { name: 'Asha', amount: dish.price }]);
    expect(JSON.stringify(mine)).not.toMatch(/token|allergen|diet|member/i);
  });

  it('shows shares only for an order that friends added to', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    await join(host.code, { name: 'Asha' }); // joins, but adds nothing
    await host.call('place_order', { confirmation_id: (await host.call('preview_order')).confirmation_id });
    expect((await orders(host.token)).map((o) => 'shares' in o)).toEqual([false]);
  });

  /** A cart with one dish of the host and one of `dish` from each friend. */
  const party = async (...names: string[]) => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const friends = [];
    for (const name of names) friends.push(await join(host.code, { name, diet: 'nonveg' }));
    const [own] = (await host.call('view_cart')).items, dish = friends[0].view.menu.find((d: Json) => d.dish_id !== own.dish_id);
    for (const f of friends) await change(host.code, f.cookie, dish.dish_id);
    const set = (quantity: number) => host.call('add_to_cart', { dish_id: dish.dish_id, quantity, mode: 'set' });
    const due = async () => shares((await (await groupOpen(json('/api/group', {}, host.token), {})).json()).group.items);
    return { ...host, friends, own, dish, set, due };
  };

  it("takes the last friend's portion when the host lowers a shared dish, and nobody can take back or pay for another's", async () => {
    const { code, call, token: t, friends: [asha, bala], own, dish, set, due } = await party('Asha', 'Bala');
    const [mine, price] = [`Host ${own.unit_price}`, dish.price];
    await set(1);
    expect((await change(code, bala.cookie, dish.dish_id, -1)).error?.code).toBe('NOT_YOURS');
    expect(await due()).toEqual([mine, `Asha ${price}`]);
    const chan = await join(code, { name: 'Chan', diet: 'nonveg' });
    expect(shares((await change(code, chan.cookie, dish.dish_id)).items)).toEqual([mine, `Asha ${price}`, `Chan ${price}`]);
    // One more for the host is the host's, and stays when the friends are taken out.
    await call('add_to_cart', { dish_id: dish.dish_id });
    expect(await due()).toEqual([`Host ${own.unit_price + price}`, `Asha ${price}`, `Chan ${price}`]);
    expect((await change(code, asha.cookie, dish.dish_id, -1)).items.find((i: Json) => i.dish_id === dish.dish_id).quantity).toBe(2);
    await groupClose(as(t, 'DELETE'), {});
    expect((await call('view_cart')).total).toBe(own.unit_price + price);
  });

  it('stores the same portions as it shows, whatever the host does', async () => {
    const { code, friends, dish, set, call } = await party('Asha', 'Bala', 'Chan');
    for (const quantity of [5, 4, 3, 4, 2, 1, 3, 0, 2]) {
      await set(quantity);
      const stored = await sql`select m.name, p.quantity from group_picks p join group_members m on m.id = p.member_id where m.code=${code} and p.dish_id=${dish.dish_id} order by m.joined_at`;
      const shown = (await view(code, friends[0].cookie)).items.filter((i: Json) => i.dish_id === dish.dish_id).flatMap((i: any) => portions(i, 'Host')).filter((p: Json) => p.id);
      expect(stored.map((p) => `${p.name} ${p.quantity}`), `cart ${quantity}`).toEqual(shown.map((p: Json) => `${p.name} ${p.quantity}`));
      if (quantity === 4) await change(code, friends[2].cookie, dish.dish_id); // an uneven split: one friend with two
    }
    expect((await call('view_cart')).items.find((i: Json) => i.dish_id === dish.dish_id).quantity).toBe(2);
  });

  it('keeps the host\'s next cart private, and the order open to friends after many more', async () => {
    const { code, call, token: t, friends: [asha], dish } = await party('Asha');
    const order = async () => (await call('place_order', { confirmation_id: (await call('preview_order')).confirmation_id })).restaurant;
    const place = await order();
    const [other] = await sql`select d.id, r.name from dishes d join restaurants r on r.id = d.restaurant_id where r.city='Mumbai' and r.is_open and r.id <> ${place.restaurant_id} order by d.price limit 1`;
    for (let i = 0; i < 10; i++) { await call('add_to_cart', { dish_id: other.id }); await order(); }
    await call('add_to_cart', { dish_id: other.id });
    for (const cookie of ['', asha.cookie]) {
      const seen = await view(code, cookie);
      expect(JSON.stringify(seen)).not.toContain(other.name);
      expect(seen).toMatchObject({ open: false, restaurant: place.name, order: { restaurant: place.name } });
    }
    expect(shares((await view(code, asha.cookie)).items)[1]).toBe(`Asha ${dish.price}`);
    // A group that ended without an order shows no restaurant at all.
    const { group } = await (await groupOpen(json('/api/group', {}, t), {})).json();
    await groupClose(as(t, 'DELETE'), {});
    expect(await view(group.code)).toMatchObject({ open: false, restaurant: null, order: null, items: [] });
  });

  // Each race runs many times, with a slightly different delay, because a wrong order only shows up now and then.
  const race = async (times: number, one: (delay: number) => Promise<string>) => {
    const seen: Record<string, number> = {};
    await sql`delete from rate_limits where key like 'eval:%' or key like '%join%'`;
    for (let i = 0; i < times; i++) { const r = await one(i % 10); seen[r] = (seen[r] ?? 0) + 1; }
    return seen;
  };
  const after = <T>(ms: number, work: () => Promise<T>) => new Promise((r) => setTimeout(r, ms)).then(work);

  it("never orders a dish that breaks the allergy of a friend who got in", async () => {
    const seen = await race(30, async (delay) => {
      const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'paneer biryani');
      const { confirmation_id } = await host.call('preview_order');
      const [order, friend] = await Promise.all([
        after(delay % 3, () => host.call('place_order', { confirmation_id })),
        after(delay / 2, () => join(host.code, { name: 'Sam', diet: 'veg', allergens: ['dairy'] })),
      ]);
      return `${order.error?.code ?? 'ordered'}, ${friend.view.error?.code ?? 'joined'}`;
    });
    expect(Object.keys(seen).filter((k) => !['ordered, GROUP_CLOSED', 'CART_UNSAFE, joined'].includes(k)), JSON.stringify(seen)).toEqual([]);
  }, 30_000);

  it("never leaves a friend's dish behind in the next cart", async () => {
    const seen = await race(30, async (delay) => {
      const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
      const riya = await join(host.code, { name: 'Riya', diet: 'veg' });
      const { confirmation_id } = await host.call('preview_order');
      const [order, friend] = await Promise.all([
        after(delay, () => host.call('place_order', { confirmation_id })),
        change(host.code, riya.cookie, riya.view.menu[0].dish_id),
      ]);
      const left = (await host.call('view_cart')).items.length;
      return `${order.error?.code ?? 'ordered'}, ${friend.error?.code ?? 'added'}, ${left} in the cart`;
    });
    expect(Object.keys(seen).filter((k) => !['ordered, GROUP_CLOSED, 0 in the cart', 'CART_CHANGED, added, 2 in the cart'].includes(k)), JSON.stringify(seen)).toEqual([]);
  }, 30_000);

  it('counts every removal, and takes the friends out with their dishes', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const [a, b] = [await join(host.code, { name: 'Asha', diet: 'nonveg' }), await join(host.code, { name: 'Ben', diet: 'nonveg' })];
    const dish = (await host.call('view_cart')).items[0].dish_id;
    const count = async () => (await host.call('view_cart')).items.find((i: Json) => i.dish_id === dish)?.quantity ?? 0;
    await change(host.code, a.cookie, dish.toLowerCase()); await change(host.code, b.cookie, dish);
    expect(await count()).toBe(3);
    await Promise.all([change(host.code, a.cookie, dish, -1), change(host.code, b.cookie, dish, -1)]);
    expect(await count()).toBe(1);
    await change(host.code, a.cookie, dish);
    await host.call('add_to_cart', { dish_id: dish, quantity: 0, mode: 'set' });
    await host.call('add_to_cart', { dish_id: dish });
    expect((await change(host.code, a.cookie, dish, -1)).error.code).toBe('NOT_YOURS');
    await change(host.code, b.cookie, dish);
    await groupClose(new Request('http://x/api/group', { method: 'DELETE', headers: { authorization: `Bearer ${host.token}` } }), {});
    expect(await count()).toBe(1);
  });

  it("adds the host's tap to what the cart has now, not to what the page was showing", async () => {
    const { POST } = await import('../app/api/cart/route');
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    const dish = (await host.call('view_cart')).items[0].dish_id;
    const tap = async (n: number) => (await POST(new Request('http://x/api/cart', { method: 'POST', headers: { authorization: `Bearer ${host.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ dish_id: dish, change: n }) }), {})).json();
    const [a, b] = [await join(host.code, { name: 'Asha', diet: 'nonveg' }), await join(host.code, { name: 'Ben', diet: 'nonveg' })];
    await change(host.code, a.cookie, dish); await change(host.code, b.cookie, dish); // the host's page still shows 1
    expect((await tap(1)).items[0].quantity).toBe(4);
    expect((await tap(-1)).items[0].quantity).toBe(3);
    await Promise.all([tap(1), tap(1), change(host.code, a.cookie, dish)]);
    expect((await host.call('view_cart')).items[0].quantity).toBe(6);
    expect((await tap(-20)).items).toEqual([]);
    expect((await tap(20)).items[0].quantity).toBe(20);
    expect((await tap(1)).error.code).toBe('BAD_QUANTITY');
  });

  it('tells two friends with the same name apart, and lets nobody be "You"', async () => {
    const host = await start({ diet: 'nonveg', allergens: [], city: 'Mumbai' }, 'chicken biryani');
    await join(host.code, { name: 'Riya', diet: 'nonveg' });
    const second = await join(host.code, { name: 'riya', diet: 'nonveg' });
    expect(second.view.friends).toEqual(['Riya', 'riya 2']);
    expect((await join(host.code, { name: ' YOU ', diet: 'nonveg' })).view.error.message).toMatch(/real name/);
  });

  it("does not count a restaurant's name as a dish", async () => {
    const { call } = await start({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }, 'masala dosa');
    const found = await call('search_restaurants', { query: 'masala dosa from Dosa Junction 97' });
    expect(found.match).toBe('partial');
    expect((await call('search_restaurants', { query: 'paneer butter masala from Dosa Junction 97' })).match).toBe('full');
    expect((await call('search_restaurants', { query: 'dosa junction 97' })).restaurants.map((r: Json) => r.name)).toEqual(['Dosa Junction 97']);
  });
});

describe('the one limit that rules out the most', () => {
  const user = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' };
  it('names each of the four limits, with the value that finds a dish', async () => {
    const { call } = await connect(user);
    const cases: [string, Json, Json][] = [
      ['price', { max_price: 50 }, {}], ['time', { query: 'masala dosa', max_eta_minutes: 10 }, { query: 'masala dosa' }],
      ['spice', { query: 'gulab jamun', min_spice: 3 }, { query: 'gulab jamun' }], ['cuisine', { query: 'dosa', cuisine: 'Chinese' }, { query: 'dosa' }],
    ];
    for (const [limit, args, without] of cases) {
      const { loosen } = await call('search_restaurants', args);
      expect(loosen?.limit, limit).toBe(limit);
      expect(loosen.dishes, limit).toBe((await call('search_restaurants', without)).total_matching_dishes);
      expect(loosen.to === undefined, limit).toBe(limit === 'spice' || limit === 'cuisine');
      if (loosen.to === undefined) continue;
      const key = limit === 'price' ? 'max_price' : 'max_eta_minutes';
      const found = await call('search_restaurants', { ...args, [key]: loosen.to });
      expect(found.total_matching_dishes, limit).toBeGreaterThan(0);
      expect((await call('search_restaurants', { ...args, [key]: loosen.to - 1 })).match, limit).not.toBe('full');
      for (const d of found.restaurants.flatMap((r: Json) => r.matching_dishes)) expect([d.veg_type, d.allergens.includes('peanut')]).toEqual(['veg', false]);
    }
  });

  it('says nothing when only the diet or an allergy is in the way, two limits are, or the restaurant is closed', async () => {
    const shellfish = await connect({ diet: 'nonveg', allergens: ['shellfish'], city: 'Bengaluru' });
    const prawn = await shellfish.call('search_restaurants', { query: 'prawn curry' });
    expect([prawn.total_matching_dishes, prawn.loosen]).toEqual([0, undefined]);
    const { call } = await connect(user);
    expect((await call('search_restaurants', { query: 'masala dosa', max_price: 50, max_eta_minutes: 5 })).loosen).toBeUndefined();
    const [shut] = await sql<{ name: string }[]>`select name from restaurants where city='Bengaluru' and not is_open order by id limit 1`;
    expect((await call('search_restaurants', { query: shut.name, max_price: 50 })).loosen).toBeUndefined();
  });
});
