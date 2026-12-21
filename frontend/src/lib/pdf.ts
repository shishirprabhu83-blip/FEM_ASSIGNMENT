import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ModuleKind, SolveResponse } from '../api/types';
import { figToPng } from '../components/Plot';
import { projectInfo } from '../config/projectInfo';
import { MODULES } from '../modules';
import type { Model } from '../modules/types';
import { diagramFigure, diagramHeight } from './diagrams';
import { fmt } from './format';
import { dimLabel } from './units';

/* jsPDF's standard fonts are Latin-1 only: spell out the symbols the solver uses. */
const MAP: Record<string, string> = {
  '−': '-', 'σ': 'sigma', 'ε': 'eps', 'θ': 'theta', 'α': 'alpha', 'Δ': 'D', 'Σ': 'Sum', '×': 'x', '·': '*',
  '²': '^2', '³': '^3', '⁴': '^4', '√': 'sqrt', '→': '->', '≤': '<=', '≥': '>=', '∫': 'int', 'ᵀ': '^T',
  '↺': '(ccw)', '↻': '(cw)', '₁': '1', '₂': '2', 'ρ': 'rho', '↑': 'up', 'π': 'pi', '…': '...', '′': "'", '–': '-', '—': '-',
  '∑': 'Sum', '⟶': '->', '≈': '~',
};
export function latin(s: string): string {
  let out = '';
  for (const ch of s) out += MAP[ch] ?? (ch.charCodeAt(0) < 256 ? ch : '?');
  return out;
}

/** Loads an image URL as a data URL with its pixel size; null if it cannot be loaded. */
async function imageData(src: string): Promise<{ url: string; w: number; h: number } | null> {
  try {
    const blob = await (await fetch(src)).blob();
    const url = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
    const img = new Image();
    img.src = url;
    await img.decode();
    return { url, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    return null;
  }
}

const ACCENT: [number, number, number] = [79, 140, 255];

export interface ReportExtra {
  /** the problem as the user wrote it */
  problem?: string;
  /** interpretation and approved assumptions */
  assumptions?: string[];
  /** other lines, e.g. scenarios compared */
  notes?: string[];
}

export async function exportPdf(kind: ModuleKind, model: Model, res: SolveResponse, canvas: HTMLCanvasElement | null, extra: ReportExtra = {}): Promise<void> {
  const def = MODULES[kind];
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  let y = M;
  const ensure = (h: number) => {
    if (y + h > H - M) {
      doc.addPage();
      y = M;
    }
  };
  const heading = (t: string, size = 13) => {
    ensure(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    doc.setTextColor(20, 24, 32);
    doc.text(latin(t), M, y);
    y += size * 0.55;
  };
  const para = (t: string, font: 'helvetica' | 'courier' = 'helvetica', size = 9.5) => {
    doc.setFont(font, 'normal');
    doc.setFontSize(size);
    doc.setTextColor(40, 44, 52);
    const lines = doc.splitTextToSize(latin(t), W - 2 * M) as string[];
    for (const l of lines) {
      ensure(size * 0.45);
      doc.text(l, M, y);
      y += size * 0.42;
    }
    y += 1;
  };
  const table = (head: string[], body: (string | number)[][], mono = true) => {
    autoTable(doc, {
      startY: y,
      head: [head.map(latin)],
      body: body.map((r) => r.map((c) => latin(String(c)))),
      margin: { left: M, right: M },
      styles: { fontSize: 8, cellPadding: 1.2, font: mono ? 'courier' : 'helvetica' },
      headStyles: { fillColor: ACCENT, textColor: [13, 16, 32], font: 'helvetica' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  };

  // cover page with project credits (from config/projectInfo)
  {
    const P = projectInfo;
    doc.setFillColor(8, 11, 16);
    doc.rect(0, 0, W, H, 'F');
    const logo = await imageData(P.universityLogo);
    if (logo) {
      const lw = 64, lh = lw * (logo.h / logo.w);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(M, 14, lw + 8, lh + 6, 1.5, 1.5, 'F');
      doc.addImage(logo.url, 'PNG', M + 4, 17, lw, lh);
    }
    doc.setDrawColor(...ACCENT);
    doc.setLineWidth(0.4);
    doc.line(M, 70, W - M, 70);
    doc.setTextColor(79, 140, 255);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(latin(P.subtitle.toUpperCase()), M, 52, { charSpace: 1.2 });
    doc.setTextColor(232, 236, 242);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(34);
    doc.text(latin(P.title.toUpperCase()), M, 65, { charSpace: 2 });
    doc.setFontSize(18);
    doc.text(latin(`${def.title} analysis report`), M, 86);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(151, 162, 180);
    doc.text(latin(new Date().toLocaleString()), M, 94);
    let cy = 140;
    doc.setFontSize(8.5);
    doc.setTextColor(63, 213, 242);
    doc.text('PROJECT DEVELOPED BY STUDENTS OF', M, cy, { charSpace: 1 });
    doc.setTextColor(232, 236, 242);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(latin(P.university.toUpperCase()), M, cy + 8);
    cy += 24;
    for (const m of P.team) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(232, 236, 242);
      doc.text(latin(m.name), M, cy);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(151, 162, 180);
      doc.text(latin(`Roll No. ${m.rollNo}`), W - M, cy, { align: 'right' });
      cy += 9;
    }
    cy += 10;
    doc.setFontSize(8.5);
    doc.setTextColor(63, 213, 242);
    doc.text('PROJECT GUIDE', M, cy, { charSpace: 1 });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(232, 236, 242);
    doc.text(latin(P.guide.name), M, cy + 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(151, 162, 180);
    doc.text(latin(`${P.guide.designation}, ${P.guide.department}`), M, cy + 14);
    doc.text(latin(P.guide.university), M, cy + 19);
    doc.setFontSize(8);
    doc.text(latin('All values in this report were computed by the FEM Studio solver.'), M, H - M);
    doc.addPage();
  }

  // title
  doc.setFillColor(19, 22, 25);
  doc.rect(0, 0, W, 24, 'F');
  doc.setTextColor(230, 233, 237);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(latin(`FEM Studio report: ${def.title}`), M, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(new Date().toLocaleString(), W - M, 15, { align: 'right' });
  y = 32;
  para(`Units: length ${model.units.length}, force ${model.units.force}, E ${model.units.modulus}, area ${model.units.area}, I ${model.units.inertia}, small lengths ${model.units.small}. Results: displacement ${res.units.displacement}, stress ${res.units.stress}. Boundary conditions by ${model.bcMethod}.`);

  if (extra.problem) {
    heading('Problem statement');
    para(extra.problem);
  }
  if (extra.assumptions?.length) {
    heading('Interpretation and assumptions');
    extra.assumptions.forEach((a) => para(`- ${a}`));
  }
  if (extra.notes?.length) {
    heading('Notes');
    extra.notes.forEach((a) => para(`- ${a}`));
  }

  heading('Input data');
  for (const s of def.scalars) para(`${s.label}: ${model.scalars[s.key] === '1' ? 'yes' : model.scalars[s.key] === '0' ? 'no' : model.scalars[s.key]}${s.dim ? ` ${dimLabel(s.dim, model.units)}` : ''}`);
  for (const t of def.tables) {
    const rows = model.tables[t.key] ?? [];
    if (!rows.length) continue;
    para(t.title, 'helvetica', 10);
    table(t.cols.map((c) => `${c.label}${c.dim ? ` (${dimLabel(c.dim, model.units)})` : ''}`), rows.map((r) => t.cols.map((c) => (c.enabledIf && !c.enabledIf(r) ? '-' : r[c.key] ?? ''))));
  }

  if (canvas) {
    try {
      const img = canvas.toDataURL('image/png');
      const ratio = canvas.height / canvas.width;
      const w = W - 2 * M;
      ensure(w * ratio + 8);
      heading('3D result view');
      doc.setFillColor(16, 19, 23);
      doc.rect(M, y, w, w * ratio, 'F');
      doc.addImage(img, 'PNG', M, y, w, w * ratio);
      y += w * ratio + 6;
    } catch {
      para('(3D view could not be captured)');
    }
  }

  heading('Key results');
  const sum = res.summary as Record<string, unknown>;
  const rows: string[][] = [];
  for (const [k, v] of Object.entries(sum)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in (v as object)) {
      const sv = v as { value: number; unit: string; x?: number; node?: number; member?: number };
      const where = sv.x !== undefined ? `x = ${fmt(sv.x)}` : sv.member !== undefined ? `member ${sv.member}` : sv.node !== undefined ? `node ${sv.node}` : '';
      rows.push([k.replace(/_/g, ' '), `${fmt(sv.value, 5)} ${sv.unit}`, where]);
    } else if (typeof v === 'string' || typeof v === 'number') rows.push([k.replace(/_/g, ' '), String(v), '']);
  }
  table(['Quantity', 'Value', 'Where'], rows);
  table(['Node', 'Support', 'Reaction'], res.reactions.map((r) => [r.node, r.support, kind === 'truss' ? `Rx ${fmt(r.Rx)} , Ry ${fmt(r.Ry)} ${r.unit}` : `${r.component} ${fmt(r.value, 5)} ${r.unit}`]));
  para(`Equilibrium: ${res.checks.passed ? 'satisfied' : 'NOT satisfied'} (max relative residual ${res.checks.max_relative_residual.toExponential(2)})`);

  const fig = diagramFigure(kind, res, model);
  if (fig) {
    const pxH = diagramHeight(kind);
    const png = await figToPng({ data: fig.data, layout: { ...fig.layout, paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff', font: { color: '#222', family: 'Helvetica' } } }, 1000, pxH);
    const w = W - 2 * M, h = (w * pxH) / 1000;
    doc.addPage();
    y = M;
    heading('Diagrams');
    doc.addImage(png, 'PNG', M, y, w, Math.min(h, H - y - M));
    y += Math.min(h, H - y - M) + 4;
  } else {
    doc.addPage();
    y = M;
    heading('Member forces');
    table(['Member', 'Nodes', `Force (${res.units.force})`, `Stress (${res.units.stress})`, 'Strain', 'State'],
      res.elements.map((e) => [e.id, (e.nodes as number[]).join('-'), fmt(Number(e.force), 5), fmt(Number(e.stress), 5), fmt(Number(e.strain), 4), String(e.label)]));
  }

  doc.addPage();
  y = M;
  heading('Step-by-step solution', 15);
  for (const s of res.steps) {
    heading(`Step ${s.number}: ${s.title}`, 11.5);
    s.text.filter(Boolean).forEach((t) => para(t));
    s.equations.forEach((e) => para(e, 'courier', 8.5));
    for (const m of s.matrices) {
      if (m.shape[0] > 24) {
        para(`[${m.name}] is ${m.shape[0]} x ${m.shape[1]} (shown in the app).`);
        continue;
      }
      para(m.text, 'courier', m.shape[0] > 10 ? 6.5 : 8);
    }
    for (const t of s.tables) {
      para(t.title, 'helvetica', 9.5);
      table(t.columns, t.rows);
    }
    y += 2;
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`FEM Studio · ${def.title} · page ${i} of ${pages}`, W / 2, H - 6, { align: 'center' });
  }
  doc.save(`fem-studio-${kind}-report.pdf`);
}
