// End-to-end check of the static (GitHub Pages) build, with NO backend running:
// the Python solver runs inside the page through Pyodide.
//
//   BASE_PATH=/FEM_ASSIGNMENT/ VITE_SOLVER=browser npm run build
//   BASE_PATH=/FEM_ASSIGNMENT/ npm run e2e:static
//
// Or test the published site:  SITE_URL=https://<user>.github.io/<repo>/ npm run e2e:static
//
// Needs internet access (Pyodide is downloaded from cdn.jsdelivr.net on first use).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'e2e', 'shots'), { recursive: true });
const BASE = process.env.BASE_PATH ?? '/';
const PORT = 4174;
const URL = process.env.SITE_URL ?? `http://127.0.0.1:${PORT}${BASE}`;

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) failures++;
};

if (!process.env.SITE_URL) {
  const preview = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, BASE_PATH: BASE } });
  process.on('exit', () => { try { preview.kill(); } catch { /* gone */ } });
}
for (let t0 = Date.now(); ; ) {
  try { if ((await fetch(URL)).ok) break; } catch { /* not yet */ }
  if (Date.now() - t0 > 20000) { console.error('vite preview did not start (build first)'); process.exit(2); }
  await new Promise((r) => setTimeout(r, 300));
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.log('  [pageerror]', String(e).slice(0, 300)); });
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('  [console.error]', m.text().slice(0, 300)); } });
const apiCalls = [];
page.on('request', (r) => { if (r.url().includes('/api/')) apiCalls.push(r.url()); });
const tid = (id) => page.getByTestId(id);
const legend = async () => (await tid('legend-value').allInnerTexts()).map((s) => s.replace(/(Max|Min)$/, '').trim());

console.log('Home');
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
await tid('home').waitFor();
const t0 = Date.now();
await page.waitForFunction(() => /ready|offline/i.test(document.querySelector('[data-testid="status"]')?.textContent ?? ''), null, { timeout: 180000 });
const status = await tid('status').innerText();
ok(/ready/i.test(status), `status pill: "${status}" after ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// expected values are the ones the FastAPI backend returns for the same examples
const cases = [
  { kind: 'axial', ex: 0, field: 'stress', max: '100', min: '50' },
  { kind: 'beam', ex: 2, field: 'bstress', max: '75', min: '-75' },
  { kind: 'truss', ex: 0, field: 'stress', max: '100', min: '-80' },
];
for (const c of cases) {
  console.log(c.kind);
  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await tid(`card-${c.kind}`).click();
    await tid('workspace').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await tid('examples').click();
    await tid(`example-${c.ex}`).click();
    await tid('solve').click();
    await tid('field-select').waitFor({ timeout: 120000 });
    await tid('skip').click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
    await tid('field-select').selectOption(c.field);
    await page.waitForTimeout(300);
    const lv = await legend();
    ok(lv[0] === c.max && lv.at(-1) === c.min, `contour legend max/min ${lv[0]}/${lv.at(-1)} (expected ${c.max}/${c.min})`);
    ok(await tid('checks').isVisible(), 'checks shown');
    await tid('tab-Steps').click();
    await tid('show-all').click();
    await page.waitForTimeout(400);
    ok((await tid('step-card').count()) === 10, '10 solution steps');
    await page.screenshot({ path: path.join(root, 'e2e', 'shots', `static-${c.kind}.png`), timeout: 60000 }).catch(() => {});
  } catch (e) {
    ok(false, `${c.kind} aborted: ${String(e).split('\n')[0]}`);
  }
}

console.log('Errors');
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
await tid('card-axial').click();
await tid('workspace').waitFor({ timeout: 15000 });
await tid('examples').click();
await tid('example-0').click();
await tid('cell-segments.0.length').fill('-2');
await tid('solve').click();
await page.waitForTimeout(500);
ok(await page.locator('td:has([data-testid="cell-segments.0.length"]) [role="alert"]').isVisible(), 'input error shown beside the wrong cell');

ok(apiCalls.length === 0, `no calls to a backend (${apiCalls.length})`);
ok(errors.length === 0, `no console errors (${errors.length})`);
await browser.close();
console.log(failures ? `${failures} check(s) FAILED` : 'All static-site checks passed');
process.exit(failures ? 1 : 0);
