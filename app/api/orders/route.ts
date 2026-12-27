import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { listOrders, placeOrder } from '@/lib/commerce';
import { body, route } from '@/lib/http';

const Input = z.object({ confirmation_id: z.string().max(80), acknowledge_over_limit: z.boolean().optional() });

export const GET = route(async (req) => Response.json({ orders: await listOrders({ user: await requireUser(req) }) }));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await placeOrder({ user }, Input.parse(await body(req))), { status: 201 });
});
