import { z } from 'zod';
import { issueToken, login, sessionCookie } from '@/lib/auth';
import { body, route } from '@/lib/http';

const Input = z.object({ email: z.string().max(200).transform((e) => e.trim().toLowerCase()), password: z.string().max(200) });

export const POST = route(async (req) => {
  const { email, password } = Input.parse(await body(req));
  const user = await login(email, password);
  return Response.json({ user }, { headers: { 'Set-Cookie': sessionCookie(await issueToken(user.id, 'session', 7)) } });
});
