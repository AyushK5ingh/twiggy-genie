import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { stopChat } from '@/lib/commerce';
import { body, route } from '@/lib/http';

/** The Stop button. When this has answered, that chat message changes nothing any more: no dish, no order, no cancelling. */
export const POST = route(async (req) => {
  const user = await requireUser(req);
  await stopChat(user.id, z.object({ run: z.string().min(1).max(60) }).parse(await body(req)).run);
  return Response.json({ stopped: true });
});
