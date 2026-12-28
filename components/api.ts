import type { Ride } from '@/lib/map';

export type Profile = {
  id: string; email: string | null; name: string; diet: string; allergens: string[]; city: string; area: string; address: string; budget: number | null; kind: string;
};
export type Cart = {
  restaurant: { restaurant_id: string; name: string } | null;
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string }[];
  total: number; eta_minutes: number | null; budget: number | null; over_budget_by: number; warnings: string[];
};
export type Order = {
  order_id: string; status: string; restaurant: { name: string }; items: { name: string; quantity: number }[]; total: number;
  deliver_to: string; minutes_left: number; placed_at: string; can_cancel: boolean; history: { status: string; at: string }[];
  /** Only when friends added to the order. */
  shares?: { name: string; amount: number }[];
  /** For the map. Missing when the places are too far apart to belong together. */
  ride?: Ride;
};

export type Group = { code: string; friends: string[]; items: { dish_id: string; name: string; quantity: number; unit_price: number; added_by: { member_id: string; name: string; quantity: number }[] }[] };

/** A refused request, with the server's own message and code. `status` 0 means that no answer came back. */
export class ApiError extends Error {
  constructor(message: string, public status: number, public code = '') { super(message); }
}

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: data ? { 'content-type': 'application/json' } : undefined, body: data ? JSON.stringify(data) : undefined })
    .catch(() => { throw new ApiError('Couldn’t reach Twiggy. Check your connection and try again.', 0); });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(out.error?.message ?? 'Something went wrong. Try again.', res.status, out.error?.code);
  return out as T;
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
