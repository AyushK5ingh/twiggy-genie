/**
 * npm run eval -- [--base http://localhost:3000] [--mode basic] [--limit 25] [--pause 0]
 * Free tiers limit requests per minute, so use --pause 4 (seconds between tasks) with a real model.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import extra from '../data/extra-intents.json';
import intents from '../data/intents.json';
import { runIntent, summarise, toMarkdown, type Intent, type Result } from '../lib/evals';

const arg = (name: string, fallback: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const base = arg('base', 'http://localhost:3000').replace(/\/$/, '');
const mode = arg('mode', 'auto') as 'auto' | 'basic';
const pause = Number(arg('pause', '0')) * 1000;

const results: Result[] = [];
for (const intent of ([...extra, ...intents] as Intent[]).slice(0, Number(arg('limit', '46')))) {
  const r = await runIntent(base, intent, mode).catch((e): Result => ({
    id: intent.id, text: intent.text, passed: false, failures: [`crashed: ${e.message}`], violations: [], turns: [], toolCalls: 0, ms: 0, tokens: 0, models: [],
  }));
  results.push(r);
  console.log(`${r.passed ? 'pass' : 'FAIL'}  #${String(r.id).padStart(2)}  ${r.text}${r.passed ? '' : `\n        ${[...r.failures, ...r.violations].join('; ')}`}`);
  if (pause) await new Promise((done) => setTimeout(done, pause));
}
console.log(`\n${toMarkdown(results)}`);
mkdirSync('evals', { recursive: true });
const file = `evals/${mode === 'basic' ? 'basic' : 'model'}.json`;
writeFileSync(file, JSON.stringify({ ran_at: new Date().toISOString(), mode, summary: summarise(results), results }, null, 2));
console.log(`\nSaved to ${file}`);
