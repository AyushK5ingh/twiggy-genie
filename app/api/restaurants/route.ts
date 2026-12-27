import { requireUser } from '@/lib/auth';
import { searchRestaurants, type SearchInput } from '@/lib/commerce';
import { route } from '@/lib/http';

const NUMBERS = ['max_price', 'min_rating', 'max_eta_minutes', 'min_spice', 'max_spice', 'limit'] as const;

export const GET = route(async (req) => {
  const user = await requireUser(req);
  const q = new URL(req.url).searchParams;
  const input: SearchInput = {
    query: q.get('query') ?? undefined, cuisine: q.get('cuisine') ?? undefined, veg_only: q.get('veg_only') === 'true',
    include_closed: q.get('include_closed') === 'true', sort_by: (['rating', 'price', 'eta'] as const).find((s) => s === q.get('sort_by')),
  };
  for (const k of NUMBERS) if (q.get(k) && Number.isFinite(Number(q.get(k)))) input[k] = Number(q.get(k));
  return Response.json(await searchRestaurants({ user }, input));
});
