import { useMemo } from 'react';
import { dimLabel, prettyUnit, UNIT_OPTIONS, type Units } from '../lib/units';
import { MODULES } from '../modules';
import { cellKey } from '../modules/common';
import type { Errors, Model, TableSpec } from '../modules/types';
import { useActive, useStudio } from '../store/studio';

function Cell({ spec, value, model, err, disabled, onChange, testId }: {
  spec: TableSpec['cols'][number]; value: string; model: Model; err?: string; disabled: boolean; onChange: (v: string) => void; testId: string;
}) {
  const cls = `cell-input ${err ? 'err' : ''}`;
  if (disabled) return <input className="cell-input opacity-30" value="—" disabled aria-label={spec.label} />;
  if (spec.kind === 'select' || spec.kind === 'ref') {
    const options = spec.kind === 'select' ? spec.options ?? [] : (model.tables[spec.refTable!] ?? []).map((r) => ({ value: r.id, label: r.id }));
    const has = options.some((o) => o.value === value);
    return (
      <select className={cls} value={value} onChange={(e) => onChange(e.target.value)} aria-label={spec.label} aria-invalid={!!err} data-testid={testId}>
        {!has && <option value={value}>{value || '—'}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  return (
    <input
      className={cls}
      value={value}
      inputMode="decimal"
      placeholder={spec.optional ? (spec.hint ?? '') : ''}
      onChange={(e) => onChange(e.target.value)}
      aria-label={spec.label}
      aria-invalid={!!err}
      data-testid={testId}
    />
  );
}

function EditableTable({ spec, model, errors }: { spec: TableSpec; model: Model; errors: Errors }) {
  const update = useStudio((s) => s.updateCell);
  const add = useStudio((s) => s.addRow);
  const remove = useStudio((s) => s.removeRow);
  const rows = model.tables[spec.key] ?? [];
  const tableErr = errors[`${spec.key}.table`];
  return (
    <details open className="group border-b border-ink-700" data-testid={`table-${spec.key}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-[13px] font-semibold text-ink-200 hover:bg-ink-850">
        <span><span className="mr-1.5 inline-block text-ink-400 transition-transform group-open:rotate-90">▸</span>{spec.title}</span>
        <span className="num text-xs font-normal text-ink-400">{rows.length}</span>
      </summary>
      <div className="px-2 pb-2">
        {spec.note && <p className="mb-1 px-1 text-[11.5px] leading-4 text-ink-400">{spec.note}</p>}
        {rows.length > 0 && (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full table-fixed border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className="w-6" />
                  {spec.cols.map((c) => (
                    <th key={c.key} className="px-1 pb-1 text-left align-bottom text-[11px] font-medium leading-tight text-ink-300" style={c.width ? { width: c.width } : undefined}>
                      {c.label}
                      {c.dim && c.dim !== 'none' && <div className="font-normal text-ink-400">{dimLabelFor(c.dim, model.units)}</div>}
                    </th>
                  ))}
                  <th className="w-6" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => {
                  return (
                    <tr key={r} className="align-top">
                      <td className="num pt-1.5 text-center text-[11px] text-ink-400">{r + 1}</td>
                      {spec.cols.map((c) => {
                        const k = cellKey(spec.key, r, c.key);
                        const disabled = !!c.enabledIf && !c.enabledIf(row);
                        return (
                          <td key={c.key} className="px-0.5 py-0.5">
                            <Cell spec={c} value={row[c.key] ?? ''} model={model} err={disabled ? undefined : errors[k]} disabled={disabled}
                              onChange={(v) => update(spec.key, r, c.key, v)} testId={`cell-${k}`} />
                            {!disabled && errors[k] && <div className="mt-0.5 text-[10.5px] leading-3 text-danger" role="alert">{errors[k]}</div>}
                          </td>
                        );
                      })}
                      <td className="pt-1">
                        <button className="h-6 w-6 rounded text-ink-400 hover:bg-ink-700 hover:text-danger" title="Delete row" aria-label={`Delete ${spec.title} row ${r + 1}`}
                          onClick={() => remove(spec.key, r)}>×</button>
                      </td>
                    </tr>
                  );
                })}
                {Object.keys(errors).filter((e) => e.startsWith(`${spec.key}.`) && e.endsWith('.row')).map((e) => (
                  <tr key={e}><td /><td colSpan={spec.cols.length} className="text-[11px] text-danger">Row {Number(e.split('.')[1]) + 1}: {errors[e]}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tableErr && <p className="px-1 text-[11px] text-danger">{tableErr}</p>}
        <button className="btn btn-sm mt-1" onClick={() => add(spec.key)} data-testid={`add-${spec.key}`}>+ Add row</button>
      </div>
    </details>
  );
}

const dimLabelFor = (d: Parameters<typeof dimLabel>[0], u: Units) => dimLabel(d, u);

function UnitBar({ units }: { units: Units }) {
  const setUnits = useStudio((s) => s.setUnits);
  return (
    <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 px-3 py-2">
      {(Object.keys(UNIT_OPTIONS) as (keyof Units)[]).map((k) => (
        <label key={k} className="flex flex-col text-[11px] text-ink-400">
          {UNIT_OPTIONS[k].label}
          <select className="cell-input border-ink-600 text-[13px]" value={units[k]} onChange={(e) => setUnits({ [k]: e.target.value } as Partial<Units>)} data-testid={`unit-${k}`}>
            {(UNIT_OPTIONS[k].options as string[]).map((o) => <option key={o} value={o}>{prettyUnit(o)}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}

export function InputPanel() {
  const { kind, st } = useActive();
  const setScalar = useStudio((s) => s.setScalar);
  const setBc = useStudio((s) => s.setBcMethod);
  const def = MODULES[kind!];
  const model = st!.model;
  const clientErrors = useMemo(() => def.validate(model), [def, model]);
  const errors = { ...clientErrors, ...st!.serverErrors };
  const api = st!.apiError;
  return (
    <div className="flex flex-col">
      <div className="border-b border-ink-700">
        <div className="px-3 pt-3 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Units</div>
        <UnitBar units={model.units} />
      </div>
      {api && (
        <div className="m-3 rounded-md border border-danger/50 bg-danger/10 p-3 text-[13px]" role="alert" data-testid="api-error">
          <div className="font-semibold text-danger">{api.error}</div>
          {api.fix && <div className="mt-1 whitespace-pre-wrap text-ink-200">{api.code === 'offline' ? <code className="num text-xs">{api.fix}</code> : `Fix: ${api.fix}`}</div>}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 border-b border-ink-700 px-3 py-2">
        {def.scalars.map((s) => {
          const k = `scalar.${s.key}`;
          if (s.kind === 'check')
            return (
              <label key={s.key} className="flex items-center gap-2 text-[13px] text-ink-200">
                <input type="checkbox" className="accent-[#7c9cff]" checked={model.scalars[s.key] === '1'} onChange={(e) => setScalar(s.key, e.target.checked ? '1' : '0')} />
                {s.label}
              </label>
            );
          if (s.kind === 'select')
            return (
              <label key={s.key} className="flex flex-col text-[11px] text-ink-400">{s.label}
                <select className="cell-input border-ink-600" value={model.scalars[s.key]} onChange={(e) => setScalar(s.key, e.target.value)}>
                  {s.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            );
          return (
            <label key={s.key} className="flex w-32 flex-col text-[11px] text-ink-400">
              {s.label} {s.dim && `(${dimLabel(s.dim, model.units)})`}
              <input className={`cell-input border-ink-600 ${errors[k] ? 'err' : ''}`} value={model.scalars[s.key] ?? ''} onChange={(e) => setScalar(s.key, e.target.value)} data-testid={`scalar-${s.key}`} aria-invalid={!!errors[k]} />
              {errors[k] && <span className="text-[10.5px] text-danger" role="alert">{errors[k]}</span>}
            </label>
          );
        })}
        <label className="flex flex-col text-[11px] text-ink-400">Boundary conditions
          <select className="cell-input border-ink-600" value={model.bcMethod} onChange={(e) => setBc(e.target.value as 'elimination' | 'penalty')} data-testid="bc-method">
            <option value="elimination">Elimination</option>
            <option value="penalty">Penalty</option>
          </select>
        </label>
      </div>
      {def.tables.map((t) => <EditableTable key={t.key} spec={t} model={model} errors={errors} />)}
    </div>
  );
}
