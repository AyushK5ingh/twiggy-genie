const NAMES: Record<string, string> = {
  basic: 'basic mode, no AI',
  'gemini/gemini-flash-lite-latest': 'Gemini Flash-Lite by Google',
  'gemini/gemini-flash-latest': 'Gemini Flash by Google',
  'groq/openai/gpt-oss-120b': 'GPT-OSS 120B, an open model by OpenAI, running on Groq',
  'groq/openai/gpt-oss-20b': 'GPT-OSS 20B, an open model by OpenAI, running on Groq',
  'openrouter/openrouter/free': 'a free model chosen by OpenRouter',
};

/** Says who made the model and who runs it. Unknown models keep their plain id, so the label is never a guess. */
export const modelLabel = (id: string) => NAMES[id] ?? id;
