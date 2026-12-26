import type { RideLeg, RoutePlan } from './router';

/**
 * Metro passes against paying per trip. Only rules an operator or a news report states are here.
 * Lines 2A and 7: mmmocl.co.in/fare_schemes_products. Line 3: Free Press Journal, Nov 2025 and
 * Apr 2026. Line 1 sells passes too but does not publish the discount, so it is left out.
 */
interface Scheme {
  operator: string;
  lines: readonly string[];
  /** Weekday discount for paying with the metro's stored-value card. */
  cardOff: number;
  passes: readonly { trips: number; off: number }[];
  note: string;
}

const SCHEMES: readonly Scheme[] = [
  {
    operator: 'Lines 2A and 7',
    lines: ['L2A', 'L7'],
    cardOff: 0.05,
    passes: [{ trips: 45, off: 0.15 }, { trips: 60, off: 0.2 }],
    note: 'Passes last 30 days. The metro card also gives 10% off on Sundays and national holidays.',
  },
  {
    operator: 'Aqua Line 3',
    lines: ['L3'],
    cardOff: 0,
    passes: [{ trips: 45, off: 0.1 }, { trips: 60, off: 0.15 }],
    note: 'Ask at the counter how long the pass lasts.',
  },
];

export interface PassOption {
  id: 'token' | 'card' | `pass${number}`;
  label: string;
  cost: number;
}

export interface PassRead {
  operator: string;
  trips: number;
  options: PassOption[];
  best: PassOption;
  /** Saved over 30 days against buying tokens. */
  saves: number;
  /** Trips in 30 days from which the 45-trip pass beats paying per trip. */
  breakEven: number;
  note: string;
}

export const PASS_DAYS = [2, 3, 4, 5, 6] as const;

/** There and back, that many days a week, over 30 days. */
export const tripsPerMonth = (daysPerWeek: number): number => Math.round((daysPerWeek * 2 * 30) / 7);

function schemeFor(plan: RoutePlan): Scheme | null {
  const rides = plan.legs.filter((l): l is RideLeg => l.kind === 'ride');
  if (rides.length === 0) return null;
  return SCHEMES.find((s) => rides.every((r) => s.lines.includes(r.lineId))) ?? null;
}

/** Null when the trip is not on one operator with published passes, or the fare is only a guess. */
export function comparePasses(plan: RoutePlan, officialFare: number | null, trips: number): PassRead | null {
  const scheme = schemeFor(plan);
  if (!scheme || officialFare === null || !(officialFare > 0) || !(trips > 0)) return null;
  const payAsYouGo = officialFare * (1 - scheme.cardOff);
  const options: PassOption[] = [{ id: 'token', label: 'Tokens or QR', cost: trips * officialFare }];
  if (scheme.cardOff > 0) options.push({ id: 'card', label: `Metro card, ${scheme.cardOff * 100}% off`, cost: trips * payAsYouGo });
  for (const p of scheme.passes) {
    const extra = Math.max(0, trips - p.trips);
    options.push({
      id: `pass${p.trips}`,
      label: extra > 0 ? `${p.trips}-trip pass + ${extra} single` : `${p.trips}-trip pass`,
      cost: p.trips * officialFare * (1 - p.off) + extra * payAsYouGo,
    });
  }
  for (const o of options) o.cost = Math.round(o.cost);
  const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  const small = scheme.passes[0];
  return {
    operator: scheme.operator,
    trips,
    options,
    best,
    saves: options[0].cost - best.cost,
    breakEven: Math.floor((small.trips * (1 - small.off)) / (1 - scheme.cardOff) + 1e-9) + 1,
    note: scheme.note,
  };
}
