import { createUser, issueToken } from '@/lib/auth';
import { rateLimit } from '@/lib/db';
import { body, clientIp, route } from '@/lib/http';

/** Contract endpoint: creates a fresh user with this profile and returns an MCP bearer token. */
export const POST = route(async (req) => {
  await rateLimit(`eval:${clientIp(req)}`, 2000, 3600);
  const { diet: d, allergens: a, city, budget } = await body(req);
  // Accepts "Veg", "non-veg" and "vegetarian" as well as the contract's exact words.
  const diet = typeof d === 'string' ? d.toLowerCase().replace(/[^a-z]/g, '').replace(/vegetarian$/, 'veg').replace(/^eggveg$|^eggiveg$/, 'eggetarian') : d;
  const allergens = typeof a === 'string' ? [a] : a ?? [];
  const user = await createUser({ name: 'Eval user', diet, allergens, city, budget } as never, { kind: 'eval' });
  return Response.json({ token: await issueToken(user.id, 'mcp', 7) }, { status: 201 });
});
