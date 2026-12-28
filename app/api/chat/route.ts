import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import { z } from 'zod';
import { asks } from '@/lib/asks';
import { requireUser } from '@/lib/auth';
import type { History } from '@/lib/basic';
import { rateLimit } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { runGenie } from '@/lib/genie';
import { body, route } from '@/lib/http';

export const maxDuration = 120;

const Part = z.looseObject({ type: z.string(), text: z.string().optional() });
const Input = z.object({
  messages: z.array(z.looseObject({ role: z.enum(['user', 'assistant']), parts: z.array(Part) })).min(1),
  stream: z.boolean().default(true),
  mode: z.enum(['auto', 'basic']).default('auto'),
  run: z.string().max(60).optional(), // the page's own name for this request, for the Stop button
});

/** Keeps the text, plus a short list of dishes the last reply offered so "the second one" still works. */
function toHistory(messages: z.infer<typeof Input>['messages']): History {
  const recent = messages.slice(-16);
  return recent.map((m, i) => {
    let text = m.parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('').trim().slice(0, 4000);
    if (m.role === 'assistant' && i >= recent.length - 4) {
      const seen = m.parts.flatMap((p: any) => (p.output?.restaurants ?? []).flatMap((r: any) => (r.matching_dishes ?? []).map((d: any) => `${d.dish_id} ${d.name} ₹${d.price} (${r.name})`)));
      if (seen.length) text += `\n[Dishes found earlier: ${seen.slice(0, 12).join('; ').slice(0, 1200)}]`;
    }
    return { role: m.role, text: text || '(no text)' };
  });
}

export const POST = route(async (req) => {
  const user = await requireUser(req);
  const input = Input.parse(await body(req));
  const history = toHistory(input.messages);
  if (history.at(-1)!.role !== 'user') throw new AppError('BAD_INPUT', 'The last message must be from the user.');
  await rateLimit(`chat:${user.id}`, 60, 3600);
  // The model sees the last 16 messages, but an allergy mentioned earlier still counts.
  const said = input.messages.map((m) => ({ role: m.role, text: m.parts.map((p) => (p.type === 'text' ? p.text ?? '' : '')).join(' ').slice(0, 4000) }));
  const events = runGenie(user, history, { mode: input.mode === 'basic' ? 'basic' : undefined, said, run: input.run });

  if (!input.stream) {
    const started = Date.now();
    let text = '';
    const tools: { name: string; input: unknown; error?: string }[] = [];
    for await (const e of events) {
      if (e.type === 'text') text += e.delta;
      if (e.type === 'tool-end') tools.push({ name: e.name, input: null, error: (e.output as any)?.error?.code });
      if (e.type === 'done') return Response.json({ text: text.trim(), tools, model: e.model, usage: e.usage, ms: Date.now() - started });
    }
    throw new AppError('NO_REPLY', 'Genie did not reply. Try again.', 502);
  }

  const stream = createUIMessageStream({
    async execute({ writer }) {
      let textId = '';
      let n = 0;
      let reply = '';
      let refused = false; // Genie wanted to add a stand-in for a missing dish, and has to offer it first
      const endText = () => { if (textId) { writer.write({ type: 'text-end', id: textId }); textId = ''; } };
      for await (const e of events) {
        if (e.type === 'text') {
          if (!textId) { textId = `text-${n++}`; writer.write({ type: 'text-start', id: textId }); }
          reply += e.delta;
          writer.write({ type: 'text-delta', id: textId, delta: e.delta });
        } else if (e.type === 'tool-start') {
          endText();
          writer.write({ type: 'tool-input-available', toolCallId: e.id, toolName: e.name, input: e.input, dynamic: true });
        } else if (e.type === 'tool-end') {
          const code = (e.output as any)?.error?.code;
          if (code === 'SUBSTITUTE_NEEDS_YES') refused = true;
          else if (e.name === 'preview_order' && !code) refused = false;
          writer.write({ type: 'tool-output-available', toolCallId: e.id, output: e.output, dynamic: true });
        } else {
          endText();
          const ask = asks(reply, refused);
          if (ask) writer.write({ type: 'data-ask', data: ask });
          writer.write({ type: 'data-model', data: { model: e.model, usage: e.usage } });
        }
      }
    },
    onError: (e) => { console.error(e); return 'Something went wrong. Try again.'; },
  });
  return createUIMessageStreamResponse({ stream });
});
