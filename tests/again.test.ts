import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as groupOpen } from '../app/api/group/route';
import { POST as groupJoin } from '../app/api/group/[code]/join/route';
import { asks } from '../lib/asks';
import { createUser, issueToken, type User } from '../lib/auth';
import { addToCart, orderAgain, placeOrder, previewOrder, stopChat, viewCart } from '../lib/commerce';
import { db } from '../lib/db';
import { runGenie } from '../lib/genie';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://twiggy@localhost:5432/twiggy_test';
for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']) delete process.env[k];

type Json = Record<string, any>;
const CITY = 'Againpur'; // a small town of its own, so that the other tests keep their restaurants
const DISHES = [['DA1', 'RA1', 'Masala Dosa', 100, '[]'], ['DA2', 'RA1', 'Paneer Curry', 150, '["dairy"]'], ['DA3', 'RA2', 'Veg Thali', 200, '[]']] as const;
let sql: Awaited<ReturnType<typeof db>>;
const clear = async () => {
  await sql`delete from orders where restaurant_id like 'RA%'`;
  await sql`delete from cart_items where dish_id like 'DA%'`;
  await sql`update carts set restaurant_id = null where restaurant_id like 'RA%'`;
  await sql`delete from dishes where id like 'DA%'`;
  await sql`delete from restaurants where id like 'RA%'`;
};
beforeAll(async () => {
  sql = await db();
  await clear();
  for (const [id, name] of [['RA1', 'Dosa Stop 911'], ['RA2', 'Thali House 912']]) {
    await sql`insert into restaurants values (${id}, ${name}, ${CITY}, 'South Indian', 'Fresh food.', 12.97, 77.6, 4.5, '10:00-23:00', true, 2)`;
  }
  for (const [id, place, name, price, allergens] of DISHES) await sql`insert into dishes values (${id}, ${place}, ${name}, 'veg', false, 2, ${sql.json(JSON.parse(allergens))}, ${price}, 15, 4.5)`;
});
beforeEach(async () => {
  await sql`update restaurants set is_open = true where id like 'RA%'`;
  for (const [id, , name, price] of DISHES) await sql`update dishes set name=${name}, price=${price} where id=${id}`;
});
afterAll(async () => { await clear(); await sql.end(); });

async function person(profile: Json = {}): Promise<User> {
  const user = await createUser({ name: 'T', diet: 'veg', city: 'Bengaluru', ...profile } as never, { kind: 'eval' });
  await sql`update users set city=${CITY}, lat=12.97, lng=77.6 where id=${user.id}`;
  return { ...user, city: CITY, lat: 12.97, lng: 77.6 };
}
const cart = async (user: User) => (await viewCart({ user })).items.map((i) => [i.dish_id, i.quantity]);
const orders = async (user: User) => (await sql`select 1 from orders where user_id=${user.id}`).length;
/** An order of two dishes, placed in the past. */
async function ordered(user: User, dishes: [string, number][] = [['DA1', 2], ['DA2', 1]]) {
  for (const [dish_id, quantity] of dishes) await addToCart({ user }, { dish_id, quantity });
  const { order_id } = await placeOrder({ user }, { confirmation_id: (await previewOrder({ user })).confirmation_id });
  await sql`update orders set placed_at = placed_at - interval '2 days' where id=${order_id}`;
  return order_id;
}
function chat(user: User) {
  const history: { role: 'user' | 'assistant'; text: string }[] = [];
  return async (text: string) => {
    history.push({ role: 'user', text });
    let out = '';
    for await (const e of runGenie(user, history, { mode: 'basic' })) if (e.type === 'text') out += e.delta;
    history.push({ role: 'assistant', text: out });
    return out;
  };
}

describe('order again', () => {
  it('fills the cart with the same dishes, and orders only after a yes', async () => {
    const user = await person();
    const id = await ordered(user);
    const say = chat(user);
    expect(await say(`Order ${id} again`)).toMatch(/^Same dishes and same prices as last time\.[\s\S]*Total ₹350[\s\S]*Shall I place it/);
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    expect(await orders(user)).toBe(1);
    // A second tap changes nothing.
    await say(`Order ${id} again`);
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    await say('yes');
    expect(await orders(user)).toBe(2);
  });

  it('names a price that went up or down, shows today’s total, and drops the old yes', async () => {
    const user = await person();
    const id = await ordered(user);
    const old = (await (async () => { await orderAgain({ user }, id); return previewOrder({ user }); })()).confirmation_id;
    await sql`delete from cart_items where user_id=${user.id}`;
    await sql`update dishes set price=120 where id='DA1'`;
    await sql`update dishes set price=130 where id='DA2'`;
    const out = await chat(user)(`Order ${id} again`);
    expect(out).toContain('**Masala Dosa** costs ₹120 today. It was ₹100 in that order.');
    expect(out).toContain('**Paneer Curry** costs ₹130 today. It was ₹150 in that order.');
    expect(out).toContain('Total ₹370');
    await expect(placeOrder({ user }, { confirmation_id: old })).rejects.toThrow(/newer preview/);
  });

  it('changes nothing when the restaurant is closed or the user has moved', async () => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    await sql`update restaurants set is_open = false where id='RA1'`;
    expect(await chat(user)(`Order ${id} again`)).toMatch(/Dosa Stop 911 is closed and cannot take orders\. I haven’t changed anything\./);
    await sql`update restaurants set is_open = true where id='RA1'`;
    expect(await chat({ ...user, city: 'Delhi' })(`Order ${id} again`)).toMatch(/cannot deliver to Delhi\. I haven’t changed anything\./);
    expect(await cart(user)).toEqual([['DA3', 1]]);
  });

  it('leaves out a dish that is gone, and changes nothing when none is left', async () => {
    const user = await person();
    const id = await ordered(user);
    await sql`update dishes set name='Paneer Curry Special' where id='DA2'`;
    expect(await chat(user)(`Order ${id} again`)).toContain('I left out **Paneer Curry** because it is no longer on the menu.');
    expect(await cart(user)).toEqual([['DA1', 2]]);
    await sql`delete from cart_items where user_id=${user.id}`;
    await addToCart({ user }, { dish_id: 'DA3' });
    await sql`update dishes set name='Ghee Dosa' where id='DA1'`;
    expect(await chat(user)(`Order ${id} again`)).toMatch(/Nothing from that order can be ordered now:.*I haven’t changed anything\./);
    expect(await cart(user)).toEqual([['DA3', 1]]);
  });

  it('holds allergies from the profile, from this chat and from friends', async () => {
    const profile = await person();
    const first = await ordered(profile);
    await sql`update users set allergens='["dairy"]' where id=${profile.id}`;
    expect(await chat(profile)(`Order ${first} again`)).toContain('I left out **Paneer Curry** because it contains dairy.');
    expect(await cart(profile)).toEqual([['DA1', 2]]);

    const said = await person();
    const second = await ordered(said);
    const say = chat(said);
    await say('no dairy please');
    expect(await say(`Order ${second} again`)).toContain('I left out **Paneer Curry** because it contains dairy.');
    expect(await cart(said)).toEqual([['DA1', 2]]);

    const host = await person();
    const third = await ordered(host);
    await addToCart({ user: host }, { dish_id: 'DA1' });
    const token = await issueToken(host.id, 'session', 1);
    const request = (path: string, data: unknown, auth = true) => new Request(`http://test${path}`, { method: 'POST', body: JSON.stringify(data), headers: auth ? { authorization: `Bearer ${token}` } : {} });
    const { group } = await (await groupOpen(request('/api/group', {}), {})).json();
    await groupJoin(request(`/api/group/${group.code}/join`, { name: 'Ravi', diet: 'veg', allergens: ['dairy'] }, false), { params: Promise.resolve({ code: group.code }) });
    const out = await orderAgain({ user: host }, third, { replace: true });
    expect(out.left_out.map((x) => x.name)).toEqual(['Paneer Curry']);
    expect(await cart(host)).toEqual([['DA1', 2]]);
  });

  it('asks before it replaces anything, from the same or another restaurant', async () => {
    for (const other of ['DA1', 'DA3']) {
      const user = await person();
      const id = await ordered(user);
      await addToCart({ user }, { dish_id: other });
      const say = chat(user);
      const question = await say(`Order ${id} again`);
      expect(question).toContain(`Should I replace it with **2 × Masala Dosa** and **1 × Paneer Curry** from your order **${id}**?`);
      expect(asks(question)?.about).toBe('cart');
      expect(await cart(user)).toEqual([[other, 1]]);
      expect(await say('2')).toMatch(/^I haven’t changed anything\.[\s\S]*Should I replace it with/);
      expect(await cart(user)).toEqual([[other, 1]]);
      expect(await say('No, keep my cart')).toContain('OK, I kept your cart.');
      expect(await cart(user)).toEqual([[other, 1]]);
      await say(`Order ${id} again`);
      expect(await say('Yes, replace it')).toContain('Shall I place it');
      expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
      expect(await orders(user)).toBe(1);
    }
  });

  it('uses and names the price of the moment of the yes', async () => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    await sql`update dishes set price=110 where id='DA1'`;
    const out = await say('Yes, replace it');
    expect(out).toContain('**Masala Dosa** costs ₹110 today. It was ₹100 in that order.');
    expect(out).toContain('Total ₹370');
  });

  it('does not double anything when tapped twice at once, and nothing after Stop', async () => {
    const user = await person();
    const id = await ordered(user);
    await Promise.all([orderAgain({ user }, id), orderAgain({ user }, id)]);
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    await sql`delete from cart_items where user_id=${user.id}`;
    await stopChat(user.id, 'run1');
    await expect(orderAgain({ user, run: 'run1' }, id)).rejects.toMatchObject({ code: 'STOPPED' });
    expect(await cart(user)).toEqual([]);
  });

  it('does not find somebody else’s order', async () => {
    const id = await ordered(await person());
    const user = await person();
    await addToCart({ user }, { dish_id: 'DA3' });
    await expect(orderAgain({ user }, id, { replace: true })).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect(await cart(user)).toEqual([['DA3', 1]]);
  });

  it('still needs a second yes over the budget, and says when the first is on its way', async () => {
    const user = await person({ budget: 100 });
    const id = await ordered(user, [['DA3', 1]]).catch(async () => {
      const { confirmation_id } = await previewOrder({ user });
      await placeOrder({ user }, { confirmation_id }).catch(() => {});
      return (await placeOrder({ user }, { confirmation_id, acknowledge_over_limit: true })).order_id;
    });
    await sql`update orders set placed_at = now() where id=${id}`;
    const say = chat(user);
    expect(await say(`Order ${id} again`)).toContain('That order is still on its way, so this would be a second one.');
    expect(await say('yes')).toMatch(/Just checking again/);
    expect(await orders(user)).toBe(1);
    await say('yes');
    expect(await orders(user)).toBe(2);
  });

  it('keeps the changed amount of one dish through the yes to replacing the cart', async () => {
    for (const [wish, yes, n] of [['repeat my last order, 3 plates', 'yes', 3], ['repeat my last order, 3 plates', 'Yes, replace it', 3], ['same order again for 4 people', 'yes', 4], ['repeat my last order, 3 plates', 'yes, 2', 2]] as const) {
      const user = await person();
      await ordered(user, [['DA1', 1]]);
      await addToCart({ user }, { dish_id: 'DA3' });
      const say = chat(user);
      expect(await say(wish)).toContain('Should I replace it with');
      expect(await say(yes)).toContain(`${n} × Masala Dosa, ₹${n * 100}`);
      expect(await cart(user)).toEqual([['DA1', n]]);
      expect(await orders(user)).toBe(1);
    }
  });

  it('asks again when the answer has a number and the old order has several dishes', async () => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    expect(await say('yes, 5')).toMatch(/^I haven’t changed anything\.[\s\S]*Should I replace it with/);
    expect(await cart(user)).toEqual([['DA3', 1]]);
    await say('yes');
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
  });

  it('answers a question about the past order and asks again', async () => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    const price = await say('how much is that?');
    expect(price).toContain('That order costs ₹350 today.');
    expect(asks(price)?.about).toBe('cart');
    const empty = await say('will that empty my cart?');
    expect(empty).toMatch(/^Yes\. If you say yes, 1 × Veg Thali would go\. Nothing has changed so far\./);
    expect(asks(empty)?.about).toBe('cart');
    expect(await say('how much is my cart?')).toContain('₹200');
    expect(await cart(user)).toEqual([['DA3', 1]]);
    await say(`Order ${id} again`);
    await say('how much is that?');
    await say('yes');
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    expect(await orders(user)).toBe(1);
  });

  it('takes a new amount when only one dish of the old order can still be ordered', async () => {
    const user = await person();
    const id = await ordered(user);
    await sql`update dishes set name='Paneer Curry Special' where id='DA2'`;
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    expect(await say('yes, 5')).toContain('5 × Masala Dosa, ₹500');
    expect(await cart(user)).toEqual([['DA1', 5]]);
  });

  it('counts only the dish it looks for in the price it names', async () => {
    const user = await person();
    const out = await chat(user)('dosa and biryani under 60');
    expect(out).toContain('I left it out.');
    expect(out).not.toContain('2 of them');
    expect(out).toContain('same, but up to ₹100');
  });

  it('says that a number was not used when the order has several dishes', async () => {
    const user = await person();
    await ordered(user);
    const say = chat(user);
    const out = await say('repeat my last order, 3 plates');
    expect(out).toContain('That order has several dishes, so I kept the amounts from last time. Tell me which dish should be 3.');
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    await say('3 masala dosa');
    expect(await cart(user)).toEqual([['DA1', 3], ['DA2', 1]]);
    expect(await orders(user)).toBe(1);

    const other = await person();
    await ordered(other);
    await addToCart({ user: other }, { dish_id: 'DA3' });
    const ask = chat(other);
    const question = await ask('repeat my last order, 3 plates');
    expect(question).toContain('so I would keep the amounts from last time.');
    expect(asks(question)?.about).toBe('cart');
    expect(await cart(other)).toEqual([['DA3', 1]]);
    await ask('yes');
    expect(await cart(other)).toEqual([['DA1', 2], ['DA2', 1]]);
  });
});

/** Where "order again" meets the rules about cancelling. */
describe('order again and cancelling', () => {
  const statuses = async (user: User) => (await sql`select status from orders where user_id=${user.id}`).map((o) => o.status);
  /** An order that can still be cancelled, another dish in the cart, and our question whether to replace it. */
  async function replaceQuestion() {
    const user = await person();
    const id = await ordered(user);
    await sql`update orders set placed_at = now() where id=${id}`;
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    expect(await say(`Order ${id} again`)).toContain('Should I replace it with');
    return { user, id, say };
  }

  it('takes a yes for the replacing, not for cancelling or ordering', async () => {
    const { user, say } = await replaceQuestion();
    expect(await say('yes')).toContain('Shall I place it');
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    expect(await statuses(user)).toEqual(['PLACED']);
  });

  it('keeps the cart and the placed order after "cancel"', async () => {
    const { user, say } = await replaceQuestion();
    expect(await say('cancel')).toContain('OK, I kept your cart.');
    expect(await cart(user)).toEqual([['DA3', 1]]);
    expect(await statuses(user)).toEqual(['PLACED']);
  });

  it('changes nothing after a question about cancelling', async () => {
    for (const question of ['should i cancel', 'should i cancel?']) {
      const { user, say } = await replaceQuestion();
      expect(await say(question)).toContain('I haven’t cancelled anything');
      expect(await cart(user)).toEqual([['DA3', 1]]);
      expect(await statuses(user)).toEqual(['PLACED']);
    }
  });

  it('asks about the placed order after "cancel my order", and a yes cancels that one only', async () => {
    const { user, id, say } = await replaceQuestion();
    const out = await say('cancel my order');
    expect(out).toContain(`**cancel order ${id}**`);
    expect(out).not.toContain('Reply **yes**');
    expect(await statuses(user)).toEqual(['PLACED']);
    await say('yes');
    expect(await statuses(user)).toEqual(['CANCELLED']);
    expect(await cart(user)).toEqual([['DA3', 1]]);
    expect(await orders(user)).toBe(1);
  });

  it('fills the cart from a cancelled order, also twice in a row, and orders nothing', async () => {
    const user = await person();
    const id = await ordered(user);
    await sql`update orders set status = 'CANCELLED', placed_at = now() where id=${id}`;
    const say = chat(user);
    for (let tap = 0; tap < 2; tap++) {
      const out = await say(`Order ${id} again`);
      expect(out).toContain('Shall I place it');
      expect(out).not.toContain('still on its way');
      expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
      expect(await statuses(user)).toEqual(['CANCELLED']);
    }
  });

  it('does "order again" after our own question whether to cancel, without cancelling', async () => {
    const user = await person();
    const id = await ordered(user);
    await sql`update orders set placed_at = now() where id=${id}`;
    const say = chat(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    expect(await say('cancel my order')).toContain('Do you want to cancel this order?');
    expect(await say('order again')).toContain('Should I replace it with');
    expect(await cart(user)).toEqual([['DA3', 1]]);
    expect(await say('yes')).toContain('Shall I place it');
    expect(await cart(user)).toEqual([['DA1', 2], ['DA2', 1]]);
    expect(await statuses(user)).toEqual(['PLACED']);
  });
});

describe('cancel, after "should I replace it?"', () => {
  const asked = async () => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    expect(await say(`Order ${id} again`)).toContain('Should I replace it with');
    return { user, id, say };
  };
  it.each(['cancel', 'cancel it', 'cancel my order', 'no, cancel it', 'Cancel my order please'])('"%s" keeps the cart and asks nothing about placing it', async (t) => {
    const { user, say } = await asked();
    const out = await say(t);
    expect(out).toBe('OK, I kept your cart. Nothing was ordered.');
    expect(await say('yes')).toContain('Shall I place it'); // shown first, never placed unseen
    expect(await cart(user)).toEqual([['DA3', 1]]);
    expect(await orders(user)).toBe(1);
  });
  it('asks which order when one can still be cancelled', async () => {
    for (const t of ['cancel', 'cancel it', 'cancel my order']) {
      const { user, id, say } = await asked();
      await sql`update orders set placed_at = now() where id=${id}`;
      const out = await say(t);
      expect(out, t).toContain('Do you want to cancel this order?');
      expect(out, t).toContain(`**cancel order ${id}**`);
      expect(out, t).not.toContain('Shall I place it');
      expect(asks(out)?.about, t).toBe('next');
      expect(await cart(user)).toEqual([['DA3', 1]]);
      await say('yes');
      expect((await sql`select status from orders where id=${id}`)[0].status).toBe('CANCELLED');
      expect(await orders(user)).toBe(1);
    }
  });
  it('says when it is too late', async () => {
    const { user, id, say } = await asked();
    await sql`update orders set placed_at = now() - interval '90 seconds' where id=${id}`;
    const out = await say('cancel my order');
    expect(out).toMatch(new RegExp(`^Order \\*\\*${id}\\*\\* \\(.*\\) .*can no longer be cancelled\\. I kept your cart\\.$`));
    expect(await say('yes')).toContain('Shall I place it');
    expect(await orders(user)).toBe(1);
  });
});

describe('a number after "should I replace it?"', () => {
  it.each(['3', 'yes but 2'])('"%s" repeats the question and says how to change an amount', async (t) => {
    const user = await person();
    const id = await ordered(user, [['DA1', 1]]);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    const out = await say(t);
    expect(out).toContain('Say yes first, then tell me the new amount.');
    expect(out).toMatch(/Should I replace it with .*\?$/);
    expect(await cart(user)).toEqual([['DA3', 1]]);
    await say('yes');
    expect(await cart(user)).toEqual([['DA1', 1]]);
    await say('3');
    expect(await cart(user)).toEqual([['DA1', 3]]);
  });
});

describe('"cancel my cart" after "should I replace it?"', () => {
  it.each(['cancel my cart', 'cancel the cart', 'cancel all', 'cancel everything'])('"%s" asks nothing about placing it', async (t) => {
    const user = await person();
    const id = await ordered(user);
    await addToCart({ user }, { dish_id: 'DA3' });
    const say = chat(user);
    await say(`Order ${id} again`);
    const out = await say(t);
    expect(out).not.toContain('Shall I place it');
    expect(out).not.toContain('Reply **yes**');
    expect(await orders(user)).toBe(1);
  });
});
