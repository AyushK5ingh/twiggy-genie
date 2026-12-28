import { requireUser } from '@/lib/auth';
import { route } from '@/lib/http';
import { cartMenu } from '@/lib/menu';

export const GET = route(async (req) => Response.json(await cartMenu(await requireUser(req), new URL(req.url).searchParams.get('restaurant')?.slice(0, 20))));
