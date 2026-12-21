# FEM Studio backend

A FastAPI backend that solves axial bars, Euler–Bernoulli beams and 2D trusses
by the finite element method. The FEM code is written from scratch with NumPy.
Every response includes the full worked solution in ten steps.

## Folder structure

```
fem_studio/
├── app/
│   ├── main.py            FastAPI app, routes, error handlers
│   ├── schemas.py         Pydantic request/response models and input validation
│   ├── units.py           unit conversion (input units -> SI -> output units)
│   ├── errors.py          FEMError (message + fix)
│   ├── core/
│   │   ├── fem.py         assembly, BCs (elimination/penalty), stability check, solve
│   │   └── report.py      step builder, matrix formatting
│   └── solvers/
│       ├── axial.py       axial bar
│       ├── beam.py        beam
│       └── truss.py       2D truss
├── tests/                 pytest suite (cases A–D and closed-form checks)
├── examples/              sample requests
├── requirements.txt
└── pytest.ini
```

## Run

Windows (PowerShell):

```powershell
cd fem_studio
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m pytest -v
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

macOS / Linux:

```bash
cd fem_studio
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pytest -v
.venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

Interactive API docs: http://127.0.0.1:8000/docs

### Optional: AI interpreter for the AI simulation workspace

`POST /interpret {"text": "..."}` reads a plain-English problem into the structured problem JSON used by the frontend. It calls the Claude model `claude-opus-5-5` with a fixed JSON schema (structured outputs). It only reads the problem: it never computes results, and the frontend validates its answer again. It is off unless the server has a credential:

```powershell
.venv\Scripts\python -m pip install -r requirements-ai.txt
ant auth login   # or set ANTHROPIC_API_KEY
$env:FEM_STUDIO_AI = "1"   # needed only when using `ant auth login` instead of ANTHROPIC_API_KEY
.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

`GET /interpret/status` reports whether it is configured. The key stays on the server and is never sent to the browser. Server-side refusal fallbacks are enabled (`fallbacks="default"`). Without a credential the workspace uses its local rule-based parser, and the published GitHub Pages site always does.

```bash
curl -X POST http://127.0.0.1:8000/solve/truss -H "Content-Type: application/json" --data @examples/truss_D.json
```

## Units

Internally everything is SI (N, m, Pa, rad). Each request may give
`units` (input) and `output_units`. The defaults are SI for input, and
m, mm, kN and MPa for output.

| `units` field  | choices           | used for |
|----------------|-------------------|----------|
| `length`       | m, cm, mm         | lengths, positions, coordinates |
| `force`        | N, kN, MN         | forces; moment = force·length; distributed load = force/length; EI = force·length² |
| `modulus`      | Pa, kPa, MPa, GPa | E |
| `area`         | m2, cm2, mm2      | A |
| `inertia`      | m4, cm4, mm4      | I |
| `displacement` | m, cm, mm         | prescribed displacements, settlements, gaps (defaults to `length`) |
| `section`      | m, cm, mm         | fibre distances y_top / y_bottom (defaults to `length`) |

`output_units`: `length`, `displacement`, `force`, `stress`.
α is in 1/°C, ΔT in °C, density in kg/m³, and rotations in rad.

`options`: `bc_method` (`elimination` by default, or `penalty`),
`penalty_factor` (default 1e6, so C = factor × max|Kij|), and
`points_per_element` (default 51, minimum 50).

## Sign conventions

- **Bar**: x runs along the bar from the left end. Loads and displacements are positive in +x. Tension is positive.
- **Beam**: upward forces, distributed loads and deflections are positive. Applied moments and rotations are positive counter-clockwise. The internal bending moment is positive when sagging, and shear follows dM/dx = V. Bending stress is σ = −M·y/I, with y positive upward.
- **Truss**: x points right and y points up. Tension is positive. `roller_x` rolls along x (uy restrained). `roller_y` rolls along y (ux restrained). `inclined_roller` rolls on a surface at `angle_deg` from +x.

## Requests

**Axial** `/solve/axial`
```json
{"units": {"length": "mm", "force": "kN", "modulus": "GPa", "area": "mm2"},
 "segments": [{"length": 500, "E": 200, "A": 400, "n_elements": 1, "alpha": 0, "delta_T": 0, "density": 7850}],
 "point_loads": [{"x": 500, "P": 20}],
 "distributed_loads": [{"x_start": 0, "x_end": 500, "q_start": 1, "q_end": 1}],
 "self_weight": {"direction": "+x", "g": 9.81},
 "supports": [{"x": 0, "type": "fixed"},
              {"x": 500, "type": "gap", "gap": 1.2, "direction": "+x"}]}
```
A tapered segment takes `A_start` and `A_end` instead of `A`. Support types are
`fixed`, `displacement` (with `value`) and `gap`. A gap is first ignored. If the
node moves past it, the gap closes and the problem is solved again with the node
held at the wall. Contact is released if the wall would have to pull.

**Beam** `/solve/beam`
```json
{"units": {"force": "kN", "modulus": "GPa", "inertia": "mm4", "section": "mm"},
 "length": 6,
 "sections": [{"x_start": 0, "x_end": 6, "E": 200, "I": 8e7, "y_top": 150, "y_bottom": 150}],
 "point_loads": [{"x": 2, "P": -10}], "point_moments": [{"x": 3, "M": 5}],
 "udls": [{"x_start": 0, "x_end": 4, "w": -12}],
 "uvls": [{"x_start": 4, "x_end": 6, "w_start": -12, "w_end": 0}],
 "supports": [{"x": 0, "type": "fixed"}, {"x": 4, "type": "roller"},
              {"x": 6, "type": "spring", "k_v": 5000}]}
```
A section takes either `E` and `I`, or `EI`. Bending stress needs `I` and `y_top`.
Support types are `fixed`, `pinned`, `roller`, `settlement` (each with an optional
`settlement`; `fixed` also takes `rotation`) and `spring` (`k_v` and/or `k_theta`).

**Truss** `/solve/truss`: see `examples/truss_D.json`. Members may also take
`alpha` and `delta_T`. Support types are `pin`, `roller_x`, `roller_y`,
`inclined_roller` (with `angle_deg`) and `displacement` (`ux` and/or `uy`).
A pin or roller may also be given a non-zero `ux`/`uy` as a support movement.

## Response

Every endpoint returns:
`problem`, `units`, `summary` (maximum values and where they occur), `nodes`, `elements`,
`reactions`, `steps[10]`, `plots`, `contour`, `checks` and `warnings`.

Each step has `number`, `title`, `text[]`, `equations[]` (with the numbers
substituted), `matrices[]` and `tables[]`. Each matrix has its raw SI `values`,
the common factor `scale`, `scaled` values, row/column DOF labels, and a
plain-text rendering in `text`.

## Method notes

- **Beam**: element end forces are {f} = [k]{q} − {f_eq}. Inside each element,
  V, M, θ and v are built as exact polynomials from these end forces and the
  element's distributed load. The SFD, BMD and deflection curve are therefore
  exact between nodes, and maximum values are found at the stationary points
  (for example where V = 0), not only at sample points. A node is created at
  every support, point load, point moment, section change and load start/end.
- **Bar**: inside each element, N(s) = N_start − ∫q ds. Tapered segments are
  modelled as stepped elements that use the mean area. Use `n_elements` to refine.
- **Truss**: an inclined roller rotates the node's DOFs, [K'] = [T][K][T]ᵀ, and
  restrains the DOF normal to the rolling surface.
- **Errors**: the API returns HTTP 422 with `{"error", "fix", "code"}`. This covers
  mechanisms and singular matrices (the free DOFs involved are named),
  zero-length members, coincident or unconnected nodes, missing or
  non-positive properties, positions outside the structure, and misspelt fields.
  The response is checked so that it never contains NaN or infinity.
- **Checks**: global equilibrium (ΣF and ΣM, using the real loads, not their
  equivalents), joint equilibrium for trusses, the residual at the free DOFs,
  and beam element end compatibility.
