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

The first time you run `e2e`, install the browser with `npx playwright install chromium`. Start the backend and run `npm run build` first.

## Using it

1. Pick a module on the home screen.
2. Edit the tables or choose **Load Example**. The 3D model redraws as you type.
3. Press **Solve** (Ctrl + Enter). The solve animation plays: split, assemble [K], apply BCs, deform, contour sweep, diagrams. **Skip** jumps to the end and **Replay** plays it again.
4. Use the result selector, 9 bands or smooth, the deformation scale slider, the undeformed overlay and Play to explore the contour.
5. The bottom tabs hold Diagrams, the backend Contour, the exam-style Steps (Next step or Show all) and the result Tables.
6. **Export PDF** writes the inputs, a viewport snapshot, results, diagrams and all steps.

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
  components/   home cards, workspace, input tables, results panel, bottom tabs, Plotly wrapper, truss force diagram
e2e/run.mjs     browser test
```
