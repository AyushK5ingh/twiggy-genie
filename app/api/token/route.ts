import { issueToken, requireUser } from '@/lib/auth';
import { rateLimit } from '@/lib/db';
import { route } from '@/lib/http';

/** Creates a bearer token for using /mcp from Claude, Cursor or MCP Inspector. */
export const POST = route(async (req) => {
  const user = await requireUser(req);
  await rateLimit(`token:${user.id}`, 10, 3600);
  return Response.json({ token: await issueToken(user.id, 'mcp', 30), expires_in_days: 30 }, { status: 201 });
});
