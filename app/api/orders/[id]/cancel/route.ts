import { requireUser } from '@/lib/auth';
import { cancelOrder } from '@/lib/commerce';
import { route } from '@/lib/http';

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) =>
  Response.json(await cancelOrder({ user: await requireUser(req) }, (await params).id)));
