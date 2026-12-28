import { kilometres, type Ride } from '@/lib/map';
import { RideMap } from './RideMap';

export const STAGES: [string, string][] = [['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Cooking'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']];

/** How far the order is, in five steps, and on a map if `ride` is given. `to` says whose area the ride ends in. */
export function Route({ status, ride, every = 3.3, to = 'you' }: { status: string; ride?: Ride; every?: number; to?: string }) {
  const at = Math.max(0, STAGES.findIndex(([s]) => s === status));
  return (
    <div className="route">
      {ride && <RideMap ride={ride} status={status} every={every} />}
      <ol className="stages" aria-label="Order progress">
        {STAGES.map(([s, label], i) => <li key={s} className={i <= at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{label}</li>)}
      </ol>
      {ride && <p className="hint">Demo ride, {kilometres(ride)} from the restaurant to {to}</p>}
    </div>
  );
}

export const Mark = ({ type }: { type: string }) => <span className={`mark ${type}`} role="img" aria-label={type === 'veg' ? 'Veg' : type === 'egg' ? 'Egg' : 'Non-veg'} />;
