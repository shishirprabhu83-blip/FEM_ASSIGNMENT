import { useEffect, useState } from 'react';
import { consistency, fields, type Field, type Level } from '../ai/missing';
import { KIND_LABEL, WANT_LABEL, type Interpretation, type Problem } from '../ai/problem';

const LEVEL: Record<Level, { label: string; cls: string }> = {
  given: { label: 'from text', cls: 'border-ink-600 text-ink-300' },
  derived: { label: 'calculated', cls: 'border-cyan/50 text-cyan' },
  optional: { label: 'optional', cls: 'border-ink-600 text-ink-400' },
  essential: { label: 'required', cls: 'border-danger/60 text-danger' },
  assumable: { label: 'needs approval', cls: 'border-warn/60 text-warn' },
};

export function Detection({ interp, engineLabel, remoteError }: { interp: Interpretation; engineLabel: string; remoteError: string | null }) {
  return (
    <section className="border-b border-ink-700 p-4" aria-label="Detected problem" data-testid="detection">
      <div className="text-[10px] tracking-[0.25em] text-ink-400 uppercase">Detected structure</div>
      <div className="num mt-0.5 text-2xl font-semibold tracking-wide text-ink-50" data-testid="detected-kind">{interp.kind ? KIND_LABEL[interp.kind] : 'NOT SUPPORTED'}</div>
      <div className="mt-2 text-[10px] tracking-[0.25em] text-ink-400 uppercase">Analysis type</div>
      <div className="num text-[13px] text-ink-100">STATIC STRUCTURAL ANALYSIS</div>
      {interp.evidence.length > 0 && (
        <div className="mt-3 text-[12px] text-ink-400">
          {interp.kind ? 'Classified from: ' : 'Matched: '}
          {interp.evidence.map((e) => <span key={e} className="mr-1 inline-block rounded-sm border border-ink-700 px-1.5 py-px text-ink-200">{e}</span>)}
        </div>
      )}
      <div className="mt-3 text-[11px] text-ink-500" data-testid="engine-label">
        {engineLabel}. No confidence score is shown: a rule-based parser has no calibrated probability.
      </div>
      {remoteError && <div className="mt-2 rounded-sm border border-warn/40 bg-warn/10 px-2 py-1.5 text-[12px] text-warn" role="status">{remoteError} The local parser was used instead.</div>}
    </section>
  );
}

function FieldRow({ f, onSet, onApprove }: { f: Field; onSet: (id: string, text: string) => string | null; onApprove: (id: string) => void }) {
  const [text, setText] = useState(f.value);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setText(f.value);
    setErr(null);
  }, [f.value]);
  const commit = (t = text) => {
    if (t === f.value) return;
    const e = onSet(f.id, t);
    setErr(e);
  };
  const lv = LEVEL[f.level];
  const missing = (f.level === 'essential' || f.level === 'assumable') && !f.value;
  const id = `fld-${f.id}`;
  return (
    <div className={`rounded-sm px-2 py-1.5 ${missing ? 'bg-danger/5 ring-1 ring-danger/30' : ''}`} data-testid={`field-${f.id}`}>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="flex-1 text-[12px] text-ink-300">{f.label}</label>
        <span className={`rounded-sm border px-1.5 text-[10px] uppercase tracking-wider ${lv.cls}`}>{f.origin === 'assumed' ? 'approved assumption' : f.origin === 'user' ? 'edited' : lv.label}</span>
      </div>
      {f.kind === 'select' ? (
        <select id={id} className="input mt-1 w-full" value={text} onChange={(e) => { setText(e.target.value); commit(e.target.value); }} data-testid={`input-${f.id}`}>
          {!f.value && <option value="">— choose —</option>}
          {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        <input id={id} className={`input num mt-1 w-full ${err ? 'border-danger' : ''}`} value={text} placeholder={f.placeholder}
          onChange={(e) => setText(e.target.value)} onBlur={() => commit()} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(f.value); }}
          aria-invalid={!!err} aria-describedby={err || f.message ? `${id}-msg` : undefined} data-testid={`input-${f.id}`} />
      )}
      {(err || (f.message && (missing || f.level === 'optional'))) && (
        <div id={`${id}-msg`} className={`mt-1 text-[11.5px] leading-4 ${err ? 'text-danger' : missing ? 'text-ink-200' : 'text-ink-500'}`}>{err ?? f.message}</div>
      )}
      {f.suggestion && !f.value && (
        <div className="mt-1.5 flex items-start gap-2 rounded-sm border border-warn/30 bg-warn/5 p-1.5 text-[11.5px]">
          <div className="flex-1 text-ink-200">Suggested: {f.suggestion.text}<div className="text-ink-500">Reason: {f.suggestion.reason}. Used only if you approve.</div></div>
          <button className="btn btn-sm" onClick={() => onApprove(f.id)} data-testid={`approve-${f.id}`}>Approve</button>
        </div>
      )}
    </div>
  );
}

export function ReviewPanel({ problem, notes, onSet, onApprove }: {
  problem: Problem;
  notes: string[];
  onSet: (id: string, text: string) => string | null;
  onApprove: (id: string) => void;
}) {
  const fs = fields(problem);
  const missing = fs.filter((f) => (f.level === 'essential' || f.level === 'assumable') && !f.value);
  const warn = consistency(problem);
  const groups = [...new Set(fs.map((f) => f.group))];
  return (
    <section className="p-4" aria-label="Parameter review" data-testid="review">
      {missing.length > 0 && (
        <div className="mb-4 rounded-sm border border-danger/40 bg-danger/10 p-3" role="alert" data-testid="missing-info">
          <div className="text-[12px] font-semibold tracking-[0.18em] text-danger uppercase">Additional information required</div>
          <ul className="mt-1.5 space-y-1 text-[12.5px] text-ink-200">
            {missing.map((f) => <li key={f.id}>• {f.message ?? f.label}{f.level === 'assumable' ? ' (enter a value or approve the suggestion)' : ''}</li>)}
          </ul>
        </div>
      )}
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[11px] font-semibold tracking-[0.2em] text-ink-400 uppercase">Extracted parameters</h2>
        <span className="text-[11px] text-ink-500">edit any value · Enter to apply</span>
      </div>
      {problem.wants.length > 0 && (
        <div className="mb-3 text-[12px] text-ink-300">Required output: {problem.wants.map((w) => WANT_LABEL[w]).join(', ')}</div>
      )}
      {problem.material && <div className="mb-3 text-[12px] text-ink-300">Material: <span className="text-ink-100">{problem.material}</span></div>}
      <div className="space-y-3">
        {groups.map((g) => (
          <fieldset key={g} className="rounded-sm border border-ink-700 p-1.5">
            <legend className="px-1 text-[10.5px] tracking-[0.15em] text-ink-400 uppercase">{g}</legend>
            {fs.filter((f) => f.group === g).map((f) => <FieldRow key={f.id} f={f} onSet={onSet} onApprove={onApprove} />)}
          </fieldset>
        ))}
      </div>
      {warn.length > 0 && <div className="mt-3 rounded-sm border border-warn/40 bg-warn/10 p-2 text-[12px] text-warn" role="status">{warn.map((w) => <div key={w}>{w}</div>)}</div>}
      {notes.length > 0 && (
        <details className="mt-3 text-[12px]" open>
          <summary className="cursor-pointer text-ink-400">How the text was read ({notes.length})</summary>
          <ul className="mt-1 space-y-1 text-ink-300">{notes.map((n) => <li key={n}>• {n}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
