import { createUser, issueToken, sessionCookie } from '@/lib/auth';
import { rateLimit } from '@/lib/db';
import { clientIp, route } from '@/lib/http';

/** A fresh, separate guest account, so reviewers never see each other's carts. */
export const POST = route(async (req) => {
  await rateLimit(`demo:${clientIp(req)}`, 300, 3600);
  const user = await createUser({ name: 'Guest', diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }, { kind: 'demo' });
  return Response.json({ user }, { status: 201, headers: { 'Set-Cookie': sessionCookie(await issueToken(user.id, 'session', 7)) } });
});
