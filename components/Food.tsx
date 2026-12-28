import type { Kind } from '@/lib/home';

/** Small flat drawings of food, in the colours of the app icon. They always sit on the dark green, so they look the same in light and dark mode. */
const T = '#f4b52e', W = '#fff5dc', C = '#c98a00', R = '#b3261e', G = '#2f9e6b', S = '#d3dfd6';
const bowl = 'M9 36h46a23 17 0 0 1-46 0Z';
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const DRAWINGS: Record<Kind, React.ReactNode> = {
  dosa: <>
    <circle cx="32" cy="34" r="25" fill={W} />
    <g transform="rotate(-24 32 28)"><path d="M4 21h56l-5 14H9Z" fill={T} stroke={T} strokeWidth="3" strokeLinejoin="round" /><path d="M8 31c16-1 34-3 49-8" stroke={C} strokeWidth="2.6" {...line} /><path d="M16 25h5M30 24h4" stroke={C} strokeWidth="2.6" {...line} /></g>
    <circle cx="32" cy="48" r="6" fill={G} /><circle cx="45" cy="42" r="6" fill={R} />
  </>,
  idli: <>
    <ellipse cx="32" cy="38" rx="28" ry="16" fill={G} />
    <ellipse cx="21" cy="35" rx="11.5" ry="8" fill={S} /><ellipse cx="21" cy="33" rx="11.5" ry="7.5" fill={W} />
    <ellipse cx="43" cy="33" rx="11.5" ry="8" fill={T} /><ellipse cx="43" cy="32.5" rx="3.8" ry="2.4" fill={G} />
    <ellipse cx="33" cy="45" rx="8.5" ry="5.5" fill={W} /><ellipse cx="33" cy="44.5" rx="6.2" ry="3.6" fill={R} />
  </>,
  rice: <>
    <path d="M13 36a19 19 0 0 1 38 0Z" fill={W} />
    <path d="M21 30l3-2M29 24l3 1M38 30l3-1M27 32h3M35 25l2 2" stroke={C} strokeWidth="2.2" {...line} />
    <path d="M32 18c0-6 4-8 9-8 0 6-4 8-9 8Z" fill={G} /><path d={bowl} fill={T} />
  </>,
  curry: <>
    <path d="M8 30h48a24 22 0 0 1-48 0Z" fill={T} /><ellipse cx="32" cy="30" rx="24" ry="9" fill={W} /><ellipse cx="32" cy="30.5" rx="20" ry="6.5" fill={R} />
    <rect x="19" y="26" width="9" height="7" rx="2" fill={T} /><rect x="35" y="25" width="9" height="7" rx="2" fill={T} /><rect x="28" y="30" width="8" height="6" rx="2" fill={T} />
    <path d="M30 26c-1-6 3-9 8-9 0 5-3 9-8 9Z" fill={G} />
  </>,
  thali: <>
    <circle cx="32" cy="32" r="27" fill={T} /><circle cx="32" cy="32" r="23" fill={W} />
    <circle cx="22" cy="23" r="7.5" fill={R} /><circle cx="41" cy="22" r="7.5" fill={C} /><circle cx="46" cy="38" r="6.5" fill={G} />
    <path d="M14 38a12 12 0 0 0 22 8Z" fill={T} />
  </>,
  bread: <>
    <ellipse cx="33" cy="42" rx="26" ry="13" fill={C} /><ellipse cx="32" cy="36" rx="26" ry="13" fill={W} /><ellipse cx="31" cy="30" rx="26" ry="13" fill={T} />
    <path d="M16 29h4M24 36h5M40 36h3M45 28h3" stroke={C} strokeWidth="3.4" {...line} /><rect x="26" y="23" width="10" height="7" rx="2" fill={W} />
  </>,
  roll: <>
    <g transform="rotate(38 32 32)"><circle cx="26" cy="11" r="5" fill={G} /><circle cx="37" cy="10" r="5" fill={R} /><path d="M20 12h24v22H20Z" fill={T} /><path d="M20 26l24-6v32a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6Z" fill={W} /><path d="M20 38l24-6M20 47l24-6" stroke={T} strokeWidth="3" {...line} /></g>
  </>,
  noodles: <>
    <path d="M37 27 55 5M44 28 61 11" stroke={C} strokeWidth="3" {...line} />
    <path d="M12 37c-1-9 6-14 13-13 5-6 17-4 18 2 6 0 10 5 9 11Z" fill={W} />
    <path d="M17 33c3-5 6-5 9 0M27 29c3-5 7-5 10 0M30 35c3-5 6-5 9 0M40 32c2-3 5-3 7 1" stroke={C} strokeWidth="2.4" {...line} />
    <circle cx="23" cy="27" r="2.6" fill={G} /><circle cx="42" cy="28" r="2.6" fill={R} /><path d={bowl} fill={T} />
  </>,
  sweet: <>
    <circle cx="22" cy="31" r="10" fill={C} /><circle cx="42" cy="31" r="10" fill={C} /><circle cx="32" cy="25" r="10" fill={T} />
    <path d="M28 20l3 1M35 22l1 3" stroke={G} strokeWidth="2.6" {...line} /><path d={bowl} fill={W} />
  </>,
  snack: <>
    <path d="M9 30c0-24 46-24 46 0Z" fill={T} /><path d="M22 19l2 1M31 16h2M41 20l1-1" stroke={W} strokeWidth="2.6" {...line} />
    <rect x="9" y="40" width="46" height="14" rx="7" fill={T} /><rect x="8" y="35" width="48" height="9" rx="4.5" fill={C} /><path d="M9 32h46" stroke={G} strokeWidth="6" {...line} />
  </>,
  bhaji: <>
    <ellipse cx="32" cy="43" rx="29" ry="13" fill={W} />
    <path d="M33 41c0-17 26-17 26 0 0 4-26 4-26 0Z" fill={T} /><path d="M35 42c7 2 15 2 22 0" stroke={C} strokeWidth="2.6" {...line} />
    <ellipse cx="21" cy="37" rx="16" ry="11" fill={T} /><ellipse cx="21" cy="36" rx="12.5" ry="7.5" fill={R} /><rect x="18" y="31" width="8" height="6" rx="2" fill={W} />
  </>,
  chaat: <>
    <ellipse cx="32" cy="44" rx="28" ry="12" fill={W} />
    <circle cx="18" cy="37" r="11" fill={T} /><circle cx="46" cy="37" r="11" fill={T} /><circle cx="32" cy="26" r="11" fill={T} />
    <ellipse cx="18" cy="33" rx="6" ry="4" fill={G} /><ellipse cx="46" cy="33" rx="6" ry="4" fill={G} /><ellipse cx="32" cy="22" rx="6" ry="4" fill={R} />
  </>,
  salad: <>
    <path d="M14 37C6 22 20 14 25 26 25 10 41 10 40 26 48 16 58 24 50 37Z" fill={G} />
    <circle cx="24" cy="31" r="6" fill={R} /><circle cx="41" cy="31" r="6" fill={T} /><path d={bowl} fill={W} />
  </>,
  fish: <>
    <ellipse cx="32" cy="42" rx="28" ry="11" fill={W} />
    <path d="M6 20c5 3 9 6 11 10 4-9 14-13 23-13 9 0 15 6 18 13-3 7-9 12-18 12-9 0-19-4-23-12-2 4-6 7-11 9 2-7 2-13 0-19Z" fill={T} />
    <path d="M30 23l-3 13M37 22l-2 16" stroke={C} strokeWidth="2.6" {...line} /><circle cx="48" cy="28" r="2.2" fill={R} />
  </>,
  dish: <><path d="M22 29c-5-6 5-8 0-15M33 29c-5-6 5-8 0-15M44 29c-5-6 5-8 0-15" stroke={W} strokeWidth="3.4" {...line} /><path d={bowl} fill={T} /></>,
};

export const Food = ({ kind }: { kind: Kind }) => <svg className="food" viewBox="0 0 64 64" aria-hidden="true">{DRAWINGS[kind]}</svg>;
