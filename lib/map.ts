/**
 * The small map of a ride. Direction and distance are real and to scale. The streets are drawn, and the ride is simulated.
 * Every line follows from the restaurant id, so the server and all browsers draw the same map for the same order.
 */

/** `east` and `north`: how far the home area is from the restaurant, in km. `at`: -1 a few streets away, 0 at the restaurant, `PICKED_UP` just past it with the food, 1 at home. */
export type Ride = { seed: string; east: number; north: number; at: number };
export type Point = [number, number];
export const PICKED_UP = 0.2;

export const WIDTH = 320, HEIGHT = 140;
const EDGE = 22; // the two places keep this distance from the edge, so that their signs fit
const NEXT_TO = 31; // the scooter stops this far from the middle of a sign, so that it never covers one

function randomFrom(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lengthOf = (line: Point[]) => line.slice(1).reduce((sum, p, i) => sum + apart(line[i], p), 0);
/** How far a point is outside the part of the map where the scooter can be seen well. */
const outside = ([x, y]: Point) => Math.max(0, 18 - x, x - WIDTH + 18) + Math.max(0, 18 - y, y - HEIGHT + 18);
export const path = (line: Point[]) => `M${line.map((p) => p.map((n) => Math.round(n * 10) / 10).join(' ')).join('L')}`;

/** Streets from `a` to `b` and on to both ends, about 40 apart but never quite regular. */
function streets(a: number, b: number, end: number, random: () => number) {
  const [low, high] = a < b ? [a, b] : [b, a];
  const gaps = Math.max(1, Math.round((high - low) / 40));
  const all = [low, ...Array.from({ length: gaps - 1 }, (_, i) => low + ((high - low) * (i + 1)) / gaps + (random() - 0.5) * 16), high];
  while (all[0] > -end) all.unshift(all[0] - 30 - random() * 22);
  while (all.at(-1)! < end) all.push(all.at(-1)! + 30 + random() * 22);
  return all;
}

export function drawMap({ seed, east, north }: Pick<Ride, 'seed' | 'east' | 'north'>) {
  const random = randomFrom(seed);
  const [x, y] = Math.hypot(east, north) < 0.01 ? [1, 0] : [east, -north];
  const scale = Math.min((WIDTH - 2 * EDGE) / Math.abs(x), (HEIGHT - 2 * EDGE) / Math.abs(y)); // per km
  const from: Point = [(WIDTH - x * scale) / 2, (HEIGHT - y * scale) / 2], to: Point = [(WIDTH + x * scale) / 2, (HEIGHT + y * scale) / 2];

  // The street grid is turned a little, so that the way home always has a corner or two and two streets are never on top of each other.
  const first = random() < 0.5 ? 1 : -1;
  const turned = (deg: number) => { const r = (deg * Math.PI) / 180, dx = to[0] - from[0], dy = to[1] - from[1]; return [dx * Math.cos(r) + dy * Math.sin(r), dy * Math.cos(r) - dx * Math.sin(r)]; };
  const turn = [7, -7, 11, -11, 15, -15, 19, -19, 23, -23].map((d) => d * first).find((d) => turned(d).every((n) => Math.abs(n) >= 25)) ?? 7;
  const cos = Math.cos((turn * Math.PI) / 180), sin = Math.sin((turn * Math.PI) / 180);
  const place = (u: number, v: number): Point => [from[0] + u * cos - v * sin, from[1] + u * sin + v * cos];
  const [du, dv] = turned(turn);
  const us = streets(0, du, 420, random), vs = streets(0, dv, 260, random);
  const iu = us.indexOf(0), iv = vs.indexOf(0), ju = us.indexOf(du), jv = vs.indexOf(dv);
  type Node = [number, number];
  const at = ([i, j]: Node) => place(us[i], vs[j]);

  // The way home: of several ways along the streets, the one that stays on the map and has a few corners.
  const walk = (): Node[] => {
    const way: Node[] = [[iu, iv]];
    let along = random() < 0.5;
    for (let [i, j] = way[0]; i !== ju || j !== jv;) {
      if (random() < 0.45) along = !along;
      if (i === ju) along = false; else if (j === jv) along = true;
      if (along) i += Math.sign(ju - iu); else j += Math.sign(jv - iv);
      way.push([i, j]);
    }
    return way;
  };
  const corners = (way: Node[]) => way.filter((n, k) => k === 0 || k === way.length - 1 || (way[k - 1][0] === n[0]) !== (way[k + 1][0] === n[0]));
  const best = <T,>(list: T[], cost: (t: T) => number) => list.map((t) => [cost(t), t] as const).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
  const route = best(Array.from({ length: 24 }, () => corners(walk()).map(at)), (l) => l.reduce((s, p) => s + outside(p) * 9, 0) + Math.abs(l.length - 5) * 6);

  // Where the rider comes from: a few streets away from the restaurant, not from home and not over the way home.
  const ends: Node[] = us.flatMap((_, i) => vs.map((_, j): Node => [i, j])).filter(([i, j]) => Math.abs(i - iu) + Math.abs(j - iv) > 0 && Math.abs(i - iu) < 5 && Math.abs(j - iv) < 4);
  const ways = ends.flatMap(([i, j]) => ([[iu, j], [i, iv]] as Node[]).map((corner) => corners([[iu, iv], ...(i === iu || j === iv ? [] : [corner]), [i, j]]).map(at)));
  const onRoute = route.slice(1).flatMap((p, k) => [0.25, 0.5, 0.75, 1].map((f): Point => [route[k][0] + (p[0] - route[k][0]) * f, route[k][1] + (p[1] - route[k][1]) * f]));
  const same = (a: Point, b: Point) => ((a[0] - from[0]) * (b[0] - from[0]) + (a[1] - from[1]) * (b[1] - from[1])) / (apart(a, from) * apart(b, from)) > 0.9;
  const lead = best(ways, (l) => l.reduce((s, p) => s + outside(p) * 9, 0) + Math.abs(lengthOf(l) - 95) + Math.max(0, 50 - apart(l.at(-1)!, to)) * 4
    + Math.max(0, 26 - Math.min(...onRoute.map((p) => apart(l.at(-1)!, p)))) * 3 + (same(l[1], route[1]) ? 40 : 0)).toReversed();

  const [there, home] = [lengthOf(lead), lengthOf(route)];
  /** The places where the scooter waits for the food, sets off with it, and stops, along the whole way. */
  const stops = { wait: there - NEXT_TO, go: there + NEXT_TO, end: there + home - NEXT_TO };
  return { from, to, route, lead, there, home, stops, ...scenery(us, vs, place, [from, to], random) };
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** For people who cannot see the map: "7.4 km south of". */
export const kilometres = ({ east, north }: Pick<Ride, 'east' | 'north'>) => `${Math.max(0.1, Math.hypot(east, north)).toFixed(1)} km`;
export const direction = ({ east, north }: Pick<Ride, 'east' | 'north'>) => COMPASS[Math.round((Math.atan2(east, north) / Math.PI) * 4 + 8) % 8];

/** How far along the whole way the scooter is, and how much of the way home is done, both from 0 to 1. */
export function scooterAt({ there, home, stops }: Pick<ReturnType<typeof drawMap>, 'there' | 'home' | 'stops'>, at: number) {
  const x = at < 0 ? (1 + at) * stops.wait : at < PICKED_UP ? stops.wait + (at / PICKED_UP) * (stops.go - stops.wait) : stops.go + ((at - PICKED_UP) / (1 - PICKED_UP)) * (stops.end - stops.go);
  return { along: x / (there + home), done: at >= 1 ? 1 : Math.max(0, x - there) / home };
}

/** Streets of two widths, one park, one river. Nothing here says where a place is. */
function scenery(us: number[], vs: number[], place: (u: number, v: number) => Point, signs: Point[], random: () => number) {
  const wide: string[] = [], narrow: string[] = [];
  const draw = (list: number[], cross: number[], point: (a: number, b: number) => Point) => list.forEach((n, k) => {
    // Some narrow streets begin or end at a crossing, as in a real town.
    if (k % 3 === 1) return wide.push(path([point(n, cross[0]), point(n, cross.at(-1)!)]));
    const start = random() < 0.5 ? 0 : Math.floor(random() * (cross.length - 3)), stop = random() < 0.5 ? cross.length - 1 : Math.min(cross.length - 1, start + 3 + Math.floor(random() * 6));
    narrow.push(path([point(n, cross[start]), point(n, cross[stop])]));
  });
  draw(us, vs, place); draw(vs, us, (v, u) => place(u, v));
  const cells = us.slice(1).flatMap((u, i) => vs.slice(1).map((v, j) => ({ a: [us[i], vs[j]], b: [u, v], middle: place((us[i] + u) / 2, (vs[j] + v) / 2) }))).filter((c) => outside(c.middle) === 0);
  const block = ({ a, b }: (typeof cells)[number], inset: number) => path([place(a[0] + inset, a[1] + inset), place(b[0] - inset, a[1] + inset), place(b[0] - inset, b[1] - inset), place(a[0] + inset, b[1] - inset)]) + 'Z';
  const large = cells.filter(({ a, b }) => Math.min(b[0] - a[0], b[1] - a[1]) > 34), parks = large.length ? large : cells, park = parks[Math.floor(random() * parks.length)];
  const trees = [[-7, -4, 4.5], [6, -6, 3], [2, 6, 3.6]].map(([u, v, size]) => [...place((park.a[0] + park.b[0]) / 2 + u, (park.a[1] + park.b[1]) / 2 + v), size]);
  // The river keeps away from the two signs. It may cross the way home: every street is a bridge.
  const gap = ([bank, bend]: number[]) => Math.min(50, ...signs.map(([x, y]) => { const t = (y + 40) / (HEIGHT + 80), s = 1 - t; return Math.abs(x - bank - bend * (t ** 3 - s ** 3 + 3 * s * t * (s - t))); }));
  const [bank, bend] = Array.from({ length: 12 }, () => [30 + random() * (WIDTH - 60), (random() - 0.5) * 100]).reduce((a, b) => (gap(b) > gap(a) ? b : a));
  return { wide, narrow, park: block(park, 7), trees, river: `M${Math.round(bank - bend)} -40C${Math.round(bank + bend)} 30 ${Math.round(bank - bend)} 90 ${Math.round(bank + bend)} ${HEIGHT + 40}` };
}
