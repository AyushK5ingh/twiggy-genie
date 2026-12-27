import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { placeOrder } from '@/lib/commerce';
import { hostOrders } from '@/lib/group';
import { body, route } from '@/lib/http';

const Input = z.object({ confirmation_id: z.string().max(80), acknowledge_over_limit: z.boolean().optional() });

export const GET = route(async (req) => Response.json({ orders: await hostOrders(await requireUser(req)) }));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await placeOrder({ user }, Input.parse(await body(req))), { status: 201 });
});
