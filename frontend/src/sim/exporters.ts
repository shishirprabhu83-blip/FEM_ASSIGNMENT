/** CSV and summary downloads for the AI workspace (the PDF comes from lib/pdf). */
import type { SolveResponse } from '../api/types';
import { stepsMarkdown } from '../components/tabs';
import { projectInfo, teamLine } from '../config/projectInfo';
import { keyResults } from '../ai/assistant';
import { fmt } from '../lib/format';
import { fields } from '../ai/missing';
import { KIND_LABEL, type Interpretation, type Problem } from '../ai/problem';

export function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function table(title: string, rows: Record<string, unknown>[]): string {
  if (!rows.length) return `${title}\n(none)\n`;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [title, cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}

/** All result tables of a solve in one CSV file (sections separated by a blank line). */
export function resultsCsv(res: SolveResponse): string {
  const u = Object.entries(res.units).map(([k, v]) => `${k}=${v}`).join('; ');
  return [
    `# FEM Studio results (${res.problem}); units: ${u}`,
    table('Nodes', res.nodes),
    table('Elements', res.elements),
    table('Reactions', res.reactions as unknown as Record<string, unknown>[]),
    table('Equilibrium check', res.checks.equilibrium as unknown as Record<string, unknown>[]),
  ].join('\n');
}

/** Plain-text/Markdown summary of the whole simulation. */
export function summaryMarkdown(text: string, interp: Interpretation, p: Problem, res: SolveResponse, extra: string[] = []): string {
  const given = fields(p).filter((f) => f.value).map((f) => `| ${f.group} | ${f.label} | ${f.value.replace(/\|/g, '/')} | ${f.level === 'given' ? 'from the text' : f.level} |`);
  const kr = keyResults(p, res).map((k) => `| ${k.label} | ${fmt(k.value, 5)} ${k.unit} | ${k.where} |`);
  return [
    `# ${projectInfo.title}: simulation summary`,
    '',
    `${projectInfo.university} · ${projectInfo.department}`,
    `Team: ${teamLine()} · Guide: ${projectInfo.guide.name}`,
    `Generated ${new Date().toLocaleString()}`,
    '',
    '## Problem statement',
    '',
    text,
    '',
    `Detected structure: ${KIND_LABEL[p.kind]} · Analysis type: STATIC STRUCTURAL ANALYSIS · Interpreter: ${interp.engine === 'ai' ? 'AI model via backend' : 'local rule-based parser'}`,
    '',
    '## Given data (as reviewed)',
    '',
    '| Group | Quantity | Value | Source |',
    '|---|---|---|---|',
    ...given,
    '',
    interp.notes.length ? `## Interpretation notes\n\n${interp.notes.map((n) => `- ${n}`).join('\n')}\n` : '',
    '## Key results (from the FEM solver)',
    '',
    '| Result | Value | Where |',
    '|---|---|---|',
    ...kr,
    '',
    `Equilibrium: ${res.checks.passed ? 'satisfied' : 'NOT satisfied'} (max relative residual ${res.checks.max_relative_residual.toExponential(2)})`,
    '',
    ...extra,
    stepsMarkdown(p.kind, res),
  ].join('\n');
}
