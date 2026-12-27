'use client';

import { modelLabel } from '@/lib/model-label';
import { useRef, useState } from 'react';
import extra from '@/data/extra-intents.json';
import intents from '@/data/intents.json';
import { runIntent, summarise, toMarkdown, type Intent, type Result } from '@/lib/evals';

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
    for (const intent of ([...extra, ...intents] as Intent[]).slice(0, count)) {
      if (stop.current) break;
      const r = await runIntent('', intent, mode).catch((e): Result => ({ id: intent.id, text: intent.text, passed: false, failures: [`crashed: ${e.message}`], violations: [], turns: [], toolCalls: 0, ms: 0, tokens: 0, models: [] }));
      setResults((list) => [...list, r]);
      if (mode === 'auto') await wait(3000); // stay under the free per-minute limits
    }
    setRunning(false);
  };

  const s = results.length ? summarise(results) : null;
  return (
    <main className="evals">
      <h1>Genie evals</h1>
      <p>Runs 40 sample requests and 6 harder ones of our own, end to end on this site, each with a new user. Orders are graded from the cart and orders in the database, not from what Genie says. When the right answer is to ask or refuse, the reply is checked too.</p>
      <div className="controls">
        <select aria-label="Number of tasks" value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={running}><option value={6}>6 hard tasks</option><option value={31}>31 tasks (25 samples)</option><option value={46}>All 46 tasks</option></select>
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
    </main>
  );
}
