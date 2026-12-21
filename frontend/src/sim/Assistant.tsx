import { useRef, useState } from 'react';
import { answer, SUGGESTED, type Answer, type Sim } from '../ai/assistant';
import type { Problem } from '../ai/problem';
import { Tex } from '../components/tabs';

interface Turn {
  q: string;
  a: Answer;
  /** what-if comparison from the solver, once it has run */
  run?: { state: 'running' | 'done' | 'failed'; lines: string[] };
}

export function AssistantPanel({ sim, onScenario }: { sim: Sim; onScenario: (label: string, p: Problem) => Promise<string[]> }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const ask = async (question: string) => {
    const text = question.trim();
    if (!text) return;
    setQ('');
    const a = answer(text, sim);
    const idx = turns.length;
    setTurns((t) => [...t, { q: text, a, run: a.scenario ? { state: 'running', lines: [] } : undefined }]);
    setTimeout(() => end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 30);
    if (a.scenario) {
      try {
        const lines = await onScenario(a.scenario.label, a.scenario.problem);
        setTurns((t) => t.map((x, i) => (i === idx ? { ...x, run: { state: 'done', lines } } : x)));
      } catch (e) {
        setTurns((t) => t.map((x, i) => (i === idx ? { ...x, run: { state: 'failed', lines: [(e as Error).message] } } : x)));
      }
      setTimeout(() => end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 30);
    }
  };
  return (
    <section className="flex min-h-0 flex-col" aria-label="Engineering assistant" data-testid="assistant">
      <div className="border-b border-ink-700 px-4 py-2">
        <div className="text-[11px] font-semibold tracking-[0.2em] text-ink-400 uppercase">Engineering assistant</div>
        <div className="text-[11px] text-ink-500">Local and rule-based: answers come from this simulation's solver output; what-if questions rerun the solver.</div>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTED.map((s) => <button key={s} className="btn btn-sm h-auto py-1 text-left text-[11.5px] leading-4" onClick={() => void ask(s)}>{s}</button>)}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="space-y-1.5" data-testid="assistant-turn">
            <div className="ml-6 rounded-sm bg-accent/15 px-2.5 py-1.5 text-[12.5px] text-ink-100">{t.q}</div>
            <div className="rounded-sm border border-ink-700 bg-ink-950/60 px-2.5 py-2 text-[12.5px] leading-5 text-ink-200" data-testid="assistant-answer">
              <div className="mb-1 font-semibold text-ink-100">{t.a.title}</div>
              {t.a.lines.map((l, j) => <p key={j} className="whitespace-pre-wrap">{l}</p>)}
              {t.a.tex?.map((x) => <div key={x} className="text-[0.85em]"><Tex tex={x} /></div>)}
              {t.run && (
                <div className={`mt-2 rounded-sm border p-2 ${t.run.state === 'failed' ? 'border-danger/40' : 'border-accent/40'}`} data-testid="scenario-result">
                  {t.run.state === 'running' ? <span className="text-accent">Solving the scenario with the FEM solver…</span>
                    : t.run.lines.map((l, j) => <div key={j} className={`num text-[12px] ${t.run!.state === 'failed' ? 'text-danger' : ''}`}>{l}</div>)}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t border-ink-700 p-2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <label htmlFor="ask" className="sr-only">Ask about this simulation</label>
        <input id="ask" className="input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this simulation…" data-testid="ask-input" />
        <button className="btn btn-accent btn-sm h-8" type="submit" data-testid="ask-send">Ask</button>
      </form>
    </section>
  );
}
