import postgres from 'postgres';
import { AppError } from './errors';

type Sql = postgres.Sql<{}>;
const g = globalThis as unknown as { __sql?: Sql; __ready?: Promise<void>; __used?: number };

function connect(): Sql {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new AppError('NO_DATABASE', 'The database is not connected yet. Set DATABASE_URL and redeploy.', 503);
  const local = /@(localhost|127\.0\.0\.1)/.test(url);
  // prepare:false keeps this working behind a transaction pooler such as Neon's.
  return postgres(url, { max: 5, prepare: false, idle_timeout: 20, ssl: local ? false : 'require', onnotice: () => {} });
}

/** Returns a client after making sure the tables exist and the menu is loaded. */
export async function db(): Promise<Sql> {
  g.__sql ??= connect();
  g.__ready ??= migrateAndSeed(g.__sql).catch((e) => { g.__ready = undefined; throw e; });
  await g.__ready;
  // A serverless instance can wake up holding connections the database has already closed. Find that out here, not in a real query.
  if (Date.now() - (g.__used ?? 0) > 5000) {
    await g.__sql`select 1`.catch(() => new Promise((r) => setTimeout(r, 50)).then(() => g.__sql!`select 1`));
  }
  g.__used = Date.now();
  return g.__sql;
}

const TABLES = `
create table if not exists restaurants (
  id text primary key, name text not null, city text not null, cuisine text not null, description text not null,
  lat float8 not null, lng float8 not null, rating float8 not null, open_hours text not null,
  is_open boolean not null, price_band int not null);
create index if not exists restaurants_city on restaurants(city);
create table if not exists dishes (
  id text primary key, restaurant_id text not null references restaurants(id), name text not null,
  veg_type text not null check (veg_type in ('veg','egg','nonveg')), jain_friendly boolean not null,
  spice_level int not null, allergens jsonb not null, price int not null check (price > 0),
  prep_minutes int not null, rating float8 not null);
create index if not exists dishes_restaurant on dishes(restaurant_id);
create table if not exists users (
  id uuid primary key default gen_random_uuid(), email text unique, password_hash text, name text not null,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')), allergens jsonb not null default '[]',
  city text not null, area text not null, address text not null, lat float8 not null, lng float8 not null,
  budget int check (budget is null or budget > 0), kind text not null default 'member', created_at timestamptz not null default now());
create table if not exists tokens (
  hash text primary key, user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('session','mcp')), expires_at timestamptz not null, created_at timestamptz not null default now());
create table if not exists carts (
  user_id uuid primary key references users(id) on delete cascade, restaurant_id text references restaurants(id));
create table if not exists cart_items (
  user_id uuid not null references carts(user_id) on delete cascade, dish_id text not null references dishes(id),
  quantity int not null check (quantity between 1 and 20), added_at timestamptz not null default now(), primary key (user_id, dish_id));
create table if not exists confirmations (
  id text primary key, user_id uuid not null references users(id) on delete cascade, cart_hash text not null,
  total int not null, needs_ack boolean not null, ack_requested_at timestamptz, superseded boolean not null default false,
  created_at timestamptz not null default now(), expires_at timestamptz not null);
create index if not exists confirmations_user on confirmations(user_id);
create table if not exists orders (
  id text primary key, user_id uuid not null references users(id) on delete cascade,
  confirmation_id text not null unique references confirmations(id), restaurant_id text not null references restaurants(id),
  items jsonb not null, total int not null, address text not null, eta_minutes int not null, status text not null,
  placed_at timestamptz not null default now());
create index if not exists orders_user on orders(user_id, placed_at desc);
create table if not exists order_events (
  order_id text not null references orders(id) on delete cascade, status text not null, at timestamptz not null, primary key (order_id, status));
create table if not exists rate_limits (key text primary key, count int not null, resets_at timestamptz not null);
`;

// Added after the first release, so an existing database gets these without being seeded again.
const GROUP_TABLES = `
create table if not exists groups (
  code text primary key, user_id uuid not null references users(id) on delete cascade, order_id text, closed boolean not null default false,
  expires_at timestamptz not null, created_at timestamptz not null default now());
create unique index if not exists groups_one_open on groups(user_id) where not closed;
create table if not exists group_members (
  id uuid primary key default gen_random_uuid(), code text not null references groups(code) on delete cascade, name text not null,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')), allergens jsonb not null default '[]', token_hash text not null unique,
  joined_at timestamptz not null default now());
create index if not exists group_members_code on group_members(code);
create table if not exists group_picks (
  member_id uuid not null references group_members(id) on delete cascade, dish_id text not null references dishes(id), quantity int not null,
  primary key (member_id, dish_id));
`;

const CART_LIMITS = `alter table carts add column if not exists stated jsonb not null default '{}'; alter table carts add column if not exists stops text[] not null default '{}'`;
// Where the order goes, saved once, so that a later change in the profile does not move the map of an order that is on its way.
const ORDER_HOME = 'alter table orders add column if not exists home jsonb';

async function migrateAndSeed(sql: Sql) {
  await seed(sql);
  const [{ groups, columns }] = await sql`select to_regclass('public.group_picks') is not null as groups,
    (select count(*)::int from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('carts', 'stated'), ('carts', 'stops'), ('orders', 'home'))) as columns`;
  if (groups && columns === 3) return;
  await sql.begin(async (tx) => { await tx`select pg_advisory_xact_lock(727001)`; await tx.unsafe(GROUP_TABLES); await tx.unsafe(CART_LIMITS); await tx.unsafe(ORDER_HOME); });
}

/** The allergies of every friend in the host's open group, without names. Used wherever a user is loaded. */
export const GROUP_ALLERGENS = `coalesce((select jsonb_agg(distinct a) from groups g join group_members m on m.code = g.code, jsonb_array_elements_text(m.allergens) a
  where g.user_id = u.id and not g.closed), '[]'::jsonb)`;

async function seed(sql: Sql) {
  const [{ ok }] = await sql`select to_regclass('public.rate_limits') is not null as ok`;
  if (ok) {
    const [{ n }] = await sql`select count(*)::int as n from dishes`;
    if (n >= 3000) return;
  }
  const [restaurants, dishes] = await Promise.all([
    import('../data/restaurants.json').then((m) => m.default),
    import('../data/dishes.json').then((m) => m.default),
  ]);
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727001)`; // two cold starts must not seed at once
    await tx.unsafe(TABLES);
    await tx`insert into restaurants select * from jsonb_to_recordset(${tx.json(restaurants as never)}) as r(
      id text, name text, city text, cuisine text, description text, lat float8, lng float8, rating float8, open_hours text, is_open boolean, price_band int)
      on conflict (id) do nothing`;
    await tx`insert into dishes select * from jsonb_to_recordset(${tx.json(dishes as never)}) as d(
      id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level int, allergens jsonb, price int, prep_minutes int, rating float8)
      on conflict (id) do nothing`;
  });
}

/** Fixed-window counter shared by every server instance. */
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  const sql = await db();
  const [row] = await sql`
    insert into rate_limits (key, count, resets_at) values (${key}, 1, now() + ${windowSeconds} * interval '1 second')
    on conflict (key) do update set
      count = case when rate_limits.resets_at < now() then 1 else rate_limits.count + 1 end,
      resets_at = case when rate_limits.resets_at < now() then excluded.resets_at else rate_limits.resets_at end
    returning count, greatest(1, extract(epoch from resets_at - now()))::int as wait`;
  const wait = row.wait > 90 ? `${Math.ceil(row.wait / 60)} minutes` : `${row.wait} seconds`;
  if (row.count > limit) throw new AppError('RATE_LIMITED', `Too many requests. Try again in ${wait}.`, 429, { retry_after_seconds: row.wait });
}
