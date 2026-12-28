import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as cartRoute } from '../app/api/cart/route';
import { POST as chatRoute } from '../app/api/chat/route';
import { POST as groupOpen } from '../app/api/group/route';
import { GET as groupView } from '../app/api/group/[code]/route';
import { POST as groupItems } from '../app/api/group/[code]/items/route';
import { POST as groupJoin } from '../app/api/group/[code]/join/route';
import { GET as menuRoute } from '../app/api/menu/route';
import { createUser, issueToken } from '../lib/auth';
import { addToCart, previewOrder, placeOrder, viewCart } from '../lib/commerce';
import { db } from '../lib/db';
import { dishProblems, type Constraints, type Dish } from '../lib/domain';
import type { CartMenu } from '../lib/menu';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://twiggy@localhost:5432/twiggy_test';
for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']) delete process.env[k];

type Json = Record<string, any>;
const request = (path: string, token?: string, data?: unknown, cookie?: string) => new Request(`http://test${path}`, {
  method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(cookie && { cookie }) },
});
async function person(profile: Json) {
  const user = await createUser({ city: 'Bengaluru', ...profile }, { kind: 'eval' });
  const token = await issueToken(user.id, 'session', 1);
  const add = async (dish_id: string, change = 1): Promise<Json> => { const res = await cartRoute(request('/api/cart', token, { dish_id, change }), {}); return { status: res.status, ...(await res.json()) }; };
  const menu = async (query = ''): Promise<CartMenu> => { const res = await menuRoute(request(`/api/menu${query}`, token), {}); expect(res.status).toBe(200); return res.json(); };
  const say = async (text: string) => (await chatRoute(request('/api/chat', token, { messages: [{ role: 'user', parts: [{ type: 'text', text }] }] }), {})).text();
  return { user, token, add, menu, say };
}
let sql: Awaited<ReturnType<typeof db>>;
/** Every dish of a restaurant, and the ones that these limits leave. */
const all = (place: string) => sql<Dish[]>`select * from dishes where restaurant_id=${place}`;
const fits = async (place: string, c: Constraints) => (await all(place)).filter((d) => !dishProblems(d, c).length).map((d) => d.id).sort();
const ids = (m: { dishes: { dish_id: string }[] }) => m.dishes.map((d) => d.dish_id).sort();
/** Dosa, idli and vada: open, with meat, dairy and gluten on the menu. */
const PLACE = 'R001';
let veg: Dish;

beforeAll(async () => {
  sql = await db();
  veg = (await all(PLACE)).find((d) => d.veg_type === 'veg' && d.jain_friendly && !d.allergens.length)!;
});
afterAll(() => sql.end());

describe('the menu of the restaurant in the cart', () => {
  it('needs a login', async () => {
    for (const token of [undefined, 'twg_wrong']) expect((await menuRoute(request(`/api/menu?restaurant=${PLACE}`, token), {})).status).toBe(401);
  });

  it('shows exactly the dishes that the profile allows, and counts the others', async () => {
    for (const p of [{ diet: 'veg', allergens: ['peanut'] }, { diet: 'jain' }, { diet: 'nonveg', allergens: ['dairy', 'gluten'] }, { diet: 'nonveg' }, { diet: 'veg', allergens: ['sesame', 'rice'] }] as Json[]) {
      const { add, menu } = await person(p);
      const cart = await add((await all(PLACE)).find((d) => !dishProblems(d, { diet: p.diet, allergens: p.allergens ?? [] }).length)!.id);
      expect(cart.status).toBe(200);
      const m = await menu();
      expect(ids(m)).toEqual(await fits(PLACE, { diet: p.diet, allergens: p.allergens ?? [] }));
      expect(m.hidden).toBe(25 - m.dishes.length);
      expect(m.checked).toMatchObject({ diet: p.diet, allergens: p.allergens ?? [], friends: false });
      expect(m.checked.unlabelled).toEqual((p.allergens ?? []).filter((a: string) => ['sesame', 'rice'].includes(a)));
    }
  });

  it('decides like add_to_cart: what it shows can be added, and what it hides is refused', async () => {
    const { user, add, menu } = await person({ diet: 'veg', allergens: ['dairy', 'tree_nut'] });
    await add(veg.id);
    const shown = ids(await menu());
    expect(shown.length).toBeGreaterThan(1);
    for (const d of await all(PLACE)) expect([d.id, (await add(d.id)).status]).toEqual([d.id, shown.includes(d.id) ? 200 : 422]);
    expect((await viewCart({ user })).items.map((i) => i.dish_id).sort()).toEqual(shown);
  });

  it('keeps to a limit that was said in the chat, also after that chat', async () => {
    const { menu, say } = await person({ diet: 'nonveg' });
    await say('one lemon rice, and my friend is allergic to gluten and dairy');
    const m = await menu();
    expect([...m.checked.allergens].sort()).toEqual(['dairy', 'gluten']);
    expect(m.hidden).toBeGreaterThan(0);
    expect(ids(m)).toEqual(await fits(m.restaurant.restaurant_id, { diet: 'nonveg', allergens: ['dairy', 'gluten'] }));
  });

  it('counts the allergies of friends, and says so. A friend’s diet is only for their own dishes', async () => {
    const { token, add, menu } = await person({ diet: 'nonveg' });
    await add(veg.id);
    const { group } = await (await groupOpen(request('/api/group', token, {}), {})).json();
    const params = { params: Promise.resolve({ code: group.code }) };
    const joined = await groupJoin(request(`/api/group/${group.code}/join`, undefined, { name: 'Ravi', diet: 'veg', allergens: ['gluten'] }), params);
    const m = await menu();
    expect(ids(m)).toEqual(await fits(PLACE, { diet: 'nonveg', allergens: ['gluten'] }));
    expect(m.checked).toMatchObject({ allergens: ['gluten'], friends: true });
    // The friend sees the same list, with the friend's own diet on top, and nobody's allergies.
    const view = await (await groupView(request(`/api/group/${group.code}`, undefined, undefined, joined.headers.get('set-cookie')!.split(';')[0]), params)).json();
    expect(ids({ dishes: view.menu })).toEqual(await fits(PLACE, { diet: 'veg', allergens: ['gluten'] }));
    expect(view.hidden).toBe(25 - view.menu.length);
    expect(view.menu.map((d: Json) => d.dish_id)).toEqual(m.dishes.filter((d) => d.veg_type === 'veg').map((d) => d.dish_id));
    expect(JSON.stringify(view)).not.toMatch(/gluten|allerg/);
  });
});

describe('whose cart it is', () => {
  it('never shows the cart of somebody else', async () => {
    const [asha, bala] = [await person({ diet: 'veg' }), await person({ diet: 'veg' })];
    await asha.add(veg.id, 3);
    const other = (await sql<{ id: string }[]>`select id from restaurants where city='Bengaluru' and is_open and id <> ${PLACE} order by id limit 1`)[0].id;
    // Bala's cart is empty: no menu without a restaurant, and an empty cart with the one that Asha is ordering from.
    const none = await menuRoute(request('/api/menu', bala.token), {});
    expect([none.status, (await none.json()).error.code]).toEqual([409, 'NO_RESTAURANT']);
    const m = await bala.menu(`?restaurant=${PLACE}`);
    expect([m.restaurant.restaurant_id, m.cart.items, m.cart.total]).toEqual([PLACE, [], 0]);
    // Asha's own cart decides which menu she gets, because one order comes from one restaurant.
    const own = await asha.menu(`?restaurant=${other}`);
    expect([own.restaurant.restaurant_id, own.cart.items.map((i) => [i.dish_id, i.quantity])]).toEqual([PLACE, [[veg.id, 3]]]);
    expect((await menuRoute(request('/api/menu?restaurant=R999', bala.token), {})).status).toBe(404);
  });

  it('only changes the cart. An order shown before the change can no longer be placed', async () => {
    const { user, add, menu } = await person({ diet: 'veg' });
    await add(veg.id);
    const { confirmation_id } = await previewOrder({ user });
    const side = (await menu()).dishes.find((d) => d.course === 'Sides and snacks')!;
    expect((await add(side.dish_id)).items).toHaveLength(2);
    await expect(placeOrder({ user }, { confirmation_id })).rejects.toMatchObject({ code: 'CART_CHANGED' });
    expect(await sql`select 1 from orders where user_id=${user.id}`).toHaveLength(0);
  });

  it('keeps an allergy said in the chat when a tap takes the last dish out, and forgets the amount for that order', async () => {
    const { user, add, menu, say } = await person({ diet: 'nonveg', budget: 1000 });
    await say('chole bhature please under 600, I am allergic to dairy');
    const before = await menu();
    expect(before.checked.allergens).toEqual(['dairy']);
    expect(before.budget).toEqual({ amount: 600, name: 'your ₹600' });
    const [item] = (await viewCart({ user })).items;
    expect((await add(item.dish_id, -item.quantity)).items).toHaveLength(0);
    const after = await menu(`?restaurant=${before.restaurant.restaurant_id}`);
    expect(ids(after)).toEqual(ids(before));
    expect(after.checked.allergens).toEqual(['dairy']);
    expect(after.budget).toEqual({ amount: 1000, name: 'budget' });
    // The next dish is checked too, and an order ends it.
    const [milky] = (await all(before.restaurant.restaurant_id)).filter((d) => d.allergens.includes('dairy'));
    expect((await add(milky.id)).error.code).toBe('ALLERGEN_BLOCKED');
    await add(before.dishes[0].dish_id);
    await placeOrder({ user }, { confirmation_id: (await previewOrder({ user })).confirmation_id });
    expect((await menu(`?restaurant=${before.restaurant.restaurant_id}`)).checked.allergens).toEqual([]);
  });

  it('keeps the host’s allergy when a friend takes the last dish out', async () => {
    const { user, token, add, menu, say } = await person({ diet: 'nonveg' });
    await say('one lemon rice, I am allergic to dairy');
    const { group } = await (await groupOpen(request('/api/group', token, {}), {})).json();
    const params = { params: Promise.resolve({ code: group.code }) };
    const joined = await groupJoin(request(`/api/group/${group.code}/join`, undefined, { name: 'Ravi', diet: 'veg', allergens: [] }), params);
    const cookie = joined.headers.get('set-cookie')!.split(';')[0];
    const [item] = (await viewCart({ user })).items;
    const place = (await menu()).restaurant.restaurant_id;
    const friend = (change: number) => groupItems(request(`/api/group/${group.code}/items`, undefined, { dish_id: item.dish_id, change }, cookie), params);
    expect((await friend(1)).status).toBe(200);
    await add(item.dish_id, -item.quantity);
    expect((await friend(-1)).status).toBe(200);
    expect((await viewCart({ user })).items).toHaveLength(0);
    expect((await menu(`?restaurant=${place}`)).checked.allergens).toEqual(['dairy']);
  });

  it('tells a person, not an assistant, why a dish from another restaurant is refused', async () => {
    const { add } = await person({ diet: 'veg' });
    await add(veg.id);
    const [other] = await sql<{ id: string }[]>`select d.id from dishes d join restaurants r on r.id=d.restaurant_id
      where r.city='Bengaluru' and r.is_open and r.id<>${PLACE} and d.veg_type='veg' order by d.id limit 1`;
    const [{ name }] = await sql<{ name: string }[]>`select name from restaurants where id=${PLACE}`;
    expect((await add(other.id)).error).toEqual({ code: 'DIFFERENT_RESTAURANT', message: `Your cart has dishes from ${name}. One order can only come from one restaurant.` });
  });

  it('counts a tap of the user and a tap of a friend at the same moment', async () => {
    const { user, add } = await person({ diet: 'veg' });
    await add(veg.id);
    await Promise.all([add(veg.id, 2), addToCart({ user }, { dish_id: veg.id, quantity: 1 }), add(veg.id, 1)]);
    expect((await viewCart({ user })).items[0].quantity).toBe(5);
  });
});

describe('the order of the list', () => {
  it('has meals, then sides, then sweets, the best rated first and all sizes of a dish together', async () => {
    const { menu } = await person({ diet: 'nonveg' });
    for (const { id } of await sql<{ id: string }[]>`select distinct on (cuisine) id from restaurants where city='Bengaluru' order by cuisine, id`) {
      const { dishes } = await menu(`?restaurant=${id}`);
      expect(dishes).toHaveLength(25);
      const blocks = dishes.filter((d, i) => d.dish !== dishes[i - 1]?.dish);
      expect(new Set(blocks.map((d) => d.dish)).size).toBe(blocks.length);
      const order = blocks.map((d) => ['Meals', 'Sides and snacks', 'Sweets'].indexOf(d.course));
      expect(order).toEqual([...order].sort());
      for (const [i, d] of blocks.entries()) if (blocks[i + 1]?.course === d.course) expect(d.rating).toBeGreaterThanOrEqual(blocks[i + 1].rating);
      for (const [i, d] of dishes.entries()) if (dishes[i + 1]?.dish === d.dish) expect(d.rating).toBeGreaterThanOrEqual(dishes[i + 1].rating);
    }
  });

  it('says why nothing can be added', async () => {
    const { add, menu } = await person({ diet: 'veg' });
    const [shut] = await sql<{ id: string; name: string }[]>`select id, name from restaurants where not is_open and city='Bengaluru' limit 1`;
    const [far] = await sql<{ id: string; name: string }[]>`select id, name from restaurants where is_open and city='Delhi' limit 1`;
    expect((await menu(`?restaurant=${far.id}`)).stopped).toBe(`${far.name} doesn’t deliver to Bengaluru, so you can’t add dishes.`);
    if (shut) expect((await menu(`?restaurant=${shut.id}`)).stopped).toBe(`${shut.name} is closed right now, so you can’t add dishes.`);
    await add(veg.id);
    expect((await menu()).stopped).toBe(null);
  });
});
