import { requireUser } from '@/lib/auth';
import { goodNow } from '@/lib/home';
import { route } from '@/lib/http';

export const GET = route(async (req) => Response.json(await goodNow(await requireUser(req))));
