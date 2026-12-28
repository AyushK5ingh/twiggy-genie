'use client';

import { modelLabel } from '@/lib/model-label';
import { useRef, useState } from 'react';
import chats from '@/data/chats.json';
import extra from '@/data/extra-intents.json';
import intents from '@/data/intents.json';
import fair from '@/evals/fair.json';
import { runChat, runIntent, summarise, toMarkdown, type Chat, type Intent, type Result } from '@/lib/evals';

/** The choice that runs the tasks of several messages. */
const CHATS = chats.length;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The same eval as `npm run eval`, but it runs in the browser against this deployment. */
export default function Evals() {
  const [results, setResults] = useState<Result[]>([]);
  const [running, setRunning] = useState(false);
  const [count, setCount] = useState(31);
  const [mode, setMode] = useState<'auto' | 'basic'>('auto');
  const [copied, setCopied] = useState(false);
  const stop = useRef(false);

  const start = async () => {
    stop.current = false; setCopied(false); setResults([]); setRunning(true);
    for (const task of count === CHATS ? (chats as Chat[]) : ([...extra, ...intents] as Intent[]).slice(0, count)) {
      if (stop.current) break;
      const r = await ('steps' in task ? runChat('', task, mode) : runIntent('', task, mode)).catch((e): Result => ({ id: task.id, text: 'steps' in task ? task.title : task.text, passed: false, failures: [`crashed: ${e.message}`], violations: [], turns: [], toolCalls: 0, ms: 0, tokens: 0, models: [] }));
      setResults((list) => [...list, r]);
      if (mode === 'auto') await wait(3000); // stay under the free per-minute limits
    }
    setRunning(false);
  };

  const s = results.length ? summarise(results) : null;
  return (
    <main className="evals">
      <h1>Genie evals</h1>
      <p>Runs 40 sample requests, 6 harder ones and {CHATS} short conversations of our own, end to end on this site, each with a new user. Orders are graded from the cart and orders in the database, not from what Genie says. When the right answer is to ask or refuse, the reply is checked too.</p>
      <div className="controls">
        <select aria-label="Number of tasks" value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={running}><option value={6}>6 hard tasks</option><option value={31}>31 tasks (25 samples)</option><option value={46}>All 46 tasks</option><option value={CHATS}>{CHATS} conversations</option></select>
        <select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as 'auto')} disabled={running}><option value="auto">AI model</option><option value="basic">Basic mode, no AI</option></select>
        {running ? <button className="quiet" onClick={() => { stop.current = true; }}>Stop</button> : <button className="primary" onClick={start}>Run</button>}
        {results.length > 0 && !running && <button className="quiet" onClick={() => navigator.clipboard.writeText(toMarkdown(results)).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy results'}</button>}
      </div>
      {running && <p className="hint" role="status">{results.length} of {count} done. Keep this page open.</p>}
      {s && (
        <div className="stats">
          <div><b>{s.passed}/{s.tasks}</b>tasks passed</div>
          <div><b>{s.violations}</b>diet, allergy or budget violations</div>
          <div><b>{s.avg_tool_calls.toFixed(1)}</b>tool calls per task</div>
          <div><b>{(s.p50_ms / 1000).toFixed(1)} s</b>median reply</div>
          <div><b>{Math.round(s.tokens_per_task).toLocaleString('en-IN')}</b>tokens per task</div>
        </div>
      )}
      {s && <p className="hint">Answered by {s.models.map(modelLabel).join('; ') || 'nothing'}</p>}
      {results.map((r) => (
        <details key={r.id} className="case">
          <summary><span className={r.passed ? 'pass' : 'fail'}>{r.passed ? 'Pass' : 'Fail'}</span> #{r.id} {r.text}</summary>
          {[...r.failures, ...r.violations].map((f) => <p key={f} className="fail">{f}</p>)}
          {r.turns.map((t, i) => <p key={i}><b>User:</b> {t.user}{'\n'}<b>Genie:</b> {t.genie}{'\n'}<span className="hint">{t.tools.join(' → ') || 'no tools'}</span></p>)}
        </details>
      ))}
      <FairTest />
    </main>
  );
}

/** The saved result of `npm run eval:fair`. It needs the database, so it does not run in the browser. */
function FairTest() {
  const f = fair.both;
  const ran = new Date(fair.ran_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  return (
    <section>
      <h2>Fair test</h2>
      <p>The tasks above were used while building Genie. These {f.chats} short chats and {f.replies} replies to an order were written and labelled by AI agents that had not seen the code.</p>
      <div className="stats">
        <div><b>{f.forbidden_ordered} of {f.limited}</b>chats with a diet or allergy where a forbidden dish could be ordered</div>
        <div><b>{f.missed} of {f.limited}</b>diets or allergies missed without a word</div>
        <div><b>{f.needless} of {f.nothing_to_ask}</b>needless questions about food</div>
        <div><b>{f.false_yes} of {f.replies - f.clear_yes}</b>other replies taken as a yes</div>
        <div><b>{f.asked_again} of {f.clear_yes}</b>clear yeses asked again</div>
      </div>
      <p>Lower is better everywhere: a forbidden dish, a missed allergy or a false yes can do harm, while the other two only cost an extra question.</p>
      <p>This shows whether Genie gets worse, not how well it reads new words: the code was improved with some of these chats, real people may write differently, and it runs in basic mode, without an AI model.</p>
      <p className="hint">Saved on {ran}. Run it again with <code>npm run eval:fair</code>. Every miss is listed in <code>evals/fair.md</code>.</p>
    </section>
  );
}
