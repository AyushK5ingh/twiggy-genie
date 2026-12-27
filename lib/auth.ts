import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { db, rateLimit } from './db';
import { DIETS, normalizeAllergens, type Diet } from './domain';
import { AppError } from './errors';
import { GROUP_ALLERGENS } from './group';
import { resolveArea, resolveCity } from './places';

export type User = {
  id: string; email: string | null; name: string; diet: Diet; allergens: string[]; city: string; area: string;
  address: string; lat: number; lng: number; budget: number | null; kind: string;
  /** Allergies of friends in an open group order. They apply to the whole cart. */
  group_allergens?: string[];
};

const SESSION_COOKIE = 'twiggy_session';
const DAY = 86400;
const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const ProfileInput = z.object({
  name: z.string().trim().min(1).max(60).default('Guest'),
  diet: z.enum(DIETS).default('veg'),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  city: z.string().max(60).default('Bengaluru'),
  area: z.string().max(60).optional(),
  address: z.string().trim().max(200).optional(),
  budget: z.coerce.number().int().positive().max(100000).nullish(),
});

export function profileColumns(input: z.input<typeof ProfileInput>) {
  const p = ProfileInput.parse(input);
  const city = resolveCity(p.city);
  if (!city) throw new AppError('UNKNOWN_CITY', 'Twiggy delivers in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.');
  const area = resolveArea(city, p.area);
  return {
    name: p.name, diet: p.diet, allergens: normalizeAllergens(p.allergens), city, area: area.name,
    address: p.address || `${area.name}, ${city}`, lat: area.lat, lng: area.lng, budget: p.budget ?? null,
  };
}

export async function createUser(input: z.input<typeof ProfileInput>, extra: { email?: string; password?: string; kind?: string } = {}): Promise<User> {
  const sql = await db();
  const p = profileColumns(input);
  const hash = extra.password ? await hashPassword(extra.password) : null;
  const [user] = await sql<User[]>`
    insert into users (email, password_hash, name, diet, allergens, city, area, address, lat, lng, budget, kind)
    values (${extra.email ?? null}, ${hash}, ${p.name}, ${p.diet}, ${sql.json(p.allergens)}, ${p.city}, ${p.area}, ${p.address}, ${p.lat}, ${p.lng}, ${p.budget}, ${extra.kind ?? 'member'})
    on conflict (email) do nothing
    returning id, email, name, diet, allergens, city, area, address, lat, lng, budget, kind`;
  if (!user) throw new AppError('EMAIL_TAKEN', 'That email already has an account. Log in instead.', 409);
  return user;
}

export async function updateProfile(userId: string, input: z.input<typeof ProfileInput>): Promise<User> {
  const sql = await db();
  const p = profileColumns(input);
  const [user] = await sql<User[]>`
    update users set name=${p.name}, diet=${p.diet}, allergens=${sql.json(p.allergens)}, city=${p.city}, area=${p.area},
      address=${p.address}, lat=${p.lat}, lng=${p.lng}, budget=${p.budget}
    where id=${userId} returning id, email, name, diet, allergens, city, area, address, lat, lng, budget, kind`;
  return user;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 32)).toString('hex')}`;
}

export async function login(email: string, password: string): Promise<User> {
  await rateLimit(`login:${email}`, 10, 900);
  const sql = await db();
  const [row] = await sql`select id, password_hash from users where email=${email}`;
  const [salt, expected] = (row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`).split(':');
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), 32); // always hash, so timing does not reveal accounts
  if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) throw new AppError('BAD_LOGIN', 'Wrong email or password.', 401);
  const [user] = await sql<User[]>`select id, email, name, diet, allergens, city, area, address, lat, lng, budget, kind from users where id=${row.id}`;
  return user;
}

/** Tokens are random, and only their hash is stored. */
export async function issueToken(userId: string, kind: 'session' | 'mcp', days: number): Promise<string> {
  const sql = await db();
  const token = `twg_${randomBytes(32).toString('base64url')}`;
  await sql`insert into tokens (hash, user_id, kind, expires_at) values (${sha256(token)}, ${userId}, ${kind}, now() + ${days * DAY} * interval '1 second')`;
  return token;
}

export function sessionCookie(token: string, days = 7) {
  const secure = process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * DAY}${secure}`;
}

function tokenFrom(req: Request, allowCookie: boolean) {
  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) return bearer;
  if (!allowCookie) return null;
  return req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1] ?? null;
}

export async function userFrom(req: Request, { allowCookie = true } = {}): Promise<User | null> {
  const token = tokenFrom(req, allowCookie);
  if (!token) return null;
  const sql = await db();
  const [user] = await sql<User[]>`
    select u.id, u.email, u.name, u.diet, u.allergens, u.city, u.area, u.address, u.lat, u.lng, u.budget, u.kind, ${sql.unsafe(GROUP_ALLERGENS)} as group_allergens
    from tokens t join users u on u.id = t.user_id where t.hash = ${sha256(token)} and t.expires_at > now()`;
  return user ?? null;
}

export async function requireUser(req: Request): Promise<User> {
  const user = await userFrom(req);
  if (!user) throw new AppError('UNAUTHENTICATED', 'Log in first.', 401);
  return user;
}

export async function logout(req: Request) {
  const token = tokenFrom(req, true);
  const sql = await db(); // kept on its own line: the production build breaks (await db())`...`
  if (token) await sql`delete from tokens where hash=${sha256(token)}`;
}
