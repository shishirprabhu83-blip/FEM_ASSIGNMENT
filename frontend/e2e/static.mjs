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

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-domain-blocking-for-3d-apis', '--disable-gpu-process-crash-limit'] });
// the intro is checked separately below; the solver checks start past it
const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
await ctx.addInitScript(() => { try { localStorage.setItem('fem.introSeen', '1'); } catch { /* */ } });
const page = await ctx.newPage();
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
await page.waitForFunction(() => /ready|offline/i.test(document.querySelector('[data-testid="status"]')?.textContent ?? ''), null, { timeout: 300000 });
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

console.log('Redesign');
try {
  // intro on a first visit, skippable, remembered
  const fresh = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  fresh.on('pageerror', (e) => { errors.push(String(e)); console.log('  [pageerror]', String(e).slice(0, 300)); });
  await fresh.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await fresh.getByTestId('intro').waitFor({ timeout: 60000 });
  ok(true, 'intro shown on first visit');
  await fresh.waitForTimeout(6500);
  await fresh.screenshot({ path: path.join(root, 'e2e', 'shots', 'intro.png') }).catch(() => {});
  await fresh.getByTestId('skip-intro').click();
  await fresh.getByTestId('intro').waitFor({ state: 'detached', timeout: 5000 });
  ok(await fresh.evaluate(() => localStorage.getItem('fem.introSeen')) === '1', 'intro skipped and remembered');
  await fresh.goto('about:blank');
  await fresh.goto(URL, { waitUntil: 'commit', timeout: 90000 });
  await fresh.getByTestId('home').waitFor({ timeout: 60000 });
  await fresh.waitForTimeout(800);
  ok((await fresh.getByTestId('intro').count()) === 0, 'intro not shown again');
  await fresh.close();

  // landing + theme
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await tid('home').waitFor();
  await page.waitForTimeout(5500);
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'landing-dark.png') }).catch(() => {});
  for (const id of ['simulation', 'structures', 'methodology', 'about']) {
    await tid(`nav-${id}`).click();
    await page.waitForTimeout(900);
    const [top, atEnd] = await page.evaluate((i) => [document.getElementById(i)?.getBoundingClientRect().top ?? 9999,
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2], id);
    ok(Math.abs(top) < 120 || (atEnd && top < 950), `nav "${id}" scrolls to its section (top ${Math.round(top)} px${atEnd ? ', page end' : ''})`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await tid('theme-toggle').click();
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'theme toggles to light');
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'landing-light.png') }).catch(() => {});
  await page.goto('about:blank');
  await page.goto(URL, { waitUntil: 'commit', timeout: 90000 });
  await tid('home').waitFor({ timeout: 60000 });
  ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'theme persists after reload');

  // team page: names come from config/projectInfo
  await tid('nav-team').click();
  await tid('team-page').waitFor({ timeout: 5000 });
  await page.waitForTimeout(5500);
  const team = await tid('team-credits').innerText();
  ok(await tid('team-credits').locator('img[alt="KLE Technological University"]').evaluate((i) => i.complete && i.naturalWidth > 0), 'university logo loads on the team page');
  ok(['Shishir Prabhu', 'Pavankumar Pauskar', 'Bhimaji Kulkarni', 'Krishnaraja', '139', '161', '134'].every((n) => team.toUpperCase().includes(n.toUpperCase())), 'team page lists members, roll numbers and guide');
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'team-light.png'), fullPage: true }).catch(() => {});
  await tid('theme-toggle').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'team-dark.png'), fullPage: true }).catch(() => {});

  // workspace: footer credits + presentation mode on the real solver
  await page.goto(`${URL}#/truss`, { waitUntil: 'domcontentloaded' });
  await tid('workspace').waitFor({ timeout: 15000 });
  ok(await tid('credits-footer').isVisible(), 'workspace footer shows credits');
  await page.waitForFunction(() => /ready/i.test(document.querySelector('[data-testid="status"]')?.textContent ?? ''), null, { timeout: 300000 });
  await tid('examples').click();
  await tid('example-0').click();
  await tid('present').click();
  await tid('presentation').waitFor();
  const seen = [];
  for (let i = 0; i < 9; i++) {
    seen.push((await tid('presentation').locator('h3').innerText()).trim());
    if (i === 4) {
      await tid('field-select').waitFor({ state: 'attached', timeout: 120000 });
      await page.waitForTimeout(6500);
      await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'present-solved.png') }).catch(() => {});
    }
    if (i === 7) { ok((await tid('present-panel').locator('[data-testid="step-card"]').count()) === 10, 'presentation shows all 10 calculation steps'); }
    if (i === 8) {
      ok((await tid('present-panel').locator('.eq-row').count()) > 0, 'presentation shows the equilibrium check');
      await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'present-equilibrium.png') }).catch(() => {});
      break;
    }
    await tid('present-next').click();
    await page.waitForTimeout(700);
  }
  ok(seen.length === 9, `presentation walks ${seen.length} slides`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  ok((await tid('presentation').count()) === 0, 'Esc leaves presentation mode');
  await tid('tab-Steps').click();
  ok(await tid('copy-steps').isVisible() && await tid('export-steps').isVisible(), 'steps have copy and export');
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'workspace-dark.png') }).catch(() => {});

  // tablet layout: drawers instead of squeezed panels
  await page.setViewportSize({ width: 900, height: 1100 });
  await page.waitForTimeout(400);
  ok(await tid('toggle-inputs').isVisible(), 'tablet: inputs drawer button');
  await tid('toggle-inputs').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'tablet-inputs.png') }).catch(() => {});
  await page.setViewportSize({ width: 1600, height: 950 });
} catch (e) {
  ok(false, `redesign checks aborted: ${String(e).split('\n')[0]}`);
}

console.log('AI simulation');
{
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      ok(false, `${name} aborted: ${String(e).split('\n')[0]}`);
    }
  };
  const interpret = async (text) => {
    await tid('problem-input').fill(text);
    await tid('solve-problem').click();
    await tid('detection').waitFor({ timeout: 10000 });
  };
  // the solver runs by itself once nothing is missing; this waits for the worked answer
  const runSolver = async () => {
    await tid('final-answers').waitFor({ timeout: 180000 });
    await page.waitForTimeout(300);
  };
  const answers = async () => tid('final-answers').innerText();

  await step('start button', async () => {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await tid('home').waitFor();
    const [pop] = await Promise.all([ctx.waitForEvent('page', { timeout: 60000 }), tid('start-simulation').click()]);
    await pop.getByTestId('sim-workspace').waitFor({ timeout: 30000 });
    ok(pop.url().includes('#/sim'), 'START SIMULATION opens the AI workspace in a new tab');
    ok(/no AI model connected/i.test(await pop.getByTestId('engine-badge').innerText()), 'local parser clearly labelled (no AI model claimed)');
    await pop.close();
  });

  await page.goto(`${URL}#/sim`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await tid('sim-workspace').waitFor({ timeout: 30000 });
  // the in-browser solver loads with the page and blocks it for a while
  await step('solver ready', async () => {
    await page.waitForFunction(() => /ready/i.test(document.querySelector('[data-testid="status"]')?.textContent ?? ''), null, { timeout: 300000 });
    ok(true, 'AI workspace shows the solver status (ready)');
  });

  await step('TEST 1', async () => {
    await interpret('A steel simply supported beam with a span of 5 metres carries a uniformly distributed load of 12 kN/m. Calculate the reactions, maximum bending moment and maximum deflection. E = 200 GPa and I = 8 × 10^6 mm4.');
    ok((await tid('detected-kind').innerText()) === 'BEAM', 'TEST 1: detected BEAM');
    ok((await tid('missing-info').count()) === 0, 'TEST 1: all parameters extracted');
    ok((await tid('input-I').inputValue()).includes('8 × 10^6 mm4'), 'TEST 1: original units kept for display');
    await runSolver();
    const a = await answers();
    ok(/37\.5\s*kN/.test(a) && /61\.0[34]\d*\s*mm/.test(a) && /30\s*kN/.test(a), 'TEST 1: solver answers M = 37.5 kN·m, δ = 61.04 mm, R = 30 kN');
    ok(/satisfied/.test(await tid('equilibrium-verdict').innerText()), 'equilibrium verified');
    ok((await page.locator('[data-testid="stages"] [data-state="done"]').count()) >= 24, '12 workflow stages completed (both lists)');
    for (const L of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M']) if (!(await tid(`sol-${L}`).count())) ok(false, `solution section ${L} missing`);
    ok(true, 'solution sections A–M present');
    await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'sim-beam.png') }).catch(() => {});
  });

  await step('TEST 8', async () => {
    await tid('ask-input').fill('What happens if the load increases by 20%?');
    await tid('ask-send').click();
    await page.waitForFunction(() => /× 1\.2/.test(document.querySelector('[data-testid="scenario-result"]')?.textContent ?? ''), null, { timeout: 120000 });
    ok(true, 'TEST 8: what-if reran the solver (results × 1.2)');
    await tid('ask-input').fill('Verify the equilibrium equations.');
    await tid('ask-send').click();
    await page.waitForTimeout(300);
    ok(/satisfied/.test(await tid('assistant-answer').last().innerText()), 'TEST 8: equilibrium answered from the solver checks');
    await tid('tab-compare').click();
    ok(/Loads × 1\.2/.test(await tid('compare').innerText()), 'scenarios compared side by side');
    await tid('tab-solution').click();
  });

  await step('SIMULATE', async () => {
    await tid('simulate').click();
    await tid('simulate-bar').waitFor({ timeout: 30000 });
    ok(page.url().includes('#/beam'), 'Simulate opens the full beam workspace');
    ok(/solved/.test(await tid('simulate-state').innerText()), 'Simulate keeps the solved model');
    await tid('back-to-solution').click();
    await tid('final-answers').waitFor({ timeout: 180000 });
    ok(/37\.5\s*kN/.test(await answers()), 'back from Simulate the worked solution is restored');
  });

  await step('TEST 9', async () => {
    await tid('export-btn').click();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), tid('export-pdf').click()]);
    ok(/\.pdf$/.test(dl.suggestedFilename()), `TEST 9: PDF report downloaded (${dl.suggestedFilename()})`);
    await tid('export-btn').click();
    const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), tid('export-csv').click()]);
    ok(/\.csv$/.test(csv.suggestedFilename()), 'result tables exported as CSV');
    await tid('save-project').click();
    await tid('projects-btn').click();
    ok((await tid('project-item').count()) >= 1, 'project saved and listed');
    await page.keyboard.press('Escape');
  });

  await step('TEST 4', async () => {
    await interpret('Calculate the deflection of a steel simply supported beam with a 5 m span and a UDL of 10 kN/m.');
    ok(/second moment of area \(I\) is required/.test(await tid('missing-info').innerText()), 'TEST 4: asks for I (not invented)');
    ok(await tid('model-waiting').isVisible(), 'TEST 4: no model until the values are given');
    await tid('input-I').fill('8e6 mm4');
    await tid('input-I').press('Enter');
    await tid('approve-E').click();
    await runSolver();
    ok(/50\.86\d*\s*mm/.test(await answers()), 'TEST 4: solved after I given and E approved (δ = 50.86 mm)');
  });

  await step('TEST 5/7', async () => {
    await interpret('A simply supported beam of span 6000 mm carries a point load of 30000 N at midspan. E = 200000 MPa and I = 4000 cm⁴. Find the reactions, the maximum bending moment and the maximum deflection.');
    await runSolver();
    ok(/45\s*kN/.test(await answers()), 'TEST 5: mixed units converted (M = 45 kN·m)');
    await tid('input-pl.0.P').fill('45 kN');
    await tid('input-pl.0.P').press('Enter');
    await page.waitForTimeout(300);
    await runSolver();
    ok(/67\.5\s*kN/.test(await answers()), 'TEST 7: edited load re-solved (M = 67.5 kN·m)');
  });

  await step('TEST 2', async () => {
    await interpret('A stepped steel bar fixed at the left end A has three segments: AB 0.5 m long with area 800 mm², BC 0.5 m long with area 600 mm² and CD 0.4 m long with area 400 mm². A load of 60 kN acts to the right at B, 20 kN acts to the left at C and 30 kN acts to the right at D. E = 200 GPa. Find the displacements, stresses and reactions.');
    ok((await tid('detected-kind').innerText()) === 'AXIAL BAR', 'TEST 2: detected AXIAL BAR');
    await runSolver();
    ok(/87\.5\s*MPa/.test(await answers()) && /-70\s*kN/.test(await answers()), 'TEST 2: σ_AB = 87.5 MPa, R = −70 kN');
  });

  await step('TEST 3', async () => {
    await interpret('A triangular pin-jointed truss has a base of 4 m and a height of 3 m. It is pinned at the left support and has a roller at the right support. A vertical load of 20 kN acts downward at the apex. All members have A = 500 mm² and E = 200 GPa. Find the member forces and the reactions.');
    ok((await tid('detected-kind').innerText()) === 'TRUSS', 'TEST 3: detected TRUSS');
    ok(/1 \(0, 0\); 2 \(4, 0\); 3 \(2, 3\)/.test(await tid('input-nodes').inputValue()), 'TEST 3: nodes generated');
    await runSolver();
    const a = await answers();
    ok(/6\.66[67]\d*\s*kN/.test(a) && /-12\.0[12]\d*\s*kN/.test(a), 'TEST 3: chord 6.667 kN tension, rafters 12.02 kN compression');
    await page.screenshot({ path: path.join(root, 'e2e', 'shots', 'sim-truss.png') }).catch(() => {});
  });

  await step('TEST 6', async () => {
    await tid('problem-input').fill('Find the first natural frequency of a portal frame with columns 4 m high.');
    await tid('solve-problem').click();
    await tid('unsupported').waitFor({ timeout: 5000 });
    ok(/not supported/i.test(await tid('unsupported').innerText()), 'TEST 6: unsupported problem explained');
  });
}

console.log('Errors');
await page.goto(`${URL}#/axial`, { waitUntil: 'domcontentloaded', timeout: 90000 });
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
