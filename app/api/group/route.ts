import { requireUser } from '@/lib/auth';
import { closeGroup, hostGroup, openGroup } from '@/lib/group';
import { route } from '@/lib/http';

export const GET = route(async (req) => Response.json({ group: await hostGroup(await requireUser(req)) }));
export const POST = route(async (req) => Response.json({ group: await openGroup(await requireUser(req)) }, { status: 201 }));
export const DELETE = route(async (req) => { await closeGroup(await requireUser(req)); return Response.json({ group: null }); });
