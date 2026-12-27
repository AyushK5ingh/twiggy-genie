import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

/**
 * Free-tier providers, tried in this order. All of them speak the OpenAI chat format,
 * so adding a key is enough to add a provider. A provider that hits its limit rests for a while.
 */
const PROVIDERS = [
  { name: 'gemini', env: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', models: ['gemini-flash-lite-latest', 'gemini-flash-latest'] },
  { name: 'groq', env: 'GROQ_API_KEY', baseURL: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] },
  { name: 'openrouter', env: 'OPENROUTER_API_KEY', baseURL: 'https://openrouter.ai/api/v1', models: ['openrouter/free'] },
];

export type Candidate = { id: string; model: LanguageModel };

const resting = new Map<string, number>();

export function configuredProviders(): string[] {
  return PROVIDERS.filter((p) => process.env[p.env]).map((p) => p.name).concat(process.env.LLM_API_KEY ? ['custom'] : []);
}

/** Every model we may use right now. Override a provider's models with, for example, GROQ_MODELS=a,b. */
export function candidates(): Candidate[] {
  const list = [...PROVIDERS];
  if (process.env.LLM_API_KEY && process.env.LLM_BASE_URL) list.unshift({ name: 'custom', env: 'LLM_API_KEY', baseURL: process.env.LLM_BASE_URL, models: [] });
  return list.flatMap((p) => {
    const apiKey = process.env[p.env]?.trim();
    if (!apiKey) return [];
    const provider = createOpenAICompatible({ name: p.name, baseURL: p.baseURL, apiKey, includeUsage: true });
    const override = process.env[`${p.name === 'custom' ? 'LLM' : p.name.toUpperCase()}_MODELS`];
    const models = override ? override.split(',').map((m) => m.trim()).filter(Boolean) : p.models;
    return models.map((m) => ({ id: `${p.name}/${m}`, model: provider(m) }));
  }).filter((c) => (resting.get(c.id) ?? 0) < Date.now());
}

export function rest(id: string, error: unknown) {
  const status = (error as { statusCode?: number })?.statusCode;
  // A limit clears quickly. A bad key or a removed model will not, so leave it alone for longer.
  const seconds = status === 429 ? 60 : status && [401, 403, 404].includes(status) ? 600 : 30;
  resting.set(id, Date.now() + seconds * 1000);
}
