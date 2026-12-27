export type Profile = {
  id: string; email: string | null; name: string; diet: string; allergens: string[]; city: string; area: string; address: string; budget: number | null; kind: string;
};
export type Cart = {
  restaurant: { restaurant_id: string; name: string } | null;
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string }[];
  total: number; eta_minutes: number | null; over_budget_by: number; warnings: string[];
};
export type Order = {
  order_id: string; status: string; restaurant: { name: string }; items: { name: string; quantity: number }[]; total: number;
  deliver_to: string; minutes_left: number; can_cancel: boolean; history: { status: string; at: string }[];
};

export type Group = { code: string; friends: string[]; items: { dish_id: string; name: string; quantity: number; added_by: { member_id: string; name: string; quantity: number }[] }[] };

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: data ? { 'content-type': 'application/json' } : undefined, body: data ? JSON.stringify(data) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error?.message ?? 'Something went wrong. Try again.');
  return out as T;
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
