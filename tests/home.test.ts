import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as chatRoute } from '../app/api/chat/route';
import { POST as groupOpen } from '../app/api/group/route';
import { POST as groupJoin } from '../app/api/group/[code]/join/route';
import { GET as homeRoute } from '../app/api/home/route';
import { createUser, issueToken, updateProfile, type User } from '../lib/auth';
import { addToCart, placeOrder, previewOrder, viewCart } from '../lib/commerce';
import { db } from '../lib/db';
import { dishProblems, type Dish } from '../lib/domain';
import { goodNow, hourInIndia, kindOf, type GoodNow } from '../lib/home';
import { MENU } from '../lib/read';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://twiggy@localhost:5432/twiggy_test';
for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']) delete process.env[k];

type Json = Record<string, any>;
const request = (path: string, token?: string, data?: unknown) => new Request(`http://test${path}`, {
  method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined, headers: { ...(token && { authorization: `Bearer ${token}` }) },
});
async function person(profile: Json) {
  const user = await createUser(profile, { kind: 'eval' });
  const token = await issueToken(user.id, 'session', 1);
  const home = async (): Promise<GoodNow> => { const res = await homeRoute(request('/api/home', token), {}); expect(res.status).toBe(200); return res.json(); };
  return { user, token, home };
}
const HOURS = [2, 8, 13, 17, 21];
const CITY = 'Testpur'; // a small town of its own, so that the other tests keep their restaurants
let sql: Awaited<ReturnType<typeof db>>;
const clear = async () => {
  await sql`delete from orders where restaurant_id like 'RT%'`;
  await sql`delete from cart_items where dish_id like 'DT%'`;
  await sql`update carts set restaurant_id = null where restaurant_id like 'RT%'`;
  await sql`delete from dishes where id like 'DT%'`;
  await sql`delete from restaurants where id like 'RT%'`;
};
beforeAll(async () => {
  sql = await db();
  await clear();
  for (const [id, name, open] of [['RT1', 'Dosa Point 901', true], ['RT2', 'Royal Hub 902', false], ['RT3', 'Desi Cafe 903', true]] as const) {
    await sql`insert into restaurants values (${id}, ${name}, ${CITY}, 'South Indian', 'Fresh food.', 12.97, 77.6, 4.5, '10:00-23:00', ${open}, 2)`;
  }
  for (const [id, place, name, price, rating] of [['DT1', 'RT1', 'Masala Dosa (Regular)', 90, 4.1], ['DT2', 'RT1', 'Masala Dosa (Large)', 260, 4.9], ['DT3', 'RT2', 'Idli Sambar', 80, 5], ['DT4', 'RT3', 'Veg Thali', 150, 4.6]] as const) {
    await sql`insert into dishes values (${id}, ${place}, ${name}, 'veg', false, 2, '[]', ${price}, 15, ${rating})`;
  }
});
afterAll(async () => { await clear(); await sql.end(); });

describe('the home screen', () => {
  it('needs a login', async () => {
    expect((await homeRoute(request('/api/home'), {})).status).toBe(401);
    expect((await homeRoute(request('/api/home', 'twg_wrong'), {})).status).toBe(401);
  });

  it('shows only dishes that this user can order right now, each from another restaurant', async () => {
    const people = [
      { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }, { diet: 'jain', city: 'Delhi' }, { diet: 'nonveg', city: 'Hyderabad' },
      { diet: 'nonveg', allergens: ['dairy', 'gluten'], city: 'Mumbai', budget: 250 }, { diet: 'eggetarian', allergens: ['tree_nut'], city: 'Pune' }, { diet: 'veg', city: 'Chennai', budget: 200 },
    ];
    for (const p of people) {
      const { user } = await person(p);
      for (const hour of HOURS) {
        const { dishes, checked } = await goodNow(user, hour);
        const rows = await sql<(Dish & { is_open: boolean; city: string; place: string })[]>`
          select d.*, r.is_open, r.city, r.name as place from dishes d join restaurants r on r.id = d.restaurant_id where d.id in ${sql(dishes.map((d) => d.dish_id))}`;
        expect(rows).toHaveLength(dishes.length);
        for (const d of rows) {
          expect(dishProblems(d, user)).toEqual([]);
          expect([d.is_open, d.city, d.price <= (user.budget ?? Infinity)]).toEqual([true, user.city, true]);
        }
        expect(new Set(rows.map((d) => d.place)).size).toBe(dishes.length);
        expect(checked).toMatchObject({ diet: user.diet, allergens: user.allergens, budget: user.budget });
        if (!user.budget || user.budget >= 250) expect(dishes).toHaveLength(6);
      }
    }
  });

  it('is varied, and follows the time of day', async () => {
    const { user } = await person({ diet: 'nonveg', city: 'Hyderabad' });
    const morning = (await goodNow(user, 8)).dishes, lunch = (await goodNow(user, 13)).dishes;
    expect(morning[0].kind).toBe('dosa');
    expect(lunch[0].kind).toBe('thali');
    for (const dishes of [morning, lunch]) expect(new Set(dishes.map((d) => d.kind)).size).toBeGreaterThanOrEqual(5);
    expect(hourInIndia(new Date('2026-12-28T18:45:00Z'))).toBe(0);
    expect(hourInIndia(new Date('2026-12-28T03:00:00Z'))).toBe(8);
  });

  it('has a drawing for every dish on the menus', () => {
    expect(MENU.filter((name) => kindOf(name) === 'dish')).toEqual([]);
    expect(['Vada Pav', 'Medu Vada', 'Paneer Biryani', 'Paneer Tikka Salad', 'Crab Masala', 'Chicken Kathi Roll'].map(kindOf)).toEqual(['snack', 'idli', 'rice', 'salad', 'curry', 'roll']);
  });

  it('says that nobody labels sesame', async () => {
    const { home } = await person({ diet: 'veg', allergens: ['sesame', 'dairy'], city: 'Delhi' });
    expect((await home()).checked.unlabelled).toEqual(['sesame']);
  });

  it('counts the allergies of a friend in the group order', async () => {
    const { token, home } = await person({ diet: 'nonveg', city: 'Delhi' });
    const { group } = await (await groupOpen(request('/api/group', token, {}), {})).json();
    await groupJoin(request(`/api/group/${group.code}/join`, undefined, { name: 'Ravi', diet: 'nonveg', allergens: ['dairy', 'gluten'] }), { params: Promise.resolve({ code: group.code }) });
    const { checked, dishes } = await home();
    expect([...checked.allergens].sort()).toEqual(['dairy', 'gluten']);
    for (const d of await sql<Dish[]>`select * from dishes where id in ${sql(dishes.map((x) => x.dish_id))}`) expect(dishProblems(d, { diet: 'nonveg', allergens: ['dairy', 'gluten'] })).toEqual([]);
  });

  it('a tap leads to exactly that dish, and orders nothing', async () => {
    const { user, token, home } = await person({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    for (const d of (await home()).dishes.slice(0, 3)) {
      await sql`delete from cart_items where user_id=${user.id}`;
      const res = await chatRoute(request('/api/chat', token, { messages: [{ role: 'user', parts: [{ type: 'text', text: d.ask }] }] }), {});
      expect(await res.text()).toContain('"type":"data-ask","data":{"about":"order"}');
      expect((await viewCart({ user })).items.map((i) => [i.dish_id, i.quantity, i.unit_price])).toEqual([[d.dish_id, 1, d.price]]);
    }
    expect((await sql`select 1 from orders where user_id=${user.id}`).length).toBe(0);
  });
});

describe('a town with few open restaurants', () => {
  const here = async (profile: Json): Promise<User> => {
    const { user } = await person(profile);
    await sql`update users set city=${CITY}, lat=12.97, lng=77.6 where id=${user.id}`;
    return { ...user, city: CITY, lat: 12.97, lng: 77.6 };
  };

  it('shows what there is, and nothing from the closed one', async () => {
    expect((await goodNow(await here({ diet: 'veg' }), 8)).dishes.map((d) => [d.name, d.price]).sort()).toEqual([['Masala Dosa', 260], ['Veg Thali', 150]]);
    expect((await goodNow(await here({ diet: 'jain' }), 8)).dishes).toEqual([]);
  });

  it('asks with the price, because a dearer size of the same dish may be rated better', async () => {
    const [dosa] = (await goodNow(await here({ diet: 'veg', budget: 100 }), 8)).dishes;
    expect(dosa).toMatchObject({ dish_id: 'DT1', price: 90, ask: 'Masala Dosa (Regular) from Dosa Point 901 at ₹90' });
  });

  it('offers the usual again, but not when it stopped being safe', async () => {
    const user = await here({ diet: 'veg' });
    await addToCart({ user }, { dish_id: 'DT1' });
    await placeOrder({ user }, { confirmation_id: (await previewOrder({ user })).confirmation_id });
    const { dishes } = await goodNow(user, 21);
    expect(dishes[0]).toMatchObject({ dish_id: 'DT1', usual: true, ask: 'My usual, please' });
    expect(dishes.filter((d) => d.usual)).toHaveLength(1);
    expect(dishes.filter((d) => d.restaurant === 'Dosa Point 901')).toHaveLength(1);
    await updateProfile(user.id, { ...user, city: 'Bengaluru', allergens: ['potato'] });
    expect((await goodNow({ ...user, allergens: ['potato'] }, 21)).dishes.some((d) => d.usual)).toBe(false);
  });
});
