import { requireUser } from '@/lib/auth';
import { trackOrder } from '@/lib/commerce';
import { isFinal } from '@/lib/domain';
import { route } from '@/lib/http';
import { withRide } from '@/lib/ride';

export const maxDuration = 300;

/** Server-sent events: one message each time the order reaches a new stage, the scooter moves, or the time left changes. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser(req);
  const { id } = await params;
  const look = async () => (await withRide([await trackOrder({ user }, id)]))[0];
  let order = await look(); // 404 before the stream opens
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (s: string) => controller.enqueue(encoder.encode(s));
      try {
        send(`data: ${JSON.stringify(order)}\n\n`);
        while (!isFinal(order.status) && !req.signal.aborted) {
          await new Promise((r) => setTimeout(r, 3000));
          const next = await look();
          send(next.status !== order.status || next.minutes_left !== order.minutes_left || next.ride?.at !== order.ride?.at ? `data: ${JSON.stringify(next)}\n\n` : ': waiting\n\n');
          order = next;
        }
        controller.close();
      } catch {
        try { controller.close(); } catch { /* the browser already left */ }
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
});
