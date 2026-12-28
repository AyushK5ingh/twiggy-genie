import { db } from './db';
import { distanceKm, STAGE_AT_SECONDS, type OrderStatus } from './domain';
import { PICKED_UP, type Ride } from './map';

type Place = { lat: number; lng: number };
const TOO_FAR = 60; // km: then the profile moved to another city before the map was first drawn

/** Where the simulated scooter is: it rides to the restaurant, waits for the food, and brings it home. The stage always wins over the clock. */
export function rideAt(status: OrderStatus, seconds: number): number {
  const between = (a: keyof typeof STAGE_AT_SECONDS, b: keyof typeof STAGE_AT_SECONDS) => Math.min(1, Math.max(0, (seconds - STAGE_AT_SECONDS[a]) / (STAGE_AT_SECONDS[b] - STAGE_AT_SECONDS[a])));
  const at = { PLACED: -1, ACCEPTED: between('ACCEPTED', 'PREPARING') - 1, PREPARING: 0, OUT_FOR_DELIVERY: PICKED_UP + (1 - PICKED_UP) * between('OUT_FOR_DELIVERY', 'DELIVERED'), DELIVERED: 1, CANCELLED: 0 }[status];
  return Math.round(at * 1000) / 1000;
}

/** The way from the restaurant to the home area in km, to scale and in the real direction. No coordinates and no address leave the server. */
export function wayHome(from: Place, to: Place) {
  const km = distanceKm(from, to), y = to.lat - from.lat, x = (to.lng - from.lng) * Math.cos((to.lat * Math.PI) / 180), line = Math.hypot(x, y) || 1;
  const round = (n: number) => Math.round(n * 100) / 100;
  return { east: round((km * x) / line), north: round((km * y) / line) };
}

/** Adds what the map needs to orders that `trackOrder` has already checked for this user. */
export async function withRide<T extends { order_id: string; status: OrderStatus; placed_at: string }>(orders: T[]): Promise<(T & { ride?: Ride })[]> {
  if (!orders.length) return [];
  const sql = await db();
  const rows = await sql<{ id: string; seed: string; place: Place; home: Place; saved: boolean }[]>`
    select o.id, r.id as seed, jsonb_build_object('lat', r.lat, 'lng', r.lng) as place,
      coalesce(o.home, jsonb_build_object('lat', u.lat, 'lng', u.lng)) as home, o.home is not null as saved
    from orders o join restaurants r on r.id = o.restaurant_id join users u on u.id = o.user_id where o.id in ${sql(orders.map((o) => o.order_id))}`;
  const near = rows.filter((r) => distanceKm(r.place, r.home) < TOO_FAR);
  await Promise.all(near.filter((r) => !r.saved).map((r) => sql`update orders set home=${sql.json(r.home)} where id=${r.id} and home is null`));
  return orders.map((o) => {
    const r = near.find((n) => n.id === o.order_id);
    return r ? { ...o, ride: { seed: r.seed, ...wayHome(r.place, r.home), at: rideAt(o.status, (Date.now() - Date.parse(o.placed_at)) / 1000) } } : o;
  });
}
