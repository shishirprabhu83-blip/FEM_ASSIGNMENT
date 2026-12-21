# FEM Studio frontend

React + TypeScript + Vite interface for the FEM Studio solver in `../fem_studio`.
Every number and every contour colour comes from the backend response; the frontend only converts units for display.

## Run

Two terminals, from the `FEM ASSIGNMENT` folder:

```bash
# 1. backend (port 8000)
cd fem_studio
.venv\Scripts\python -m uvicorn app.main:app --port 8000

# 2. frontend (http://localhost:5173)
cd frontend
npm install
npm run dev
```

The dev server proxies `/api/*` to `http://127.0.0.1:8000`. To use another backend, set `FEM_BACKEND`
for the proxy, or `VITE_API_URL` to call it directly (that backend must then allow CORS).

| Command | What it does |
| --- | --- |
| `npm run dev` | dev server with hot reload |
| `npm run build` | type check (`tsc --noEmit`) and production build into `dist/` |
| `npm run preview` | serve `dist/` on port 4173 (also proxies `/api`) |
| `npm test` | unit tests, plus integration tests that solve every example on the backend (skipped if it is down) |
| `npm run e2e` | Playwright run in Chromium: all three modules from input to final contour, screenshots in `e2e/shots/` |
| `npm run e2e:static` | the same idea for the GitHub Pages build: solves every module in the page with no backend |

The first time you run `e2e`, install the browser with `npx playwright install chromium`. Start the backend and run `npm run build` first.

## Hosting on GitHub Pages

GitHub Pages only serves static files, so it cannot run FastAPI. The Pages build
(`VITE_SOLVER=browser`) instead runs the same Python package, `fem_studio/app`, inside the
browser with [Pyodide](https://pyodide.org) (CPython with NumPy and Pydantic compiled to
WebAssembly). The results and error messages are identical to the API; `fem_studio/tests/test_service.py`
checks this. On the first visit the browser downloads Python (about 15 MB, from cdn.jsdelivr.net) and
then caches it. The status pill reads "Solver ready (in browser)" once it has loaded.

`.github/workflows/pages.yml` runs the backend tests, builds the site and publishes it on every
push to `main`. One-time setup: on GitHub, go to **Settings → Pages → Build and deployment → Source**
and choose **GitHub Actions**.

To try the static build locally (PowerShell):

```powershell
$env:BASE_PATH='/FEM_ASSIGNMENT/'; $env:VITE_SOLVER='browser'; npm run build
npm run e2e:static     # solves all three modules in the page with no backend running
```

## Using it

1. On a first visit an intro plays (skip with Esc or the button; it is remembered, and **↺ Intro** replays it). Pick a module in the **Structures** section of the landing page.
2. Edit the tables or choose **Load Example**. The 3D model redraws as you type.
3. Press **Solve** (Ctrl + Enter). The solve animation plays: split, assemble [K], apply BCs, deform, contour sweep, diagrams. **Skip** jumps to the end and **Replay** plays it again.
4. Use the result selector, 9 bands or smooth, the deformation scale slider, the undeformed overlay and Play to explore the contour.
5. The bottom tabs hold Diagrams, the backend Contour, the exam-style Steps (Next step or Show all) and the result Tables.
6. **Export PDF** writes a cover page with the project credits, the inputs, a viewport snapshot, results, diagrams and all steps. The Steps tab can also **Copy** or **Export .md** the full solution.
7. **▣ Present** (P) starts presentation mode: a guided sequence (structure, supports, mesh, loads, run, deformed shape, stress, calculation steps, equilibrium) with Previous, Next and Play/Pause (←, →, Space; Esc exits).
8. Dark and light themes: the toggle in the header or Shift + T. The choice is remembered. Press ? in the workspace for all shortcuts.

Routes: `#/` landing, `#/team` team page, `#/sim` AI simulation, `#/axial`, `#/beam`, `#/truss` workspaces.

## AI simulation (`#/sim`)

**START SIMULATION** on the landing page opens it in a new tab (in the same tab if pop-ups are blocked).

1. Type the problem in plain English, or pick one of the 13 **Example Problems**, and press **Solve Problem** (Ctrl + Enter).
2. The structure is classified (axial bar, beam or truss) and every value is extracted with its unit, then converted to SI. The original text of each value is kept for display. The words that decided the classification are shown. No confidence percentage is shown, because a rule-based parser has no calibrated probability.
3. The right-hand panel lists every parameter, and you can edit any of them. Missing values appear under **ADDITIONAL INFORMATION REQUIRED** and are marked as one of:
   - required;
   - optional;
   - calculated from the stated geometry (for example I = bh³/12);
   - needs approval: a typical value is offered, such as E for a named material, and is used only after you press **Approve**.

   Nothing else is assumed.
4. Once the required values are in, the model is generated and drawn. **EDIT MODEL** opens the full table editor. **Confirm & run FEM solver** runs the existing solver. The 12 workflow stages are marked from what really happened:
   - stages 1–6 come from the interpreter and the model generator;
   - stages 7–12 come from the solver's own output (its steps, reactions and equilibrium check).
5. The results show the 3D view (deformed or undeformed, animation, contour, scale), diagrams, tables, and the solution in sections A–M, from Given data to Final answers.
6. The assistant answers follow-up questions from the solver output. What-if questions (load +20 %, a different material, a new span) are solved as separate scenarios and can be compared side by side.
7. Save, rename and reopen projects (kept in this browser). The calculation history is at the bottom. Export a PDF report (problem, interpretation, inputs, steps, results, credits), the result tables as CSV, or a Markdown summary.

The interpreter is a **local rule-based parser** in `src/ai/parser.ts` and is labelled as such. The published GitHub Pages site always uses it, because a static site cannot keep an API key secret. If the FastAPI backend runs with an Anthropic credential, the workspace uses the AI model through `POST /interpret` instead (see `fem_studio/README.md`). Either way, the reply must pass the same schema validator (`src/ai/problem.ts`) before it is used. It is data only: nothing it returns is executed, and the FEM solver produces every number.

Project credits (title, university, department, team, roll numbers, guide) live in one file, `src/config/projectInfo.ts`. The intro, landing page, Team page, About section, footers and PDF cover all read it.

Truss edit mode (✎ Edit): click empty space to add a node (snapped to the grid), and drag from one node to another to add a member.

Input errors appear under the cell that caused them. Backend validation errors are mapped back to the same cells. If the backend is not running, the status pill says so, and Solve shows the command that starts it.
Animations are skipped when the operating system asks for reduced motion.

## Folder structure

```
src/
  api/          types + fetch client (solve, health)
  modules/      axial.ts, beam.ts, truss.ts: tables, validation, request builder, scene, examples, formulas
  store/        zustand store: models, results, view options, solve()
  lib/          units, colour map (shared with the shader), contour fields, diagrams, PDF, animation state
  viewport/     R3F scene, contour shader, symbols, screen labels, [K] assembly overlay, legend, solve timeline
  config/       projectInfo.ts: project identity and credits
  ai/           AI simulation engine: quantity (units → SI), problem (schema + validator), parser (local interpreter),
                missing (review, missing values, approvals), generate (problem → solver model), assistant, examples,
                projects (localStorage), remote (optional backend interpreter); ai.test.ts covers the acceptance tests
  sim/          AI simulation workspace: SimWorkspace, Review, Solution (A–M), Stages, Assistant, exporters
  landing/      intro sequence, landing page, 3D hero, module previews, team credits
  components/   workspace, presentation mode, brand/theme/footer, input tables, results panel, bottom tabs, Plotly wrapper, truss force diagram
e2e/run.mjs     browser test
e2e/static.mjs  browser test of the GitHub Pages build (no backend)
```
