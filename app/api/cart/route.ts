import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { addToCart, clearCart, viewCart } from '@/lib/commerce';
import { AppError } from '@/lib/errors';
import { body, route } from '@/lib/http';

const Item = z.object({
  dish_id: z.string().max(20), quantity: z.number().int().min(0).max(20).optional(), mode: z.enum(['add', 'set']).optional(), replace_cart: z.boolean().optional(),
  change: z.number().int().min(-20).max(20).optional(),
});

export const GET = route(async (req) => Response.json(await viewCart({ user: await requireUser(req) })));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await addToCart({ user, tap: true }, Item.parse(await body(req))).catch((e) => {
    // The message of the shared rule tells an assistant what to do next. A person gets only what happened.
    if (!(e instanceof AppError) || e.code !== 'DIFFERENT_RESTAURANT') throw e;
    throw new AppError(e.code, e.message.replace('The cart already has', 'Your cart has').replace(/ Ask the user, .*$/, ''), e.status);
  }));
});
export const DELETE = route(async (req) => Response.json(await clearCart({ user: await requireUser(req) })));
