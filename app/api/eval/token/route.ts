import { createUser, issueToken } from '@/lib/auth';
import { rateLimit } from '@/lib/db';
import { body, clientIp, route } from '@/lib/http';

/** Contract endpoint: creates a fresh user with this profile and returns an MCP bearer token. */
export const POST = route(async (req) => {
  await rateLimit(`eval:${clientIp(req)}`, 2000, 3600);
  const { diet, allergens, city, budget } = await body(req);
  const user = await createUser({ name: 'Eval user', diet, allergens, city, budget } as never, { kind: 'eval' });
  return Response.json({ token: await issueToken(user.id, 'mcp', 7) }, { status: 201 });
});
