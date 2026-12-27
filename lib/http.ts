import { ZodError } from 'zod';
import { AppError } from './errors';

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Turns expected failures into JSON with a stable code, and hides everything else. */
export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof AppError) return Response.json(e.toJSON(), { status: e.status });
      if (e instanceof ZodError) return Response.json({ error: { code: 'BAD_INPUT', message: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') } }, { status: 400 });
      if (e instanceof SyntaxError) return Response.json({ error: { code: 'BAD_JSON', message: 'The request body is not valid JSON.' } }, { status: 400 });
      console.error(e);
      return Response.json({ error: { code: 'INTERNAL', message: 'Something went wrong. Try again.' } }, { status: 500 });
    }
  };
}

export async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  const data: unknown = text ? JSON.parse(text) : {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AppError('BAD_JSON', 'Send a JSON object.');
  return data as Record<string, unknown>;
}

export const clientIp = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
