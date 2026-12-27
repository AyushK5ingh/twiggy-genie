import { friendView, groupToken } from '@/lib/group';
import { route } from '@/lib/http';

type Ctx = { params: Promise<{ code: string }> };
export const GET = route<Ctx>(async (req, { params }) => { const { code } = await params; return Response.json(await friendView(code, groupToken(req, code))); });
