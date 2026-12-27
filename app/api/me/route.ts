import { requireUser, updateProfile } from '@/lib/auth';
import { body, route } from '@/lib/http';

export const GET = route(async (req) => Response.json({ user: await requireUser(req) }));
export const PUT = route(async (req) => {
  const user = await requireUser(req);
  return Response.json({ user: await updateProfile(user.id, await body(req)) });
});
