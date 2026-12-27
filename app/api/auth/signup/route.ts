import { z } from 'zod';
import { createUser, issueToken, sessionCookie } from '@/lib/auth';
import { rateLimit } from '@/lib/db';
import { body, clientIp, route } from '@/lib/http';

const Input = z.object({ email: z.email().transform((e) => e.toLowerCase()), password: z.string().min(8, 'Use at least 8 characters').max(200) });

export const POST = route(async (req) => {
  await rateLimit(`signup:${clientIp(req)}`, 200, 3600);
  const data = await body(req);
  const { email, password } = Input.parse(data);
  const user = await createUser(data, { email, password });
  return Response.json({ user }, { status: 201, headers: { 'Set-Cookie': sessionCookie(await issueToken(user.id, 'session', 7)) } });
});
