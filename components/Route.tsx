export const STAGES: [string, string][] = [['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Cooking'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']];

/** The order's journey, with a rider that moves as the stages change. */
export function Route({ status }: { status: string }) {
  const at = Math.max(0, STAGES.findIndex(([s]) => s === status));
  return (
    <div className="route" style={{ '--at': at / 4 } as React.CSSProperties}>
      <div className="road" aria-hidden="true">
        <span className="gone" />
        <svg className="rider" viewBox="0 0 44 32"><circle cx="10" cy="25" r="5" /><circle cx="35" cy="25" r="5" /><path d="M10 25h16l5-14h4M26 25l-3-9H12M31 11l4 14" /><rect className="box" x="4" y="5" width="13" height="11" rx="2" /></svg>
      </div>
      <ol className="stages" aria-label="Order progress">
        {STAGES.map(([s, label], i) => <li key={s} className={i <= at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{label}</li>)}
      </ol>
    </div>
  );
}

export const Mark = ({ type }: { type: string }) => <span className={`mark ${type}`} role="img" aria-label={type === 'veg' ? 'Veg' : type === 'egg' ? 'Egg' : 'Non-veg'} />;
