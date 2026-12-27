import { requireUser } from '@/lib/auth';
import { trackOrder } from '@/lib/commerce';
import { route } from '@/lib/http';

export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) =>
  Response.json(await trackOrder({ user: await requireUser(req) }, (await params).id)));
