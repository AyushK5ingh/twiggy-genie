import { db } from '@/lib/db';
import { configuredProviders } from '@/lib/llm';
import { route } from '@/lib/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const sql = await db();
  const [counts] = await sql`select (select count(*)::int from restaurants) as restaurants, (select count(*)::int from dishes) as dishes`;
  return Response.json({ ok: true, ...counts, models: configuredProviders() });
});
