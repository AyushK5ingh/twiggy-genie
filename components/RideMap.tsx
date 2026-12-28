import { useMemo, type CSSProperties } from 'react';
import { direction, drawMap, HEIGHT, kilometres, path, scooterAt, WIDTH, type Ride } from '@/lib/map';

/** What the scooter is doing, for people who cannot see it. */
const DOING: Record<string, string> = {
  PLACED: 'A rider is a few streets from the restaurant.', ACCEPTED: 'The rider is on the way to the restaurant.', PREPARING: 'The rider is waiting at the restaurant.',
  OUT_FOR_DELIVERY: 'The rider is on the way with the food.', DELIVERED: 'The food has arrived.',
};

/** The round sign of a place. The bowl is the food: it cooks in the restaurant and ends at home. */
function Sign({ at: [x, y], kind, food, now }: { at: number[]; kind: 'shop' | 'home'; food: boolean; now: boolean }) {
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      {now && <circle className={food ? 'ring once' : 'ring'} r="15" />}
      <g key={String(food)} className={`sign ${kind}${food ? ' food' : ''}`}>
        <circle r="14.5" />
        {food ? <g transform="scale(.42) translate(-32 -33)"><path className="steam" d="M22 29c-5-6 5-8 0-15" /><path className="steam" d="M33 29c-5-6 5-8 0-15" /><path className="steam" d="M44 29c-5-6 5-8 0-15" /><path className="pot" d="M9 36h46a23 17 0 0 1-46 0Z" /></g>
          : <path className="icon" d={kind === 'home' ? 'M-7.5-.5 0-7.5l7.5 7M-5.2-2.4v8.7H5.2v-8.7M-1.4 6.3V1.6h2.8v4.7' : 'M-3.6-7.5V7.5M-6.3-7.5v3.4q0 2.5 2.7 2.5t2.7-2.5v-3.4M4 7.5v-15q-3.4 2.6-3.2 8.6H4'} />}
      </g>
    </g>
  );
}

/** The live order on a small drawn map. The scooter takes `every` seconds to glide to its new place: a little longer than the time between two updates, so it does not stop in between. */
export function RideMap({ ride, status, every }: { ride: Ride; status: string; every: number }) {
  const { seed, east, north, at } = ride;
  const map = useMemo(() => drawMap({ seed, east, north }), [seed, east, north]);
  const { along, done } = scooterAt(map, at);
  const way = path([...map.lead, ...map.route.slice(1)]), home = path(map.route);
  const [a, b] = at < 0.01 ? [map.lead[0], map.from] : [map.from, map.to];
  return (
    <div className="map" style={{ '--every': `${every}s`, '--along': along, '--left': 1 - done } as CSSProperties}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`Map. The delivery area is ${kilometres(ride)} ${direction(ride)} of the restaurant. ${DOING[status] ?? ''}`}>
        <path className="river" d={map.river} /><path className="park" d={map.park} />
        {map.trees.map(([x, y, r], i) => <circle key={i} className="tree" cx={x.toFixed(1)} cy={y.toFixed(1)} r={r} />)}
        <path className="street" d={map.narrow.join('')} /><path className="street wide" d={map.wide.join('')} />
        <path className="way under" d={home} /><path className="way" d={home} /><path className="way done" d={home} pathLength={1} opacity={done ? 1 : 0} />
        <Sign at={map.from} kind="shop" food={status === 'PREPARING'} now={status === 'PLACED' || status === 'ACCEPTED'} />
        <Sign at={map.to} kind="home" food={status === 'DELIVERED'} now={status === 'DELIVERED'} />
        <g className={`scooter${status === 'ACCEPTED' || status === 'OUT_FOR_DELIVERY' ? ' rides' : ''}`} style={{ offsetPath: `path("${way}")` }}>
          <circle r="15" /><g transform={`scale(${b[0] < a[0] ? -0.56 : 0.56} .56) translate(-22 -17)`}><g className="rider"><circle cx="10" cy="25" r="5" /><circle cx="35" cy="25" r="5" /><path d="M10 25h16l5-14h4M26 25l-3-9H12M31 11l4 14" /><rect className="box" x="4" y="3" width="13" height="12" rx="2" /></g></g>
        </g>
      </svg>
    </div>
  );
}
