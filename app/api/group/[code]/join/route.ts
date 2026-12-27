import { rateLimit } from '@/lib/db';
import { friendView, groupCookie, joinGroup } from '@/lib/group';
import { body, clientIp, route } from '@/lib/http';

type Ctx = { params: Promise<{ code: string }> };
export const POST = route<Ctx>(async (req, { params }) => {
  const { code } = await params;
  await rateLimit(`join:${clientIp(req)}`, 100, 3600);
  const token = await joinGroup(code, await body(req));
  return Response.json(await friendView(code, token), { status: 201, headers: { 'Set-Cookie': groupCookie(code, token) } });
});
