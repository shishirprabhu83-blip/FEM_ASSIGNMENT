// End-to-end check of FEM Studio in a real Chromium: every module from input to final contour.
//
//   1. start the backend:  cd fem_studio && .venv\Scripts\python -m uvicorn app.main:app --port 8000
//   2. build the frontend: npm run build
//   3. run:                npm run e2e          (screenshots go to e2e/shots/)
//
// The script starts `vite preview` itself (port 4173, /api proxied to :8000) and stops it at the end.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });
const BACKEND = process.env.FEM_API ?? 'http://127.0.0.1:8000';
const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/`;

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) failures++;
};

// same rule as src/lib/format.ts → fmt(v, 4)
function fmt(v, sig = 4) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e6) return String(Number(v.toPrecision(sig)));
  const [m, e] = v.toExponential(sig - 1).split('e');
  return `${String(Number(m))}e${Number(e)}`;
}

async function waitFor(url, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

if (!(await waitFor(`${BACKEND}/health`, 3000))) {
  console.error(`Backend not reachable at ${BACKEND}. Start it first (see the header of this file).`);
  process.exit(2);
}
const preview = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: root, stdio: 'ignore' });
const stop = () => { try { preview.kill(); } catch { /* already gone */ } };
process.on('exit', stop);
if (!(await waitFor(URL, 20000))) { console.error('vite preview did not start (run npm run build first)'); process.exit(2); }

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') { consoleErrors.push(m.text()); console.log('  [console.error]', m.text().slice(0, 300)); } });
page.on('pageerror', (e) => { consoleErrors.push(String(e)); console.log('  [pageerror]', (e.stack ?? String(e)).split('\n').slice(0, 6).join(' | ')); });

const legendValues = async () => (await page.getByTestId('legend-value').allInnerTexts()).map((s) => s.replace(/(Max|Min)$/, '').trim());
const tid = (id) => page.getByTestId(id);
// screenshots are for visual review; software WebGL can make one slow, which is not an app failure
async function shot(name) {
  try { await page.screenshot({ path: path.join(shots, name), timeout: 60000 }); }
  catch (e) { console.log(`  ! screenshot ${name} skipped: ${String(e).split('\n')[0]}`); }
}

async function solveAndSkip() {
  const respP = page.waitForResponse((r) => r.url().includes('/api/solve/'));
  await tid('solve').click();
  const resp = await respP;
  const body = await resp.json();
  await tid('skip').click({ timeout: 4000 }).catch(() => { /* reduced motion or already finished */ });
  await page.waitForTimeout(400);
  return { status: resp.status(), body };
}

async function section(name, fn) {
  console.log(name);
  try { await fn(); }
  catch (e) { ok(false, `${name} aborted: ${String(e).split('\n')[0]}`); }
}

async function openModule(kind) {
  await page.goto(URL);
  await tid('home').waitFor();
  await tid(`card-${kind}`).click();
  try { await tid('workspace').waitFor({ timeout: 15000 }); }
  catch (e) { await shot(`${kind}-open-failed.png`); throw e; }
  await page.waitForTimeout(900);
}

async function loadExample(i) {
  await tid('examples').click();
  await tid(`example-${i}`).click();
  await page.waitForTimeout(200);
}

async function checkTabs(kind) {
  await tid('tab-Diagrams').click();
  await page.waitForTimeout(1600);
  if (kind === 'truss') ok(await tid('truss-diagram').isVisible(), 'Diagrams: truss force diagram drawn');
  else ok((await page.locator('[data-testid="diagrams"] .main-svg').count()) > 0, 'Diagrams: Plotly figure drawn');
  await shot(`${kind}-3-diagrams.png`);

  await tid('tab-Contour').click();
  await page.waitForTimeout(800);
  ok((await page.locator('[data-testid="contour-tab"] .main-svg').count()) > 0, 'Contour tab: backend contour plotted');

  await tid('tab-Steps').click();
  await tid('show-all').click();
  await page.waitForTimeout(500);
  const n = await tid('step-card').count();
  ok(n === 10, `Steps tab: Show all reveals 10 steps (got ${n})`);
  ok((await page.locator('[data-testid="steps-tab"] .katex').count()) > 5, 'Steps tab: formulas rendered with KaTeX');
  await shot(`${kind}-4-steps.png`);

  await tid('tab-Tables').click();
  await page.waitForTimeout(300);
  ok((await page.locator('[data-testid="tables-tab"] table').count()) > 0, 'Tables tab: result tables present');
}

let r, lv;
// ---------------------------------------------------------------------------------------- home
console.log('Home');
await page.goto(URL);
await tid('home').waitFor();
await page.waitForTimeout(1500);
for (const k of ['axial', 'beam', 'truss']) ok(await tid(`card-${k}`).isVisible(), `card ${k} visible`);
await shot('0-home.png');

// ---------------------------------------------------------------------------------------- axial
await section('Axial bar', async () => {
await openModule('axial');
ok(await tid('results-empty').isVisible(), 'empty state before solving');
await shot('axial-0-input.png');
await loadExample(0);
r = await solveAndSkip();
ok(r.status === 200, 'solve returns 200');
await shot('axial-1-total.png');
await tid('field-select').selectOption('stress');
await page.waitForTimeout(300);
lv = await legendValues();
ok(lv[0] === fmt(r.body.contour.max) && lv.at(-1) === fmt(r.body.contour.min),
  `legend stress max/min ${lv[0]}/${lv.at(-1)} = backend ${fmt(r.body.contour.max)}/${fmt(r.body.contour.min)} MPa`);
ok((await tid('result-title').innerText()).includes('stress'), 'title block names the stress result');
await shot('axial-2-stress.png');
ok(await tid('checks').isVisible(), 'results panel shows checks');
await checkTabs('axial');

// input error beside the field
await tid('cell-segments.0.length').fill('-2');
await tid('solve').click();
await page.waitForTimeout(300);
const cellAlert = page.locator('td:has([data-testid="cell-segments.0.length"]) [role="alert"]');
ok(await cellAlert.isVisible(), `error shown beside the wrong cell: "${await cellAlert.innerText().catch(() => '')}"`);
await shot('axial-5-input-error.png');

// ---------------------------------------------------------------------------------------- beam
});
await section('Beam', async () => {
await openModule('beam');
await loadExample(2);
r = await solveAndSkip();
ok(r.status === 200 && r.body.checks.passed, 'solve returns 200, checks passed');
await shot('beam-1-total.png');
await tid('field-select').selectOption('dirY');
await page.waitForTimeout(300);
const vy = r.body.plots.deflection.y;
lv = await legendValues();
ok(lv[0] === fmt(Math.max(...vy)) && lv.at(-1) === fmt(Math.min(...vy)),
  `legend deflection max/min ${lv[0]}/${lv.at(-1)} = backend ${fmt(Math.max(...vy))}/${fmt(Math.min(...vy))}`);
await tid('field-select').selectOption('bstress');
await page.waitForTimeout(300);
const sAll = [...r.body.plots.bending_stress_top.y, ...r.body.plots.bending_stress_bottom.y];
lv = await legendValues();
ok(lv[0] === fmt(Math.max(...sAll)) && lv.at(-1) === fmt(Math.min(...sAll)),
  `legend bending stress max/min ${lv[0]}/${lv.at(-1)} = backend ${fmt(Math.max(...sAll))}/${fmt(Math.min(...sAll))}`);
await shot('beam-2-bstress.png');
await checkTabs('beam');
// propped cantilever with UVL (the case that exposed the compatibility-check bug)
await loadExample(4);
r = await solveAndSkip();
ok(r.status === 200 && r.body.checks.passed, 'propped cantilever UVL: checks passed');

// ---------------------------------------------------------------------------------------- truss
});
await section('Truss', async () => {
await openModule('truss');
await loadExample(0);
r = await solveAndSkip();
ok(r.status === 200, 'solve returns 200');
await tid('field-select').selectOption('stress');
await page.waitForTimeout(300);
lv = await legendValues();
ok(lv[0] === fmt(r.body.contour.max) && lv.at(-1) === fmt(r.body.contour.min),
  `legend stress max/min ${lv[0]}/${lv.at(-1)} = backend ${fmt(r.body.contour.max)}/${fmt(r.body.contour.min)} MPa`);
await shot('truss-2-stress.png');
await checkTabs('truss');

// solve animation mid-way (K assembly overlay)
await loadExample(1);
await tid('solve').click();
await page.waitForTimeout(1700);
await shot('truss-6-animation.png');
await tid('skip').click().catch(() => {});

// edit mode: click to add nodes, drag to connect
const rowsOf = (t) => page.locator(`[data-testid="table-${t}"] tbody tr:has(input)`).count();
const nodes0 = await rowsOf('nodes');
const members0 = await rowsOf('members');
await tid('edit-mode').click();
await page.waitForTimeout(600);
const box = await page.locator('canvas').boundingBox();
const p1 = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.18 };
const p2 = { x: box.x + box.width * 0.72, y: box.y + box.height * 0.18 };
await page.mouse.click(p1.x, p1.y);
await page.waitForTimeout(450);
await page.mouse.click(p2.x, p2.y);
await page.waitForTimeout(450);
const nodes1 = await rowsOf('nodes');
ok(nodes1 === nodes0 + 2, `edit mode: two clicks add two nodes (${nodes0} → ${nodes1})`);
await page.mouse.move(p1.x, p1.y);
await page.mouse.down();
await page.mouse.move((p1.x + p2.x) / 2, p1.y, { steps: 5 });
await page.mouse.move(p2.x, p2.y, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(450);
const members1 = await rowsOf('members');
ok(members1 === members0 + 1, `edit mode: dragging node to node adds a member (${members0} → ${members1})`);
await shot('truss-7-edit.png');
await tid('edit-mode').click();

});

// ---------------------------------------------------------------------------------------- offline
console.log('Backend offline');
await page.route('**/api/**', (route) => route.abort('connectionrefused'));
await loadExample(0);
await tid('solve').click();
await page.waitForTimeout(800);
const banner = tid('api-error');
ok(await banner.isVisible(), `offline message: "${(await banner.innerText().catch(() => '')).split('\n')[0]}"`);
await page.waitForTimeout(5500); // health ping interval
ok(/offline/i.test(await tid('status').innerText()), 'status pill shows offline');
await shot('offline.png');
await page.unroute('**/api/**');

const relevant = consoleErrors.filter((e) => !/ERR_CONNECTION_REFUSED|Failed to load resource|net::/.test(e));
ok(relevant.length === 0, `no console errors${relevant.length ? ': ' + relevant.slice(0, 3).join(' | ') : ''}`);

await browser.close();
stop();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll e2e checks passed');
console.log(`Screenshots: ${shots}`);
process.exit(failures ? 1 : 0);
