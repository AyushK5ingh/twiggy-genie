import { z } from 'zod';
import { rateLimit } from '@/lib/db';
import { friendChange, groupToken } from '@/lib/group';
import { body, route } from '@/lib/http';

type Ctx = { params: Promise<{ code: string }> };
const Input = z.object({ dish_id: z.string().max(20), change: z.union([z.literal(1), z.literal(-1)]) });
export const POST = route<Ctx>(async (req, { params }) => {
  const { code } = await params;
  await rateLimit(`group:${code}`, 600, 3600);
  const { dish_id, change } = Input.parse(await body(req));
  return Response.json(await friendChange(code, groupToken(req, code), dish_id, change));
});
