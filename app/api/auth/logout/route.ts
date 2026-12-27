import { logout, sessionCookie } from '@/lib/auth';
import { route } from '@/lib/http';

export const POST = route(async (req) => {
  await logout(req);
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie('', 0) } });
});
