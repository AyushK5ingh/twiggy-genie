import { requireUser } from '@/lib/auth';
import { previewOrder } from '@/lib/commerce';
import { route } from '@/lib/http';

export const POST = route(async (req) => Response.json(await previewOrder({ user: await requireUser(req) })));
