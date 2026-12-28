import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { User } from './auth';
import { addToCart, assertGroupOpen, holdIfEmpty, listOrders, trackOrder, trimPicks, viewCart } from './commerce';
import { db, GROUP_ALLERGENS } from './db';
import { DIETS, normalizeAllergens, type Diet } from './domain';
import { AppError } from './errors';
import { safeMenu } from './menu';
import { withRide } from './ride';
import { split } from './split';

/**
 * Group orders. Friends open a link, say what they cannot eat, and add dishes to the host's cart.
 * Everyone's allergies apply to the whole order. A friend's diet applies to what that friend adds.
 * Only the host can place the order, and friends never see the host's address or anyone's allergies.
 * The map of the ride tells friends who joined how far the delivery area is and in which direction, and nothing more.
 */
const MAX_FRIENDS = 10;
const HOURS = 3;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const JoinInput = z.object({
  // Letters, numbers and simple marks only: a name is shown to other people.
  name: z.string().transform((s) => s.replace(/[^\p{L}\p{M}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24)).pipe(z.string().min(1, 'Enter your name').refine((s) => s.toLowerCase() !== 'you', 'Enter your real name, so that others know who you are')),
  diet: z.enum(DIETS).default('nonveg'),
  allergens: z.array(z.string().max(40)).max(20).default([]),
});

type Group = { code: string; user_id: string; order_id: string | null; closed: boolean; expired: boolean };
type Member = { id: string; name: string; diet: Diet };

export async function openGroup(user: User) {
  const sql = await db();
  const [old] = await sql`select 1 from groups where user_id=${user.id} and not closed and expires_at <= now()`;
  if (old) await closeGroup(user);
  await sql`insert into groups (code, user_id, expires_at) values (${randomBytes(9).toString('base64url')}, ${user.id}, now() + ${HOURS} * interval '1 hour')
    on conflict (user_id) where not closed do nothing`;
  return hostGroup(user);
}

/** Friends' dishes leave the cart together with their allergies, so nothing unsafe for them is left to order. */
export async function closeGroup(user: User) {
  const sql = await db();
  await sql.begin(async (tx) => {
    await tx`select 1 from carts where user_id=${user.id} for update`;
    const added = await tx`select p.dish_id, sum(p.quantity)::int as quantity from group_picks p join group_members m on m.id=p.member_id join groups g on g.code=m.code
      where g.user_id=${user.id} and not g.closed group by p.dish_id`;
    for (const a of added) await take(tx as unknown as Tx, user.id, a.dish_id, a.quantity);
    await tx`update groups set closed=true where user_id=${user.id} and not closed`;
  });
}

type Tx = Awaited<ReturnType<typeof db>>;
async function take(tx: Tx, userId: string, dishId: string, quantity: number) {
  await tx`delete from cart_items where user_id=${userId} and dish_id=${dishId} and quantity <= ${quantity}`;
  await tx`update cart_items set quantity = quantity - ${quantity} where user_id=${userId} and dish_id=${dishId}`;
  await holdIfEmpty(tx, userId); // a friend's last dish must not take the host's allergy with it
}

async function picks(code: string, items: { dish_id: string; name: string; quantity: number; unit_price: number; veg_type?: string }[]) {
  const sql = await db();
  const rows = await sql<{ name: string; member_id: string; dish_id: string; quantity: number }[]>`
    select m.name, m.id as member_id, p.dish_id, p.quantity from group_picks p join group_members m on m.id=p.member_id where m.code=${code} order by m.joined_at, m.id`;
  // The host may change the cart between these two reads, so the cart always wins.
  return items.map((i) => ({
    dish_id: i.dish_id, name: i.name, quantity: i.quantity, veg_type: i.veg_type, unit_price: i.unit_price,
    added_by: rows.filter((r) => r.dish_id === i.dish_id).map((r) => ({ member_id: r.member_id, name: r.name, quantity: Math.min(r.quantity, i.quantity) })),
  }));
}

export async function hostGroup(user: User) {
  const sql = await db();
  const [g] = await sql<{ code: string; expired: boolean }[]>`select code, expires_at <= now() as expired from groups where user_id=${user.id} and not closed`;
  if (!g) return null;
  if (g.expired) { await closeGroup(user); return null; }
  const members = await sql<{ name: string }[]>`select name from group_members where code=${g.code} order by joined_at`;
  return { code: g.code, friends: members.map((m) => m.name), items: await picks(g.code, (await viewCart({ user })).items) };
}

/** The host's latest orders. One that friends added to also says who owes what: only names and amounts, because the host collects the money. */
export async function hostOrders(user: User) {
  const sql = await db();
  const [orders, groups] = await Promise.all([listOrders({ user }), sql<{ code: string; order_id: string }[]>`select code, order_id from groups where user_id=${user.id} and order_id is not null`]);
  return Promise.all((await withRide(orders)).map(async (o) => {
    const g = groups.find((x) => x.order_id === o.order_id);
    const shares = g ? split(await picks(g.code, o.items), 'You').map(({ name, amount }) => ({ name, amount })) : [];
    return shares.length > 1 ? { ...o, shares } : o;
  }));
}

async function load(code: string, token: string | null) {
  const sql = await db();
  const [g] = await sql<Group[]>`select code, user_id, order_id, closed, expires_at <= now() as expired from groups where code=${code}`;
  if (!g) throw new AppError('GROUP_NOT_FOUND', 'This group link does not exist. Ask your friend for a new one.', 404);
  const [host] = await sql<User[]>`
    select u.*, ${sql.unsafe(GROUP_ALLERGENS)} as group_allergens from users u where u.id=${g.user_id}`;
  const [me] = token ? await sql<Member[]>`select id, name, diet from group_members where code=${code} and token_hash=${sha256(token)}` : [];
  return { g, host, me: me as Member | undefined };
}

const firstName = (host: User) => (host.name === 'Guest' ? 'Your friend' : host.name.split(' ')[0]);

export async function friendView(code: string, token: string | null) {
  const { g, host, me } = await load(code, token);
  const sql = await db();
  const friends = await sql<{ name: string }[]>`select name from group_members where code=${code} order by joined_at`;
  const open = !g.closed && !g.expired;
  // Links live on in chats. Once the group is over, a link shows its own order and never what the host is choosing now.
  const cart = open ? await viewCart({ user: host }) : null;
  const order = g.order_id ? await trackOrder({ user: host }, g.order_id) : null;
  const ride = order && me ? (await withRide([order]))[0].ride : undefined;
  const menu = me && cart?.restaurant ? await safeMenu({ user: host, stated: { diet: me.diet } }, cart.restaurant.restaurant_id) : null;
  return {
    host: firstName(host), open, me: me ? { id: me.id, name: me.name } : null,
    friends: friends.map((m) => m.name),
    restaurant: (cart?.restaurant ?? order?.restaurant)?.name ?? null,
    // After the order, friends still see their share of what was really ordered.
    items: cart ? await picks(code, cart.items) : order && me ? await picks(code, order.items) : [],
    order: order ? { status: order.status, minutes_left: order.minutes_left, restaurant: order.restaurant.name, ride } : null,
    menu: menu?.dishes ?? [],
    hidden: menu?.hidden ?? 0,
  };
}

export async function joinGroup(code: string, input: unknown) {
  const p = JoinInput.parse(input);
  const { g, host } = await load(code, null);
  if (g.closed || g.expired) throw new AppError('GROUP_CLOSED', 'This group order is closed.', 409);
  const sql = await db();
  const token = randomBytes(24).toString('base64url');
  await sql.begin(async (tx) => {
    await assertGroupOpen(tx as unknown as Tx, code);
    const members = await tx<{ name: string }[]>`select name from group_members where code=${code}`;
    if (members.length >= MAX_FRIENDS) throw new AppError('GROUP_FULL', `A group order can have up to ${MAX_FRIENDS} friends.`, 409);
    // Two people called Riya must be two lines in "who owes what".
    const taken = [firstName(host), ...members.map((m) => m.name)].map((x) => x.toLowerCase());
    let name = p.name;
    for (let n = 2; taken.includes(name.toLowerCase()); n++) name = `${p.name.slice(0, 21).trim()} ${n}`;
    await tx`insert into group_members (code, name, diet, allergens, token_hash) values (${code}, ${name}, ${p.diet}, ${tx.json(normalizeAllergens(p.allergens))}, ${sha256(token)})`;
  });
  return token;
}

/** Adds or removes one portion. A friend can only take back what they added themselves. */
export async function friendChange(code: string, token: string | null, dish: string, change: 1 | -1) {
  const dishId = dish.trim().toUpperCase();
  const { g, host, me } = await load(code, token);
  if (!me) throw new AppError('NOT_IN_GROUP', 'Join the group first.', 401);
  if (g.closed || g.expired) throw new AppError('GROUP_CLOSED', 'This group order is closed.', 409);
  const sql = await db();
  if (change === 1) {
    const ctx = { user: host, stated: { diet: me.diet } };
    await addToCart(ctx, { dish_id: dishId, quantity: 1 }, { id: me.id, code }).catch((e) => {
      // The usual message names the allergy or diet, and here that could be someone else's.
      if (e instanceof AppError && ['ALLERGEN_BLOCKED', 'DIET_BLOCKED'].includes(e.code)) throw new AppError('NOT_FOR_GROUP', 'That dish does not suit everyone in this order.', 422);
      if (e instanceof AppError && e.code === 'NO_RESTAURANT') throw new AppError(e.code, `${firstName(host)} has not chosen a restaurant yet.`, 409);
      if (e instanceof AppError && e.code === 'DIFFERENT_RESTAURANT') throw new AppError('OTHER_RESTAURANT', 'That dish is from a different restaurant.', 409);
      throw e;
    });
  } else {
    await sql.begin(async (tx) => {
      await tx`select 1 from carts where user_id=${host.id} for update`;
      await assertGroupOpen(tx as unknown as Tx, code);
      const [mine] = await tx`update group_picks set quantity = quantity - 1 where member_id=${me.id} and dish_id=${dishId} and quantity > 0 returning quantity`;
      if (!mine) throw new AppError('NOT_YOURS', 'You can only remove what you added.', 409);
      await take(tx as unknown as Tx, host.id, dishId, 1);
      await trimPicks(tx as unknown as Tx, host.id);
    });
  }
  return friendView(code, token);
}

const cookieName = (code: string) => `twiggy_group_${code}`;
export const groupToken = (req: Request, code: string) => {
  const found = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName(code)}=`));
  return found ? found.slice(cookieName(code).length + 1) : null;
};
export const groupCookie = (code: string, token: string) =>
  `${cookieName(code)}=${token}; Path=/api/group/${code}; HttpOnly; SameSite=Lax; Max-Age=${HOURS * 3600}${process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1' ? '; Secure' : ''}`;
