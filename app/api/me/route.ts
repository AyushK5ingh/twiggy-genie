import { requireUser, updateProfile } from '@/lib/auth';
import { body, route } from '@/lib/http';

export const GET = route(async (req) => Response.json({ user: await requireUser(req) }));
export const PUT = route(async (req) => {
  const user = await requireUser(req);
  const input = await body(req);
  // Fields that were not sent keep their value, so changing the budget can never clear an allergy.
  const moved = input.city !== undefined || input.area !== undefined;
  return Response.json({ user: await updateProfile(user.id, { ...user, ...(moved && { area: undefined, address: undefined }), ...input }) });
});
