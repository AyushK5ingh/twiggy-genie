import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as groupOpen } from '../app/api/group/route';
import { GET as groupView } from '../app/api/group/[code]/route';
import { POST as groupJoin } from '../app/api/group/[code]/join/route';
import { GET as orderList } from '../app/api/orders/route';
import { GET as orderEvents } from '../app/api/orders/[id]/events/route';
import manifest from '../app/manifest';
import restaurants from '../data/restaurants.json';
import { createUser, issueToken, updateProfile } from '../lib/auth';
import { addToCart, placeOrder, previewOrder, searchRestaurants } from '../lib/commerce';
import { db } from '../lib/db';
import { distanceKm, LIFECYCLE, STAGE_AT_SECONDS } from '../lib/domain';
import { direction, drawMap, HEIGHT, kilometres, lengthOf, scooterAt, WIDTH, type Point } from '../lib/map';
import { CITIES } from '../lib/places';
import { rideAt, wayHome } from '../lib/ride';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://twiggy@localhost:5432/twiggy_test';

type Json = Record<string, any>;
/** Every restaurant with every area it delivers to. */
const RIDES = restaurants.flatMap((r) => CITIES[r.city].map((area) => ({ r, area, ride: { seed: r.id, ...wayHome(r, area) } })));
const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The point at a part of a line, as the browser places the scooter with `offset-distance`. */
function pointAt(line: Point[], part: number): Point {
  let left = part * lengthOf(line);
  for (let i = 1; i < line.length; i++) {
    const step = far(line[i - 1], line[i]);
    if (left <= step || i === line.length - 1) return [0, 1].map((k) => line[i - 1][k] + ((line[i][k] - line[i - 1][k]) * left) / step) as Point;
    left -= step;
  }
  return line[0];
}

describe('the ride', () => {
  it('has a place for the scooter in each stage', () => {
    expect(rideAt('PLACED', 5)).toBe(-1);
    expect(rideAt('ACCEPTED', 40)).toBe(-0.5);
    expect([60, 90, 119].map((s) => rideAt('PREPARING', s))).toEqual([0, 0, 0]);
    expect([120, 165, 210].map((s) => rideAt('OUT_FOR_DELIVERY', s))).toEqual([0.2, 0.6, 1]); // it has already picked up the food
    expect(rideAt('DELIVERED', 9999)).toBe(1);
  });

  it('never goes back, and the stage wins over a clock that is wrong', () => {
    let last = -1;
    for (let s = 0; s <= 240; s++) {
      const at = rideAt(LIFECYCLE.findLast((x) => s >= STAGE_AT_SECONDS[x])!, s);
      expect(at).toBeGreaterThanOrEqual(last);
      last = at;
    }
    expect(rideAt('OUT_FOR_DELIVERY', 5000)).toBe(1);
    expect(rideAt('OUT_FOR_DELIVERY', -20)).toBe(0.2);
    expect(rideAt('PREPARING', 5000)).toBe(0);
  });

  it('starts away from both signs, waits next to the restaurant, and is clear of both on the whole way home', () => {
    for (const { ride } of RIDES) {
      const map = drawMap(ride), way = [...map.lead, ...map.route.slice(1)];
      const [start, wait, end] = [-1, 0, 1].map((at) => pointAt(way, scooterAt(map, at).along));
      expect(Math.min(far(start, map.from), far(start, map.to))).toBeGreaterThan(29); // the scooter and a sign are 15 wide on each side
      expect(far(wait, map.from)).toBeLessThan(31.5);
      expect(far(end, map.to)).toBeLessThan(31.5);
      for (let at = 0.2; at < 1; at += 0.1) expect(Math.min(...[map.from, map.to].map((sign) => far(pointAt(way, scooterAt(map, at).along), sign)))).toBeGreaterThan(20);
      expect(lengthOf(map.route)).toBeGreaterThan(90); // enough to see it move
      expect([-1, 0, 1].map((at) => scooterAt(map, at).done)).toEqual([0, 0, 1]);
    }
  });
});

describe('the map', () => {
  it('shows the real direction and distance, to scale', () => {
    for (const { r, area, ride } of RIDES) {
      const km = distanceKm(r, area), { from, to } = drawMap(ride);
      expect(Math.abs(Math.hypot(ride.east, ride.north) - km)).toBeLessThan(0.01);
      expect(kilometres(ride)).toBe(`${Math.hypot(ride.east, ride.north).toFixed(1)} km`);
      expect(Math.sign(ride.north)).toBe(Math.sign(area.lat - r.lat));
      const drawn = Math.atan2(to[0] - from[0], from[1] - to[1]), real = Math.atan2(ride.east, ride.north);
      expect(Math.abs(Math.sin(drawn - real))).toBeLessThan(1e-6);
      expect(Math.cos(drawn - real)).toBeGreaterThan(0);
    }
    expect(direction({ east: 0, north: -3 })).toBe('south');
    expect(direction({ east: -2, north: 2 })).toBe('north-west');
    expect(kilometres({ east: 0, north: 0 })).toBe('0.1 km');
  });

  it('is the same for the same order, and another one for another restaurant', () => {
    const ride = RIDES[0].ride;
    expect(JSON.stringify(drawMap({ ...ride }))).toBe(JSON.stringify(drawMap(JSON.parse(JSON.stringify(ride)))));
    expect(new Set(restaurants.map((r) => JSON.stringify(drawMap({ ...ride, seed: r.id }).wide))).size).toBe(restaurants.length);
  });

  it('keeps the whole way on the map, along the streets', () => {
    for (const { ride } of [...RIDES, { ride: { seed: 'X', east: 0, north: 0 } }]) {
      const { from, to, route, lead } = drawMap(ride);
      for (const [x, y] of [...route, ...lead]) expect(x >= 14 && x <= WIDTH - 14 && y >= 14 && y <= HEIGHT - 14).toBe(true);
      expect([far(route[0], from), far(route.at(-1)!, to), far(lead.at(-1)!, from)].every((n) => n < 1e-6)).toBe(true);
      const turns = route.slice(1).map((p, i) => Math.atan2(p[1] - route[i][1], p[0] - route[i][0])); // every corner is a right angle
      for (let i = 1; i < turns.length; i++) expect(Math.abs(Math.cos(turns[i] - turns[i - 1]))).toBeLessThan(1e-6);
    }
  });
});

describe('the map of a real order', () => {
  let sql: Awaited<ReturnType<typeof db>>;
  beforeAll(async () => { sql = await db(); });
  afterAll(async () => { await sql.end(); });
  const as = (token: string, method = 'GET', cookie = '') => new Request('http://x/api', { method, headers: { ...(token && { authorization: `Bearer ${token}` }), cookie } });

  it('stays the same when the profile changes, and tells joined friends only the way, never the place', async () => {
    const user = await createUser({ name: 'Priya', diet: 'nonveg', city: 'Mumbai', area: 'Powai', address: '7 Secret Lane' }, { kind: 'eval' });
    const token = await issueToken(user.id, 'session', 1);
    const [place] = (await searchRestaurants({ user }, { query: 'biryani', limit: 1 })).restaurants;
    await addToCart({ user }, { dish_id: place.matching_dishes[0].dish_id, quantity: 1 });
    const { group } = await (await groupOpen(as(token, 'POST'), {})).json();
    const at = { params: Promise.resolve({ code: group.code }) };
    const joined = await groupJoin(new Request('http://x', { method: 'POST', body: JSON.stringify({ name: 'Riya', diet: 'nonveg' }) }), at);
    const order = await placeOrder({ user }, { confirmation_id: (await previewOrder({ user })).confirmation_id });
    const mine = async (): Promise<Json> => (await (await orderList(as(token), {})).json()).orders[0];
    const { ride } = await mine();
    const home = restaurants.find((r) => r.id === place.restaurant_id)!;
    expect(ride).toEqual({ seed: home.id, ...wayHome(home, CITIES.Mumbai[3]), at: -1 });

    await sql`update orders set placed_at = now() - interval '165 seconds' where id=${order.order_id}`;
    await updateProfile(user.id, { ...user, area: 'Dadar', address: undefined });
    const later = await mine();
    expect(later.status).toBe('OUT_FOR_DELIVERY');
    expect({ ...later.ride, at: 0 }).toEqual({ ...ride, at: 0 });
    expect(later.ride.at).toBeCloseTo(0.6, 1);

    const friend = await (await groupView(as('', 'GET', joined.headers.get('set-cookie')!.split(';')[0]), at)).json();
    expect(friend.order.ride).toMatchObject({ seed: ride.seed, east: ride.east, north: ride.north });
    expect(JSON.stringify(friend)).not.toMatch(/secret|powai|"lat"|"lng"/i);
    expect((await (await groupView(as(''), at)).json()).order.ride).toBeUndefined(); // the link alone is not enough

    const stream = (await orderEvents(as(token), { params: Promise.resolve({ id: order.order_id }) })).body!.getReader();
    const first = JSON.parse(new TextDecoder().decode((await stream.read()).value).replace('data: ', ''));
    await stream.cancel();
    expect(first.ride).toMatchObject({ seed: ride.seed, east: ride.east });
  });

  it('is left out when the profile had moved to another city before the map was first drawn', async () => {
    const user = await createUser({ diet: 'nonveg', city: 'Pune' }, { kind: 'eval' });
    const [place] = (await searchRestaurants({ user }, { limit: 1 })).restaurants;
    await addToCart({ user }, { dish_id: place.matching_dishes[0].dish_id, quantity: 1 });
    await placeOrder({ user }, { confirmation_id: (await previewOrder({ user })).confirmation_id });
    await updateProfile(user.id, { ...user, city: 'Delhi', area: undefined, address: undefined });
    expect((await (await orderList(as(await issueToken(user.id, 'session', 1)), {})).json()).orders[0].ride).toBeUndefined();
  });
});

describe('the installed app', () => {
  it('has a name, a start page, and icons of the promised size', () => {
    const app = manifest();
    expect(app).toMatchObject({ name: 'Twiggy Genie', start_url: '/', scope: '/', display: 'standalone', theme_color: '#12452f' });
    for (const icon of app.icons!.filter((i) => i.type === 'image/png')) {
      const png = readFileSync(new URL(`../public${icon.src}`, import.meta.url));
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
    expect(app.icons!.some((i) => i.purpose === 'maskable')).toBe(true);
    expect(existsSync(new URL('../app/apple-icon.png', import.meta.url))).toBe(true);
  });
});
