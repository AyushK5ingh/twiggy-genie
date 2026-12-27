/**
 * npm run eval -- [--base http://localhost:3000] [--mode basic] [--limit 31] [--pause 0] [--set chats]
 * `--set chats` runs the tasks of several messages instead of the 46 single requests.
 * Free tiers limit requests per minute, so use --pause 4 (seconds between tasks) with a real model.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import extra from '../data/extra-intents.json';
import chats from '../data/chats.json';
import intents from '../data/intents.json';
import { runChat, runIntent, summarise, toMarkdown, type Chat, type Intent, type Result } from '../lib/evals';

const arg = (name: string, fallback: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const base = arg('base', 'http://localhost:3000').replace(/\/$/, '');
const mode = arg('mode', 'auto') as 'auto' | 'basic';
const pause = Number(arg('pause', '0')) * 1000;

const results: Result[] = [];
const several = arg('set', 'single') === 'chats';
const tasks = (several ? chats : [...extra, ...intents]) as (Chat | Intent)[];
for (const task of tasks.slice(0, Number(arg('limit', '46')))) {
  const r = await ('steps' in task ? runChat(base, task, mode) : runIntent(base, task, mode)).catch((e): Result => ({
    id: task.id, text: 'steps' in task ? task.title : task.text, passed: false, failures: [`crashed: ${e.message}`], violations: [], turns: [], toolCalls: 0, ms: 0, tokens: 0, models: [],
  }));
  results.push(r);
  console.log(`${r.passed ? 'pass' : 'FAIL'}  #${String(r.id).padStart(2)}  ${r.text}${r.passed ? '' : `\n        ${[...r.failures, ...r.violations].join('; ')}`}`);
  if (pause) await new Promise((done) => setTimeout(done, pause));
}
console.log(`\n${toMarkdown(results)}`);
mkdirSync('evals', { recursive: true });
const file = `evals/${mode === 'basic' ? 'basic' : 'model'}${several ? '-chats' : ''}.json`;
writeFileSync(file, JSON.stringify({ ran_at: new Date().toISOString(), mode, summary: summarise(results), results }, null, 2));
console.log(`\nSaved to ${file}`);
