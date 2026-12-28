import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { addToCart, clearCart, viewCart } from '@/lib/commerce';
import { body, route } from '@/lib/http';

const Item = z.object({
  dish_id: z.string().max(20), quantity: z.number().int().min(0).max(20).optional(), mode: z.enum(['add', 'set']).optional(), replace_cart: z.boolean().optional(),
  change: z.number().int().min(-20).max(20).optional(),
});

export const GET = route(async (req) => Response.json(await viewCart({ user: await requireUser(req) })));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await addToCart({ user, tap: true }, Item.parse(await body(req))));
});
export const DELETE = route(async (req) => Response.json(await clearCart({ user: await requireUser(req) })));
