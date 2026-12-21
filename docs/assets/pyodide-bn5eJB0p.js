import{r as e}from"./pdf-BZFJtvyz.js";var t=`https://cdn.jsdelivr.net/pyodide/v0.28.3/full/`,n=Object.assign({"../../../fem_studio/app/__init__.py":`"""FEM Studio backend: axial bar, beam and 2D truss finite element solvers."""

__version__ = "1.0.0"
`,"../../../fem_studio/app/core/__init__.py":``,"../../../fem_studio/app/core/fem.py":`"""Problem-independent finite element machinery.\r
\r
Assembly, boundary conditions (elimination or penalty), stability checks,\r
the linear solve, and the conversion of results to plain JSON values.\r
"""\r
\r
from __future__ import annotations\r
\r
from dataclasses import dataclass, field\r
from typing import Dict, List, Optional, Sequence\r
\r
import numpy as np\r
\r
from ..errors import FEMError\r
\r
# Smallest eigenvalue of the diagonally scaled reduced stiffness matrix\r
# below which the structure is treated as a mechanism. A genuine mechanism\r
# gives values of order 1e-16; stable models in this app stay far above.\r
SINGULAR_TOL = 1e-12\r
ILL_CONDITIONED = 1e10\r
\r
\r
def assemble(K: np.ndarray, ke: np.ndarray, dofs: Sequence[int]) -> None:\r
    """Add an element matrix into the global matrix in place."""\r
    idx = np.asarray(dofs)\r
    K[np.ix_(idx, idx)] += ke\r
\r
\r
def assemble_vector(F: np.ndarray, fe: np.ndarray, dofs: Sequence[int]) -> None:\r
    F[np.asarray(dofs)] += fe\r
\r
\r
def check_stability(Kff: np.ndarray, labels: List[str], warnings: List[str]) -> None:\r
    """Raise FEMError if the reduced stiffness matrix is singular."""\r
    if Kff.size == 0:\r
        return\r
    if not np.all(np.isfinite(Kff)):\r
        raise FEMError(\r
            "The stiffness matrix contains non-finite numbers.",\r
            "Check that every E, A, I and length is a finite positive number.",\r
            "non_finite",\r
        )\r
    d = np.abs(np.diag(Kff))\r
    dmax = float(d.max())\r
    if dmax <= 0.0:\r
        raise FEMError(\r
            "The structure has no stiffness at all after applying the supports.",\r
            "Check that elements are defined and that E, A (and I for beams) are positive.",\r
            "unstable",\r
        )\r
    zero = [labels[i] for i in range(len(d)) if d[i] <= 1e-14 * dmax]\r
    if zero:\r
        raise FEMError(\r
            "Unstable structure: nothing resists the degree(s) of freedom " + ", ".join(zero) + ".",\r
            "Those degrees of freedom are not connected to any element, spring or support. "\r
            "Add a support or a member there, or remove the unused node.",\r
            "unstable",\r
        )\r
    s = 1.0 / np.sqrt(d)\r
    S = Kff * s[:, None] * s[None, :]\r
    S = 0.5 * (S + S.T)\r
    w, V = np.linalg.eigh(S)\r
    if w[0] < SINGULAR_TOL * max(1.0, w[-1]):\r
        mode = np.abs(V[:, 0])\r
        involved = [labels[i] for i in np.where(mode > 0.2 * mode.max())[0]]\r
        raise FEMError(\r
            "Unstable structure (mechanism): the reduced stiffness matrix is singular, so the "\r
            "structure can move without resistance. Degrees of freedom in the free motion: "\r
            + ", ".join(involved) + ".",\r
            "Add supports or members that stop this motion. A beam needs at least two vertical "\r
            "restraints (or one fixed support); a bar needs at least one axial restraint; a plane "\r
            "truss needs at least three reaction components that are not all parallel or all "\r
            "concurrent, and m + r >= 2j with a geometrically stable layout.",\r
            "unstable",\r
        )\r
    cond = w[-1] / w[0]\r
    if cond > ILL_CONDITIONED:\r
        warnings.append(\r
            f"The reduced stiffness matrix is ill-conditioned (scaled condition number {cond:.2e}). "\r
            "Results may lose accuracy; check for very different stiffnesses or near-mechanisms."\r
        )\r
\r
\r
@dataclass\r
class LinearSolution:\r
    u: np.ndarray\r
    R: np.ndarray  # K u - F, nonzero only at constrained DOFs\r
    free: List[int]\r
    fixed: List[int]\r
    method: str\r
    reduced_K: np.ndarray\r
    reduced_F: np.ndarray\r
    reduced_labels: List[str]\r
    penalty_C: Optional[float] = None\r
    free_residual: float = 0.0\r
    notes: List[str] = field(default_factory=list)\r
\r
\r
def solve_system(\r
    K: np.ndarray,\r
    F: np.ndarray,\r
    prescribed: Dict[int, float],\r
    labels: List[str],\r
    method: str = "elimination",\r
    penalty_factor: float = 1e6,\r
    warnings: Optional[List[str]] = None,\r
) -> LinearSolution:\r
    """Apply boundary conditions and solve K u = F.\r
\r
    prescribed maps a DOF index to its known displacement (SI).\r
    """\r
    if warnings is None:\r
        warnings = []\r
    n = len(F)\r
    fixed = sorted(prescribed)\r
    free = [i for i in range(n) if i not in prescribed]\r
    if not fixed:\r
        raise FEMError(\r
            "No supports were given, so the structure is free to move as a rigid body.",\r
            "Add supports (fixed, pinned, roller or prescribed displacement).",\r
            "unstable",\r
        )\r
    u = np.zeros(n)\r
    for i in fixed:\r
        u[i] = prescribed[i]\r
\r
    if free:\r
        check_stability(K[np.ix_(free, free)], [labels[i] for i in free], warnings)\r
\r
    C = None\r
    if method == "elimination":\r
        if free:\r
            Kff = K[np.ix_(free, free)]\r
            Ff = F[free] - K[np.ix_(free, fixed)] @ u[fixed]\r
            try:\r
                u[free] = np.linalg.solve(Kff, Ff)\r
            except np.linalg.LinAlgError as exc:\r
                raise FEMError(\r
                    "The reduced stiffness matrix is singular and cannot be solved.",\r
                    "The structure is unstable: add supports or members.",\r
                    "singular",\r
                ) from exc\r
            red_K, red_F, red_lab = Kff, Ff, [labels[i] for i in free]\r
        else:\r
            red_K, red_F, red_lab = np.zeros((0, 0)), np.zeros(0), []\r
    elif method == "penalty":\r
        C = penalty_factor * float(np.max(np.abs(K)))\r
        Km = K.copy()\r
        Fm = F.copy()\r
        for i in fixed:\r
            Km[i, i] += C\r
            Fm[i] += C * prescribed[i]\r
        try:\r
            u = np.linalg.solve(Km, Fm)\r
        except np.linalg.LinAlgError as exc:\r
            raise FEMError(\r
                "The penalty-modified stiffness matrix is singular.",\r
                "The structure is unstable: add supports or members.",\r
                "singular",\r
            ) from exc\r
        red_K, red_F, red_lab = Km, Fm, list(labels)\r
    else:\r
        raise FEMError(f"Unknown boundary condition method '{method}'.", "Use 'elimination' or 'penalty'.")\r
\r
    if not np.all(np.isfinite(u)):\r
        raise FEMError(\r
            "The solution contains non-finite values.",\r
            "The structure is probably unstable or the input has extreme values; check supports and properties.",\r
            "non_finite",\r
        )\r
    R = K @ u - F\r
    scale = max(float(np.max(np.abs(F))) if n else 0.0, float(np.max(np.abs(K @ u))) if n else 0.0, 1e-30)\r
    free_res = float(np.max(np.abs(R[free]))) / scale if free else 0.0\r
    if method == "elimination" and free_res > 1e-6:\r
        warnings.append(f"Large residual at free DOFs after the solve (relative {free_res:.2e}).")\r
    R_out = np.zeros(n)\r
    R_out[fixed] = R[fixed]\r
    return LinearSolution(\r
        u=u, R=R_out, free=free, fixed=fixed, method=method,\r
        reduced_K=red_K, reduced_F=red_F, reduced_labels=red_lab,\r
        penalty_C=C, free_residual=free_res,\r
    )\r
\r
\r
def to_json(obj):\r
    """Convert numpy types to plain Python and refuse NaN or infinity."""\r
    if isinstance(obj, dict):\r
        return {str(k): to_json(v) for k, v in obj.items()}\r
    if isinstance(obj, (list, tuple)):\r
        return [to_json(v) for v in obj]\r
    if isinstance(obj, np.ndarray):\r
        return [to_json(v) for v in obj.tolist()]\r
    if isinstance(obj, (bool, np.bool_)):\r
        return bool(obj)\r
    if isinstance(obj, (int, np.integer)):\r
        return int(obj)\r
    if isinstance(obj, (float, np.floating)):\r
        v = float(obj)\r
        if not np.isfinite(v):\r
            raise FEMError(\r
                "The computation produced a non-finite value (NaN or infinity).",\r
                "Check the model for unstable parts, zero or extreme properties.",\r
                "non_finite",\r
            )\r
        if v == 0.0:\r
            return 0.0\r
        return float(f"{v:.12g}")  # drop binary round-off such as 39.99999999999999\r
    return obj\r
\r
\r
def snap(values: np.ndarray, ref: float, rel: float = 1e-10) -> np.ndarray:\r
    """Set round-off noise (|v| < rel*ref) to exactly zero."""\r
    out = np.array(values, dtype=float, copy=True)\r
    if ref > 0:\r
        out[np.abs(out) < rel * ref] = 0.0\r
    return out\r
\r
\r
def merge_points(points: List[float], tol: float) -> List[float]:\r
    """Sort coordinates and merge those closer than tol."""\r
    pts = sorted(points)\r
    merged: List[float] = []\r
    for p in pts:\r
        if not merged or p - merged[-1] > tol:\r
            merged.append(p)\r
    return merged\r
\r
\r
def node_at(xs: List[float], x: float) -> int:\r
    return int(np.argmin(np.abs(np.asarray(xs) - x)))\r
\r
\r
def equilibrium_entry(name: str, applied: float, reactions: float, unit_scale, ref: float) -> dict:\r
    """One line of the equilibrium check.\r
\r
    ref is the overall magnitude of loads and reactions for this kind of\r
    equation (force or moment), so round-off in an equation whose applied\r
    total is zero does not show up as a 100 % error.\r
    """\r
    residual = applied + reactions\r
    return {\r
        "equation": name,\r
        "applied": unit_scale(applied),\r
        "reactions": unit_scale(reactions),\r
        "residual": unit_scale(residual),\r
        "relative_residual": abs(residual) / ref if ref > 0 else 0.0,\r
    }\r
`,"../../../fem_studio/app/core/report.py":`"""Builders for the step-by-step solution ("handwritten answer") output."""

from __future__ import annotations

import math
from typing import List, Optional, Sequence

import numpy as np


def fmt(v: float, sig: int = 5) -> str:
    """Format a number compactly with sig significant figures."""
    v = float(v)
    if v == 0.0 or abs(v) < 1e-300:
        return "0"
    a = abs(v)
    if 1e-3 <= a < 1e6:
        s = f"{v:.{sig}g}"
    else:
        s = f"{v:.{sig - 1}e}"
        mant, exp = s.split("e")
        if "." in mant:
            mant = mant.rstrip("0").rstrip(".")
        s = f"{mant}e{int(exp)}"
    return s


def _scale_of(M: np.ndarray) -> float:
    m = float(np.max(np.abs(M))) if M.size else 0.0
    if m == 0.0:
        return 1.0
    return 10.0 ** math.floor(math.log10(m))


def matrix_block(name: str, M, row_labels: Optional[Sequence[str]] = None,
                 col_labels: Optional[Sequence[str]] = None, unit: str = "", note: str = "",
                 vector: bool = False) -> dict:
    """A matrix (or column vector, vector=True) ready for display.

    values: raw SI numbers; scale and scaled: a common factor pulled out
    as in hand calculation; text: an aligned plain-text rendering.
    """
    is_vector = vector
    if is_vector:
        M = np.asarray(M, dtype=float).reshape(-1, 1)
    else:
        M = np.atleast_2d(np.asarray(M, dtype=float))
    scale = _scale_of(M)
    scaled = M / scale
    cells = [[fmt(x, 5) for x in row] for row in scaled]
    width = max((len(c) for row in cells for c in row), default=1)
    lab_w = max((len(r) for r in row_labels), default=0) if row_labels else 0
    lines = []
    head = f"[{name}] = " if not is_vector else f"{{{name}}} = "
    if scale != 1.0:
        head += f"{fmt(scale)} × "
    if unit:
        head += f"(unit: {unit})"
    lines.append(head)
    if col_labels:
        lines.append(" " * (lab_w + 3) + " ".join(c.rjust(width) for c in col_labels))
    for i, row in enumerate(cells):
        lab = (row_labels[i].ljust(lab_w) + " ") if row_labels else ""
        lines.append(f"{lab}[ " + " ".join(c.rjust(width) for c in row) + " ]")
    out = {
        "name": name,
        "unit": unit,
        "kind": "vector" if is_vector else "matrix",
        "shape": list(M.shape),
        "row_labels": list(row_labels) if row_labels else None,
        "col_labels": list(col_labels) if col_labels else None,
        "values": M.tolist(),
        "scale": scale,
        "scaled": np.round(scaled, 6).tolist(),
        "text": "\\n".join(lines),
    }
    if note:
        out["note"] = note
    return out


def table(title: str, columns: List[str], rows: List[list]) -> dict:
    return {"title": title, "columns": columns, "rows": rows}


class StepLog:
    """Collects the ten solution steps in order."""

    def __init__(self):
        self.items: List[dict] = []

    def add(self, title: str, text: Optional[List[str]] = None, equations: Optional[List[str]] = None,
            matrices: Optional[List[dict]] = None, tables: Optional[List[dict]] = None) -> dict:
        step = {
            "number": len(self.items) + 1,
            "title": title,
            "text": text or [],
            "equations": equations or [],
            "matrices": matrices or [],
            "tables": tables or [],
        }
        self.items.append(step)
        return step


STEP_TITLES = [
    "Given data and discretization",
    "Element connectivity table",
    "Element stiffness matrices",
    "Assembled global stiffness matrix [K] and load vector {F}",
    "Boundary conditions",
    "Reduced matrix equation",
    "Solved displacements",
    "Stress, strain and internal forces",
    "Reactions",
    "Equilibrium check",
]


def bc_method_text(method: str, C: Optional[float]) -> List[str]:
    if method == "elimination":
        return [
            "Method: elimination. Rows and columns of the restrained DOFs are removed. "
            "For a non-zero prescribed displacement a, its column times a is moved to the right-hand side: "
            "[K_ff]{u_f} = {F_f} − [K_fp]{a}."
        ]
    return [
        f"Method: penalty. A large stiffness C = {fmt(C or 0)} (penalty factor × max|K_ij|) is added to the diagonal "
        "term of each restrained DOF, and C × (prescribed value) to its load term. The full modified system is solved; "
        "restrained displacements come out approximately equal to the prescribed values."
    ]
`,"../../../fem_studio/app/errors.py":`"""Error type raised for any problem the user has to fix in the model."""


class FEMError(Exception):
    """A modelling or numerical error with a message and a suggested fix.

    The API turns this into an HTTP 422 response of the form
    {"error": message, "fix": fix, "code": code}.
    """

    def __init__(self, message: str, fix: str = "", code: str = "fem_error"):
        super().__init__(message)
        self.message = message
        self.fix = fix
        self.code = code

    def to_dict(self) -> dict:
        return {"error": self.message, "fix": self.fix, "code": self.code}
`,"../../../fem_studio/app/schemas.py":`"""Request and response models.\r
\r
Sign conventions\r
  Axial bar : x along the bar from the left end; forces, displacements\r
              positive in +x. Tension positive.\r
  Beam      : x from the left end; v, forces and distributed loads positive\r
              upward (+y); slopes and moments counter-clockwise positive\r
              when applied as loads. Internal bending moment is\r
              sagging-positive, shear follows dM/dx = V.\r
  Truss     : global x to the right, y upward. Tension positive.\r
"""\r
\r
from __future__ import annotations\r
\r
from typing import Any, Dict, List, Literal, Optional\r
\r
from pydantic import BaseModel, ConfigDict, Field, model_validator\r
\r
from .units import InputUnits, OutputUnits\r
\r
\r
class Strict(BaseModel):\r
    # extra="forbid" catches misspelt fields; allow_inf_nan=False rejects NaN/inf.\r
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)\r
\r
\r
class Options(Strict):\r
    bc_method: Literal["elimination", "penalty"] = "elimination"\r
    penalty_factor: float = Field(1e6, gt=1.0, le=1e12, description="C = penalty_factor × max|K_ij|")\r
    points_per_element: int = Field(51, ge=50, le=2000, description="Sample points per element for plots")\r
\r
\r
class Common(Strict):\r
    units: InputUnits = InputUnits()\r
    output_units: OutputUnits = OutputUnits()\r
    options: Options = Options()\r
\r
\r
# ---------------------------------------------------------------- axial bar\r
class AxialSegment(Strict):\r
    length: float = Field(..., gt=0, description="Segment length")\r
    E: float = Field(..., gt=0, description="Young's modulus")\r
    A: Optional[float] = Field(None, gt=0, description="Area of a uniform segment")\r
    A_start: Optional[float] = Field(None, gt=0, description="Area at segment start (tapered)")\r
    A_end: Optional[float] = Field(None, gt=0, description="Area at segment end (tapered)")\r
    n_elements: int = Field(1, ge=1, le=1000, description="Number of equal elements in the segment")\r
    alpha: float = Field(0.0, description="Coefficient of thermal expansion, 1/°C")\r
    delta_T: float = Field(0.0, description="Temperature change, °C")\r
    density: float = Field(0.0, ge=0, description="Mass density, kg/m³ (used for self-weight)")\r
\r
\r
    @model_validator(mode="after")\r
    def _area(self):\r
        tapered = self.A_start is not None or self.A_end is not None\r
        if self.A is not None and tapered:\r
            raise ValueError("give either A (uniform) or A_start and A_end (tapered), not both")\r
        if self.A is None and not (self.A_start is not None and self.A_end is not None):\r
            raise ValueError("area missing: give A for a uniform segment, or both A_start and A_end for a tapered one")\r
        return self\r
\r
\r
class AxialPointLoad(Strict):\r
    x: float = Field(..., ge=0)\r
    P: float = Field(..., description="Force, positive in +x")\r
\r
\r
class AxialDistributedLoad(Strict):\r
    x_start: float = Field(..., ge=0)\r
    x_end: float = Field(..., gt=0)\r
    q_start: float = Field(..., description="Intensity at x_start, force/length, positive in +x")\r
    q_end: Optional[float] = Field(None, description="Intensity at x_end; defaults to q_start (uniform)")\r
\r
    @model_validator(mode="after")\r
    def _order(self):\r
        if self.x_end <= self.x_start:\r
            raise ValueError("x_end must be greater than x_start")\r
        return self\r
\r
\r
class SelfWeight(Strict):\r
    enabled: bool = True\r
    direction: Literal["+x", "-x"] = Field("+x", description="Direction of gravity along the bar axis")\r
    g: float = Field(9.81, gt=0, description="m/s²")\r
\r
\r
class AxialSupport(Strict):\r
    x: float = Field(..., ge=0)\r
    type: Literal["fixed", "displacement", "gap"]\r
    value: float = Field(0.0, description="Prescribed displacement (type 'displacement'), displacement units")\r
    gap: float = Field(0.0, ge=0, description="Clearance to the rigid wall (type 'gap'), displacement units")\r
    direction: Literal["+x", "-x"] = Field("+x", description="Side of the node on which the wall stands (type 'gap')")\r
\r
\r
class AxialRequest(Common):\r
    segments: List[AxialSegment] = Field(..., min_length=1)\r
    point_loads: List[AxialPointLoad] = []\r
    distributed_loads: List[AxialDistributedLoad] = []\r
    self_weight: Optional[SelfWeight] = None\r
    supports: List[AxialSupport] = Field(..., min_length=1)\r
\r
\r
# ---------------------------------------------------------------- beam\r
class BeamSection(Strict):\r
    x_start: float = Field(0.0, ge=0)\r
    x_end: Optional[float] = Field(None, gt=0, description="Defaults to the beam length")\r
    E: Optional[float] = Field(None, gt=0)\r
    I: Optional[float] = Field(None, gt=0)\r
    EI: Optional[float] = Field(None, gt=0, description="Flexural rigidity, force·length²")\r
    y_top: Optional[float] = Field(None, gt=0, description="Distance from neutral axis to top fibre")\r
    y_bottom: Optional[float] = Field(None, gt=0, description="Distance from neutral axis to bottom fibre")\r
\r
    @model_validator(mode="after")\r
    def _rigidity(self):\r
        if self.EI is None and (self.E is None or self.I is None):\r
            raise ValueError("flexural rigidity missing: give E and I, or EI")\r
        if self.y_bottom is not None and self.y_top is None:\r
            raise ValueError("y_bottom given without y_top")\r
        return self\r
\r
\r
class BeamPointLoad(Strict):\r
    x: float = Field(..., ge=0)\r
    P: float = Field(..., description="Force, positive upward")\r
\r
\r
class BeamPointMoment(Strict):\r
    x: float = Field(..., ge=0)\r
    M: float = Field(..., description="Moment, counter-clockwise positive")\r
\r
\r
class BeamUDL(Strict):\r
    x_start: float = Field(..., ge=0)\r
    x_end: float = Field(..., gt=0)\r
    w: float = Field(..., description="Intensity, force/length, positive upward")\r
\r
    @model_validator(mode="after")\r
    def _order(self):\r
        if self.x_end <= self.x_start:\r
            raise ValueError("x_end must be greater than x_start")\r
        return self\r
\r
\r
class BeamUVL(Strict):\r
    x_start: float = Field(..., ge=0)\r
    x_end: float = Field(..., gt=0)\r
    w_start: float = Field(..., description="Intensity at x_start, positive upward")\r
    w_end: float = Field(..., description="Intensity at x_end, positive upward")\r
\r
    @model_validator(mode="after")\r
    def _order(self):\r
        if self.x_end <= self.x_start:\r
            raise ValueError("x_end must be greater than x_start")\r
        return self\r
\r
\r
class BeamSupport(Strict):\r
    x: float = Field(..., ge=0)\r
    type: Literal["fixed", "pinned", "roller", "settlement", "spring"]\r
    settlement: float = Field(0.0, description="Prescribed vertical displacement, positive upward, displacement units")\r
    rotation: float = Field(0.0, description="Prescribed rotation at a fixed support, rad")\r
    k_v: Optional[float] = Field(None, ge=0, description="Spring: translational stiffness, force/length")\r
    k_theta: Optional[float] = Field(None, ge=0, description="Spring: rotational stiffness, force·length/rad")\r
\r
    @model_validator(mode="after")\r
    def _spring(self):\r
        if self.type == "spring" and not ((self.k_v or 0) > 0 or (self.k_theta or 0) > 0):\r
            raise ValueError("a spring support needs k_v > 0 and/or k_theta > 0")\r
        if self.type != "spring" and (self.k_v is not None or self.k_theta is not None):\r
            raise ValueError("k_v / k_theta are only used with type 'spring'")\r
        if self.type != "fixed" and self.rotation != 0.0:\r
            raise ValueError("a prescribed rotation needs type 'fixed'")\r
        return self\r
\r
\r
class BeamRequest(Common):\r
    length: float = Field(..., gt=0)\r
    sections: List[BeamSection] = Field(..., min_length=1)\r
    point_loads: List[BeamPointLoad] = []\r
    point_moments: List[BeamPointMoment] = []\r
    udls: List[BeamUDL] = []\r
    uvls: List[BeamUVL] = []\r
    supports: List[BeamSupport] = Field(..., min_length=1)\r
\r
\r
# ---------------------------------------------------------------- truss\r
class TrussNode(Strict):\r
    id: int\r
    x: float\r
    y: float\r
\r
\r
class TrussMember(Strict):\r
    id: Optional[int] = None\r
    start: int\r
    end: int\r
    E: float = Field(..., gt=0)\r
    A: float = Field(..., gt=0)\r
    alpha: float = 0.0\r
    delta_T: float = 0.0\r
\r
\r
class TrussLoad(Strict):\r
    node: int\r
    Fx: float = 0.0\r
    Fy: float = 0.0\r
\r
\r
class TrussSupport(Strict):\r
    node: int\r
    type: Literal["pin", "roller_x", "roller_y", "inclined_roller", "displacement"] = Field(\r
        ...,\r
        description="pin: ux=uy=0. roller_x: rolls along x (uy restrained). roller_y: rolls along y "\r
        "(ux restrained). inclined_roller: rolls along a surface at angle_deg from +x (normal "\r
        "displacement restrained). displacement: prescribes the given ux and/or uy.",\r
    )\r
    angle_deg: Optional[float] = Field(None, description="Rolling surface angle from +x, degrees (inclined_roller)")\r
    ux: Optional[float] = Field(None, description="Prescribed ux, displacement units")\r
    uy: Optional[float] = Field(None, description="Prescribed uy, displacement units")\r
\r
    @model_validator(mode="after")\r
    def _check(self):\r
        if self.type == "inclined_roller":\r
            if self.angle_deg is None:\r
                raise ValueError("inclined_roller needs angle_deg (rolling surface angle from +x)")\r
            if self.ux is not None or self.uy is not None:\r
                raise ValueError("an inclined roller takes no ux/uy")\r
        elif self.angle_deg is not None:\r
            raise ValueError("angle_deg is only used with type 'inclined_roller'")\r
        if self.type == "displacement" and self.ux is None and self.uy is None:\r
            raise ValueError("type 'displacement' needs ux and/or uy")\r
        if self.type == "roller_x" and self.ux is not None:\r
            raise ValueError("roller_x restrains only uy; ux is free")\r
        if self.type == "roller_y" and self.uy is not None:\r
            raise ValueError("roller_y restrains only ux; uy is free")\r
        return self\r
\r
\r
class TrussRequest(Common):\r
    nodes: List[TrussNode] = Field(..., min_length=2)\r
    members: List[TrussMember] = Field(..., min_length=1)\r
    loads: List[TrussLoad] = []\r
    supports: List[TrussSupport] = Field(..., min_length=1)\r
\r
\r
# ---------------------------------------------------------------- response\r
class SolveResponse(BaseModel):\r
    problem: str\r
    units: Dict[str, str]\r
    summary: Dict[str, Any]\r
    nodes: List[Dict[str, Any]]\r
    elements: List[Dict[str, Any]]\r
    reactions: List[Dict[str, Any]]\r
    steps: List[Dict[str, Any]]\r
    plots: Dict[str, Any]\r
    contour: Dict[str, Any]\r
    checks: Dict[str, Any]\r
    warnings: List[str]\r
`,"../../../fem_studio/app/service.py":`"""Framework-free entry point shared by the FastAPI app and the in-browser build.

\`main.py\` serves these functions over HTTP. The static website (GitHub Pages)
runs this same file inside the browser with Pyodide and calls \`handle()\`
directly, so both paths give identical results and identical error messages.
"""

from __future__ import annotations

import json
from typing import Any, Callable, Dict, Iterable, Tuple

import numpy as np
from pydantic import BaseModel, ValidationError

from .errors import FEMError
from .schemas import AxialRequest, BeamRequest, SolveResponse, TrussRequest
from .solvers import axial, beam, truss

SOLVERS: Dict[str, Tuple[type[BaseModel], Callable[[Any], Any]]] = {
    "axial": (AxialRequest, axial.solve),
    "beam": (BeamRequest, beam.solve),
    "truss": (TrussRequest, truss.solve),
}


def run(fn: Callable[[Any], Any], req: Any) -> Any:
    """Run a solver, turning numerical failures into FEMError with a fix."""
    try:
        with np.errstate(divide="raise", over="raise", invalid="raise", under="ignore"):
            return fn(req)
    except FEMError:
        raise
    except FloatingPointError as exc:
        raise FEMError(f"A numerical error occurred ({exc}).",
                       "Check for zero or extreme property values and for an unstable structure.",
                       "numerical_error") from exc
    except np.linalg.LinAlgError as exc:
        raise FEMError("The stiffness matrix is singular.",
                       "The structure is unstable: add supports or members.", "singular") from exc


def invalid_input(errors: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Format pydantic validation errors as the API's error body."""
    issues = []
    for e in errors:
        loc = ".".join(str(p) for p in e.get("loc", ()) if p != "body")
        msg = e.get("msg", "invalid value")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        issues.append({"field": loc, "message": msg})
    summary = "; ".join(f"{i['field']}: {i['message']}" if i["field"] else i["message"] for i in issues)
    return {
        "error": f"Invalid input: {summary}",
        "fix": "Correct the listed fields. Properties such as E, A, I and lengths must be positive numbers, "
               "and every required field must be given.",
        "code": "invalid_input",
        "issues": issues,
    }


def handle(kind: str, payload: str) -> str:
    """Solve one request given as JSON text; return {"status", "body"} as JSON text."""
    if kind not in SOLVERS:
        return json.dumps({"status": 404, "body": {"error": f"Unknown module '{kind}'.",
                                                   "fix": "Use axial, beam or truss.", "code": "not_found"}})
    model, fn = SOLVERS[kind]
    try:
        req = model.model_validate_json(payload)
    except ValidationError as exc:
        return json.dumps({"status": 422, "body": invalid_input(exc.errors(include_url=False, include_context=False))})
    try:
        out = run(fn, req)
    except FEMError as exc:
        return json.dumps({"status": 422, "body": exc.to_dict()})
    body = SolveResponse.model_validate(out).model_dump(mode="json")
    return json.dumps({"status": 200, "body": body}, allow_nan=False)
`,"../../../fem_studio/app/solvers/__init__.py":``,"../../../fem_studio/app/solvers/axial.py":`"""Axially loaded bar: 2-node element, 1 DOF (u) per node.\r
\r
Element stiffness  k = (AE/L) [[1, -1], [-1, 1]]\r
Equivalent loads   linear q (from q_i to q_j):  L/6 [2q_i + q_j, q_i + 2q_j]\r
                   temperature:                 E A α ΔT [-1, 1]\r
End forces         {f} = [k]{q} − {f_eq}\r
A tapered segment is modelled as stepped elements, each with the mean of\r
its end areas (its self-weight uses the true linear area).\r
"""\r
\r
from __future__ import annotations\r
\r
from typing import Dict, List\r
\r
import numpy as np\r
\r
from ..core.fem import (assemble, assemble_vector, equilibrium_entry, merge_points, node_at,\r
                        solve_system, to_json)\r
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table\r
from ..errors import FEMError\r
from ..schemas import AxialRequest\r
from ..units import AREA, AREA_LABEL, Converter\r
\r
\r
def solve(req: AxialRequest) -> dict:\r
    cv = Converter(req.units, req.output_units)\r
    warnings: List[str] = []\r
    steps = StepLog()\r
    opt = req.options\r
\r
    # ------------------------------------------------------------ segments\r
    segs = []\r
    x0 = 0.0\r
    for k, s in enumerate(req.segments, 1):\r
        L = cv.length(s.length)\r
        if s.A is not None:\r
            A1 = A2 = cv.area(s.A)\r
        else:\r
            A1, A2 = cv.area(s.A_start), cv.area(s.A_end)\r
        segs.append(dict(id=k, x0=x0, x1=x0 + L, L=L, E=cv.modulus(s.E), A1=A1, A2=A2,\r
                         alpha=s.alpha, dT=s.delta_T, rho=s.density, n=s.n_elements))\r
        if A1 != A2 and s.n_elements < 4:\r
            warnings.append(\r
                f"Segment {k} is tapered and modelled with {s.n_elements} stepped element(s) using mean areas; "\r
                "use more elements (n_elements) for a closer answer.")\r
        x0 += L\r
    Ltot = x0\r
    tol = 1e-9 * Ltot\r
\r
    def check_x(x: float, what: str) -> None:\r
        if x < -tol or x > Ltot + tol:\r
            raise FEMError(\r
                f"{what} at x = {fmt(cv.o_length(x))} {cv.u_length} lies outside the bar "\r
                f"(0 to {fmt(cv.o_length(Ltot))} {cv.u_length}).",\r
                "Give a position between 0 and the total bar length.", "bad_position")\r
\r
    def area_at(seg, x):\r
        return seg["A1"] + (seg["A2"] - seg["A1"]) * (x - seg["x0"]) / seg["L"]\r
\r
    # ------------------------------------------------------------ loads / supports to SI\r
    pls = [(cv.length(p.x), cv.force(p.P)) for p in req.point_loads]\r
    dls = []\r
    for d in req.distributed_loads:\r
        qs = cv.dist_load(d.q_start)\r
        qe = cv.dist_load(d.q_end if d.q_end is not None else d.q_start)\r
        dls.append((cv.length(d.x_start), cv.length(d.x_end), qs, qe))\r
    sw = req.self_weight if (req.self_weight and req.self_weight.enabled) else None\r
    if sw and all(s["rho"] == 0 for s in segs):\r
        warnings.append("Self-weight is enabled but every segment has density 0, so it adds no load.")\r
    sw_sign = (1.0 if sw.direction == "+x" else -1.0) if sw else 0.0\r
\r
    for x, _ in pls:\r
        check_x(x, "A point load")\r
    for a, b, _, _ in dls:\r
        check_x(a, "A distributed load start")\r
        check_x(b, "A distributed load end")\r
    sups = []\r
    for s in req.supports:\r
        x = cv.length(s.x)\r
        check_x(x, f"A '{s.type}' support")\r
        sups.append((x, s))\r
\r
    # ------------------------------------------------------------ discretization\r
    pts = [0.0, Ltot]\r
    for s in segs:\r
        pts += [s["x0"] + s["L"] * i / s["n"] for i in range(s["n"] + 1)]\r
    pts += [x for x, _ in pls] + [x for x, _ in sups]\r
    for a, b, _, _ in dls:\r
        pts += [a, b]\r
    xs = merge_points(pts, tol)\r
    nn = len(xs)\r
    ne = nn - 1\r
    labels = [f"u{i + 1}" for i in range(nn)]\r
\r
    elems = []\r
    for e in range(ne):\r
        xa, xb = xs[e], xs[e + 1]\r
        mid = 0.5 * (xa + xb)\r
        seg = next(s for s in segs if s["x0"] - tol <= mid <= s["x1"] + tol)\r
        Aa, Ab = area_at(seg, xa), area_at(seg, xb)\r
        A = 0.5 * (Aa + Ab)\r
        L = xb - xa\r
        if L <= tol:\r
            raise FEMError(f"Element {e + 1} has zero length.", "Remove duplicate node positions.", "zero_length")\r
        E = seg["E"]\r
        # distributed intensity at element ends (each load covers the element fully or not at all)\r
        qa = qb = 0.0\r
        for a, b, q1, q2 in dls:\r
            if a <= xa + tol and b >= xb - tol:\r
                qa += q1 + (q2 - q1) * (xa - a) / (b - a)\r
                qb += q1 + (q2 - q1) * (xb - a) / (b - a)\r
        swa = swb = 0.0\r
        if sw:\r
            swa = sw_sign * seg["rho"] * sw.g * Aa\r
            swb = sw_sign * seg["rho"] * sw.g * Ab\r
        k = A * E / L\r
        ke = k * np.array([[1.0, -1.0], [-1.0, 1.0]])\r
        f_q = L / 6.0 * np.array([2 * qa + qb, qa + 2 * qb])\r
        f_sw = L / 6.0 * np.array([2 * swa + swb, swa + 2 * swb])\r
        thermal = E * A * seg["alpha"] * seg["dT"]\r
        f_T = thermal * np.array([-1.0, 1.0])\r
        elems.append(dict(id=e + 1, n=(e, e + 1), xa=xa, xb=xb, L=L, A=A, Aa=Aa, Ab=Ab, E=E,\r
                          alpha=seg["alpha"], dT=seg["dT"], seg=seg["id"], k=k, ke=ke,\r
                          q=(qa + swa, qb + swb), f_q=f_q, f_sw=f_sw, f_T=f_T, f_eq=f_q + f_sw + f_T))\r
\r
    # ------------------------------------------------------------ assembly\r
    K = np.zeros((nn, nn))\r
    F_point = np.zeros(nn)\r
    F_eq = np.zeros(nn)\r
    for el in elems:\r
        assemble(K, el["ke"], el["n"])\r
        assemble_vector(F_eq, el["f_eq"], el["n"])\r
    for x, P in pls:\r
        F_point[node_at(xs, x)] += P\r
    F = F_point + F_eq\r
\r
    # ------------------------------------------------------------ supports\r
    base: Dict[int, float] = {}\r
    gaps = []\r
    sup_by_node: Dict[int, object] = {}\r
    for x, s in sups:\r
        i = node_at(xs, x)\r
        if i in sup_by_node:\r
            raise FEMError(f"Two supports are defined at node {i + 1} (x = {fmt(cv.o_length(xs[i]))} {cv.u_length}).",\r
                           "Keep one support per position.", "duplicate_support")\r
        sup_by_node[i] = s\r
        if s.type == "fixed":\r
            base[i] = 0.0\r
        elif s.type == "displacement":\r
            base[i] = cv.disp(s.value)\r
        else:\r
            gaps.append(dict(node=i, gap=cv.disp(s.gap), dir=1.0 if s.direction == "+x" else -1.0))\r
\r
    # ------------------------------------------------------------ solve with gap check\r
    contact: Dict[int, dict] = {}\r
    gap_log: List[str] = []\r
    utol = 1e-12 * Ltot + 1e-15\r
    sol = None\r
    first_pass_u = None\r
    for _ in range(2 * len(gaps) + 2):\r
        presc = dict(base)\r
        for i, g in contact.items():\r
            presc[i] = g["dir"] * g["gap"]\r
        try:\r
            sol = solve_system(K, F, presc, labels, opt.bc_method, opt.penalty_factor, warnings)\r
        except FEMError as err:\r
            if gaps and not contact:\r
                err.fix += " A gap to a wall is not a support until it closes, so the bar must be stable without it."\r
            raise\r
        if first_pass_u is None:\r
            first_pass_u = sol.u.copy()\r
        changed = False\r
        for g in gaps:\r
            i = g["node"]\r
            if i in contact:\r
                if g["dir"] * sol.R[i] > 1e-9 * max(1.0, float(np.max(np.abs(F)))):\r
                    del contact[i]\r
                    changed = True\r
                    gap_log.append(f"Node {i + 1}: the wall would have to pull the bar, so contact is released.")\r
            else:\r
                d = g["dir"] * sol.u[i]\r
                if d > g["gap"] + utol:\r
                    contact[i] = g\r
                    changed = True\r
                    gap_log.append(\r
                        f"Node {i + 1}: displacement towards the wall {fmt(d)} m exceeds the gap {fmt(g['gap'])} m, "\r
                        f"so the gap closes. Re-solve with u{i + 1} = {fmt(g['dir'] * g['gap'])} m.")\r
                else:\r
                    gap_log.append(\r
                        f"Node {i + 1}: displacement towards the wall {fmt(d)} m ≤ gap {fmt(g['gap'])} m, "\r
                        "so the gap stays open (no wall reaction).")\r
        if not changed:\r
            break\r
    u = sol.u\r
\r
    # ------------------------------------------------------------ element results\r
    npts = opt.points_per_element\r
    plot_x, plot_u, plot_N, plot_s, plot_eps = [], [], [], [], []\r
    contour_el = []\r
    el_out = []\r
    for el in elems:\r
        i, j = el["n"]\r
        qv = u[[i, j]]\r
        f = el["ke"] @ qv - el["f_eq"]\r
        N1, N2 = -f[0], f[1]\r
        eps = (qv[1] - qv[0]) / el["L"]\r
        sig = el["E"] * (eps - el["alpha"] * el["dT"])\r
        N_fe = sig * el["A"]\r
        qa, qb = el["q"]\r
        L = el["L"]\r
        s = np.linspace(0.0, L, npts)\r
        N_s = N1 - qa * s - (qb - qa) * s ** 2 / (2 * L)\r
        sig_s = N_s / el["A"]\r
        eps_s = N_s / (el["E"] * el["A"]) + el["alpha"] * el["dT"]\r
        u_s = qv[0] + (N1 * s - qa * s ** 2 / 2 - (qb - qa) * s ** 3 / (6 * L)) / (el["E"] * el["A"]) \\\r
            + el["alpha"] * el["dT"] * s\r
        el["res"] = dict(q=qv, f=f, N1=N1, N2=N2, eps=eps, sig=sig, N=N_fe, sig_s=sig_s, N_s=N_s, x_s=el["xa"] + s)\r
        plot_x += list(cv.o_length(el["xa"] + s))\r
        plot_u += list(cv.o_disp(u_s))\r
        plot_N += list(cv.o_force(N_s))\r
        plot_s += list(cv.o_stress(sig_s))\r
        plot_eps += list(eps_s)\r
        contour_el.append({"element": el["id"], "x": cv.o_length(el["xa"] + s), "values": cv.o_stress(sig_s),\r
                           "min": cv.o_stress(float(sig_s.min())), "max": cv.o_stress(float(sig_s.max()))})\r
        ztol = 1e-9 * max(1.0, float(np.max(np.abs(F))) if F.size else 1.0)\r
        state = "zero" if abs(N_fe) < ztol and abs(N1) < ztol and abs(N2) < ztol else ("tension" if N_fe > 0 else "compression")\r
        el_out.append({\r
            "id": el["id"], "nodes": [i + 1, j + 1], "segment": el["seg"],\r
            "x_start": cv.o_length(el["xa"]), "x_end": cv.o_length(el["xb"]),\r
            "length": cv.o_length(L), "area": el["A"] / AREA[req.units.area],\r
            "area_unit": AREA_LABEL[req.units.area],\r
            "E": cv.o_stress(el["E"]), "alpha": el["alpha"], "delta_T": el["dT"],\r
            "strain": eps, "mechanical_strain": sig / el["E"], "thermal_strain": el["alpha"] * el["dT"],\r
            "stress": cv.o_stress(sig), "axial_force": cv.o_force(N_fe),\r
            "force_start": cv.o_force(N1), "force_end": cv.o_force(N2),\r
            "stress_start": cv.o_stress(N1 / el["A"]), "stress_end": cv.o_stress(N2 / el["A"]),\r
            "end_forces": cv.o_force(f), "state": state,\r
        })\r
\r
    # ------------------------------------------------------------ reactions\r
    reactions = []\r
    R_total = 0.0\r
    for i, s in sorted(sup_by_node.items()):\r
        if s.type == "gap" and i not in contact:\r
            continue\r
        Ri = float(sol.R[i])\r
        R_total += Ri\r
        kind = "wall contact (gap closed)" if s.type == "gap" else s.type\r
        reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": kind, "component": "Rx",\r
                          "value": cv.o_force(Ri), "unit": cv.u_force})\r
\r
    # ------------------------------------------------------------ equilibrium\r
    applied = float(F.sum())\r
    ref = float(np.sum(np.abs(F))) + sum(abs(float(sol.R[i])) for i in sol.fixed)\r
    eq = equilibrium_entry("ΣFx = 0", applied, R_total, cv.o_force, ref)\r
    checks = {\r
        "equilibrium": [eq],\r
        "max_relative_residual": eq["relative_residual"],\r
        "free_dof_relative_residual": sol.free_residual,\r
        "passed": eq["relative_residual"] < 1e-6,\r
        "unit": cv.u_force,\r
    }\r
    if not checks["passed"]:\r
        warnings.append(f"Equilibrium residual is large (relative {eq['relative_residual']:.2e}).")\r
\r
    # ------------------------------------------------------------ summary\r
    all_s = np.concatenate([el["res"]["sig_s"] for el in elems])\r
    all_x = np.concatenate([el["res"]["x_s"] for el in elems])\r
    all_N = np.concatenate([el["res"]["N_s"] for el in elems])\r
    iu = int(np.argmax(np.abs(u)))\r
    isg = int(np.argmax(np.abs(all_s)))\r
    iN = int(np.argmax(np.abs(all_N)))\r
    summary = {\r
        "max_displacement": {"value": cv.o_disp(u[iu]), "unit": cv.u_disp, "node": iu + 1, "x": cv.o_length(xs[iu])},\r
        "max_stress": {"value": cv.o_stress(all_s[isg]), "unit": cv.u_stress, "x": cv.o_length(all_x[isg])},\r
        "max_tensile_stress": {"value": cv.o_stress(max(0.0, float(all_s.max()))), "unit": cv.u_stress,\r
                               "x": cv.o_length(all_x[int(np.argmax(all_s))])},\r
        "max_compressive_stress": {"value": cv.o_stress(min(0.0, float(all_s.min()))), "unit": cv.u_stress,\r
                                   "x": cv.o_length(all_x[int(np.argmin(all_s))])},\r
        "max_axial_force": {"value": cv.o_force(all_N[iN]), "unit": cv.u_force, "x": cv.o_length(all_x[iN])},\r
        "total_length": {"value": cv.o_length(Ltot), "unit": cv.u_length},\r
        "n_nodes": nn, "n_elements": ne,\r
        "gaps": [{"node": g["node"] + 1, "gap": cv.o_disp(g["gap"]), "closed": g["node"] in contact} for g in gaps],\r
    }\r
\r
    nodes_out = [{"id": i + 1, "x": cv.o_length(xs[i]), "u": cv.o_disp(u[i]),\r
                  "load": cv.o_force(F[i]), "restrained": i in sol.fixed} for i in range(nn)]\r
\r
    # ------------------------------------------------------------ steps\r
    _axial_steps(steps, req, cv, segs, xs, elems, pls, dls, sw, K, F, F_point, F_eq, sol, labels,\r
                 sup_by_node, gaps, contact, gap_log, first_pass_u, reactions, eq, Ltot)\r
\r
    plots = {\r
        "displacement": {"x": plot_x, "y": plot_u, "x_label": "x", "x_unit": cv.u_length,\r
                         "y_label": "Axial displacement u", "y_unit": cv.u_disp},\r
        "axial_force": {"x": plot_x, "y": plot_N, "x_label": "x", "x_unit": cv.u_length,\r
                        "y_label": "Axial force N", "y_unit": cv.u_force},\r
        "stress": {"x": plot_x, "y": plot_s, "x_label": "x", "x_unit": cv.u_length,\r
                   "y_label": "Axial stress σ", "y_unit": cv.u_stress},\r
        "strain": {"x": plot_x, "y": plot_eps, "x_label": "x", "x_unit": cv.u_length,\r
                   "y_label": "Total strain ε", "y_unit": "-"},\r
    }\r
    contour = {"quantity": "axial stress", "unit": cv.u_stress, "elements": contour_el,\r
               "min": cv.o_stress(float(all_s.min())), "max": cv.o_stress(float(all_s.max()))}\r
\r
    return to_json({\r
        "problem": "axial_bar", "units": cv.labels(), "summary": summary, "nodes": nodes_out,\r
        "elements": el_out, "reactions": reactions, "steps": steps.items, "plots": plots,\r
        "contour": contour, "checks": checks, "warnings": warnings,\r
    })\r
\r
\r
def _axial_steps(steps, req, cv, segs, xs, elems, pls, dls, sw, K, F, F_point, F_eq, sol, labels,\r
                 sup_by_node, gaps, contact, gap_log, first_pass_u, reactions, eq, Ltot):\r
    nn = len(xs)\r
    # 1\r
    seg_rows = [[s["id"], fmt(s["L"]), fmt(s["E"]), fmt(s["A1"]), fmt(s["A2"]), s["n"], fmt(s["alpha"]),\r
                 fmt(s["dT"]), fmt(s["rho"])] for s in segs]\r
    load_rows = [["point", fmt(x), fmt(P), ""] for x, P in pls]\r
    load_rows += [["distributed", f"{fmt(a)} → {fmt(b)}", f"{fmt(q1)} → {fmt(q2)} N/m", ""] for a, b, q1, q2 in dls]\r
    if sw:\r
        load_rows.append(["self-weight", "whole bar", f"ρ g A, g = {fmt(sw.g)} m/s²", f"gravity {sw.direction}"])\r
    sup_rows = []\r
    for i, s in sorted(sup_by_node.items()):\r
        if s.type == "fixed":\r
            sup_rows.append([i + 1, fmt(xs[i]), "fixed", "u = 0"])\r
        elif s.type == "displacement":\r
            sup_rows.append([i + 1, fmt(xs[i]), "prescribed", f"u = {fmt(cv.disp(s.value))} m"])\r
        else:\r
            sup_rows.append([i + 1, fmt(xs[i]), "gap to rigid wall", f"gap = {fmt(cv.disp(s.gap))} m on the {s.direction} side"])\r
    steps.add(STEP_TITLES[0], text=[\r
        "All calculations are in SI units: N, m, Pa. Results tables also give the requested output units.",\r
        f"Total length L = {fmt(Ltot)} m, discretised into {len(elems)} two-node element(s) and {nn} node(s).",\r
        "Nodes are placed at segment ends, at each subdivision, at every point load, support, and distributed-load start/end.",\r
        "Tapered segments are modelled as stepped elements whose area is the mean of the element end areas.",\r
    ], tables=[\r
        table("Segments", ["Segment", "L (m)", "E (Pa)", "A start (m²)", "A end (m²)", "Elements", "α (1/°C)", "ΔT (°C)", "ρ (kg/m³)"], seg_rows),\r
        table("Nodes", ["Node", "x (m)"], [[i + 1, fmt(x)] for i, x in enumerate(xs)]),\r
        table("Loads", ["Type", "Position (m)", "Value (N)", "Note"], load_rows),\r
        table("Supports", ["Node", "x (m)", "Type", "Condition"], sup_rows),\r
    ])\r
    # 2\r
    steps.add(STEP_TITLES[1], tables=[table(\r
        "Connectivity", ["Element", "Node i", "Node j", "L (m)", "A (m²)", "E (Pa)", "AE/L (N/m)"],\r
        [[el["id"], el["n"][0] + 1, el["n"][1] + 1, fmt(el["L"]), fmt(el["A"]), fmt(el["E"]), fmt(el["k"])] for el in elems])])\r
    # 3\r
    text, eqs, mats = ["k(e) = (AE/L) [[1, −1], [−1, 1]]"], [], []\r
    for el in elems:\r
        i, j = el["n"]\r
        eqs.append(f"Element {el['id']}: AE/L = ({fmt(el['A'])} × {fmt(el['E'])}) / {fmt(el['L'])} = {fmt(el['k'])} N/m")\r
        mats.append(matrix_block(f"k{el['id']}", el["ke"], [labels[i], labels[j]], [labels[i], labels[j]], "N/m"))\r
        if np.any(el["f_q"] != 0) or np.any(el["f_sw"] != 0):\r
            qa, qb = el["q"]\r
            eqs.append(f"Element {el['id']} distributed load q = {fmt(qa)} → {fmt(qb)} N/m: "\r
                       f"f = L/6 [2qi + qj, qi + 2qj] = [{fmt(el['f_q'][0] + el['f_sw'][0])}, {fmt(el['f_q'][1] + el['f_sw'][1])}] N")\r
        if np.any(el["f_T"] != 0):\r
            eqs.append(f"Element {el['id']} thermal load: E A α ΔT = {fmt(el['E'])} × {fmt(el['A'])} × {fmt(el['alpha'])} × "\r
                       f"{fmt(el['dT'])} = {fmt(el['f_T'][1])} N → f_T = [{fmt(el['f_T'][0])}, {fmt(el['f_T'][1])}] N")\r
    steps.add(STEP_TITLES[2], text=text, equations=eqs, matrices=mats)\r
    # 4\r
    steps.add(STEP_TITLES[3], text=[\r
        "Each element matrix is added at the rows/columns of its two nodes.",\r
        "{F} = nodal point loads + equivalent nodal loads of distributed load, self-weight and temperature.",\r
    ], matrices=[matrix_block("K", K, labels, labels, "N/m"),\r
                 matrix_block("F_point", F_point, labels, unit="N", vector=True),\r
                 matrix_block("F_equivalent", F_eq, labels, unit="N", vector=True),\r
                 matrix_block("F", F, labels, unit="N", vector=True)])\r
    # 5\r
    bc_text = []\r
    for i in sol.fixed:\r
        bc_text.append(f"{labels[i]} = {fmt(_presc_value(i, sup_by_node, contact, cv))} m")\r
    for g in gaps:\r
        state = "closed → treated as prescribed" if g["node"] in contact else "open → no restraint"\r
        bc_text.append(f"Gap at node {g['node'] + 1}: {fmt(g['gap'])} m, {state}")\r
    steps.add(STEP_TITLES[4], text=bc_method_text(sol.method, sol.penalty_C) + bc_text)\r
    # 6\r
    if sol.reduced_K.size:\r
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[\r
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, "N/m"),\r
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, unit="N", vector=True)])\r
    else:\r
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])\r
    # 7\r
    txt = []\r
    if gaps:\r
        txt.append("Gap check (first solve ignores the wall):")\r
        txt += [f"  first-pass {labels[g['node']]} = {fmt(first_pass_u[g['node']])} m" for g in gaps]\r
        txt += gap_log\r
    steps.add(STEP_TITLES[6], text=txt, tables=[table(\r
        "Nodal displacements", ["DOF", "x (m)", "u (m)", f"u ({cv.u_disp})"],\r
        [[labels[i], fmt(xs[i]), fmt(sol.u[i]), fmt(cv.o_disp(sol.u[i]))] for i in range(nn)])])\r
    # 8\r
    eqs, rows = [], []\r
    for el in elems:\r
        r = el["res"]\r
        i, j = el["n"]\r
        eqs.append(f"Element {el['id']}: ε = (u{j + 1} − u{i + 1}) / L = ({fmt(r['q'][1])} − {fmt(r['q'][0])}) / {fmt(el['L'])} = {fmt(r['eps'])}")\r
        th = f" − {fmt(el['alpha'])}×{fmt(el['dT'])}" if el["alpha"] * el["dT"] != 0 else ""\r
        eqs.append(f"  σ = E(ε{' − αΔT' if th else ''}) = {fmt(el['E'])} × ({fmt(r['eps'])}{th}) = {fmt(r['sig'])} Pa = "\r
                   f"{fmt(cv.o_stress(r['sig']))} {cv.u_stress}")\r
        eqs.append(f"  {{f}} = [k]{{q}} − {{f_eq}} = [{fmt(r['f'][0])}, {fmt(r['f'][1])}] N → "\r
                   f"N(start) = {fmt(r['N1'])} N, N(end) = {fmt(r['N2'])} N")\r
        rows.append([el["id"], fmt(r["eps"]), fmt(cv.o_stress(r["sig"])), fmt(cv.o_force(r["N"])),\r
                     fmt(cv.o_force(r["N1"])), fmt(cv.o_force(r["N2"]))])\r
    steps.add(STEP_TITLES[7], text=["Within an element with distributed load: N(s) = N(start) − ∫q ds, σ(s) = N(s)/A."],\r
              equations=eqs, tables=[table("Element results", ["Element", "Strain", f"Stress ({cv.u_stress})",\r
                                                                f"N ({cv.u_force})", f"N start ({cv.u_force})", f"N end ({cv.u_force})"], rows)])\r
    # 9\r
    eqs = [f"R{r['node']} = (K u − F) at {labels[r['node'] - 1]} = {fmt(sol.R[r['node'] - 1])} N ({r['support']})" for r in reactions]\r
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at the restrained DOFs."], equations=eqs)\r
    # 10\r
    steps.add(STEP_TITLES[9], equations=[\r
        f"ΣFx = Σ applied + Σ reactions = {fmt(eq['applied'])} + ({fmt(eq['reactions'])}) = {fmt(eq['residual'])} {cv.u_force}",\r
        f"Relative residual = {eq['relative_residual']:.3e}"])\r
\r
\r
def _presc_value(i, sup_by_node, contact, cv):\r
    s = sup_by_node[i]\r
    if s.type == "fixed":\r
        return 0.0\r
    if s.type == "displacement":\r
        return cv.disp(s.value)\r
    g = contact[i]\r
    return g["dir"] * g["gap"]\r
`,"../../../fem_studio/app/solvers/beam.py":`"""Euler-Bernoulli beam: 2-node element, DOFs (v, θ) per node.\r
\r
k = (EI/L³) [[12, 6L, −12, 6L], [6L, 4L², −6L, 2L²], [−12, −6L, 12, −6L], [6L, 2L², −6L, 4L²]]\r
\r
Distributed loads (UDL and UVL, linear w from w_i to w_j over an element)\r
become consistent nodal loads\r
  f_eq = [L(7w_i + 3w_j)/20, L²(3w_i + 2w_j)/60, L(3w_i + 7w_j)/20, −L²(2w_i + 3w_j)/60].\r
\r
End forces are {f} = [k]{q} − {f_eq}  (forces/moments the nodes exert on\r
the element). Inside the element, with s from the left node:\r
  V(s) = f1 + ∫w ds,   M(s) = −f2 + ∫V ds   (sagging positive),\r
  θ(s) = θ1 + ∫M/EI ds, v(s) = v1 + ∫θ ds.\r
These are exact polynomials, so shear, moment, slope and deflection between\r
nodes include the load acting inside the element.\r
"""\r
\r
from __future__ import annotations\r
\r
from typing import Dict, List\r
\r
import numpy as np\r
from numpy.polynomial import Polynomial as Poly\r
\r
from ..core.fem import (assemble, assemble_vector, equilibrium_entry, merge_points, node_at,\r
                        solve_system, to_json)\r
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table\r
from ..errors import FEMError\r
from ..schemas import BeamRequest\r
from ..units import Converter\r
\r
\r
def beam_k(EI: float, L: float) -> np.ndarray:\r
    return EI / L ** 3 * np.array([\r
        [12.0, 6 * L, -12.0, 6 * L],\r
        [6 * L, 4 * L ** 2, -6 * L, 2 * L ** 2],\r
        [-12.0, -6 * L, 12.0, -6 * L],\r
        [6 * L, 2 * L ** 2, -6 * L, 4 * L ** 2],\r
    ])\r
\r
\r
def beam_feq(wa: float, wb: float, L: float) -> np.ndarray:\r
    return np.array([\r
        L * (7 * wa + 3 * wb) / 20,\r
        L ** 2 * (3 * wa + 2 * wb) / 60,\r
        L * (3 * wa + 7 * wb) / 20,\r
        -L ** 2 * (2 * wa + 3 * wb) / 60,\r
    ])\r
\r
\r
def _extreme_points(p: Poly, L: float, s: np.ndarray) -> np.ndarray:\r
    """Sample points plus interior stationary points of p on [0, L]."""\r
    d = p.deriv()\r
    extra = []\r
    if d.degree() >= 1 or np.any(d.coef != 0):\r
        try:\r
            for r in d.roots():\r
                if abs(r.imag) < 1e-12 * max(L, 1.0) and 0.0 < r.real < L:\r
                    extra.append(r.real)\r
        except np.linalg.LinAlgError:\r
            pass\r
    return np.concatenate([s, np.array(extra, dtype=float)])\r
\r
\r
def solve(req: BeamRequest) -> dict:\r
    cv = Converter(req.units, req.output_units)\r
    warnings: List[str] = []\r
    steps = StepLog()\r
    opt = req.options\r
    Ltot = cv.length(req.length)\r
    tol = 1e-9 * Ltot\r
\r
    def check_x(x: float, what: str) -> None:\r
        if x < -tol or x > Ltot + tol:\r
            raise FEMError(\r
                f"{what} at x = {fmt(cv.o_length(x))} {cv.u_length} lies outside the beam (0 to "\r
                f"{fmt(cv.o_length(Ltot))} {cv.u_length}).", "Give a position between 0 and the beam length.",\r
                "bad_position")\r
\r
    # ------------------------------------------------------------ sections\r
    secs = []\r
    for k, s in enumerate(req.sections, 1):\r
        a = cv.length(s.x_start)\r
        b = cv.length(s.x_end) if s.x_end is not None else Ltot\r
        if b <= a + tol:\r
            raise FEMError(f"Section {k} has x_end ≤ x_start.", "Give each section a positive length.", "bad_section")\r
        E = cv.modulus(s.E) if s.E is not None else None\r
        I = cv.inertia(s.I) if s.I is not None else None\r
        if s.EI is not None:\r
            EI = cv.flexural_rigidity(s.EI)\r
            if E is not None and I is not None and abs(E * I - EI) > 1e-6 * EI:\r
                raise FEMError(f"Section {k}: E×I = {fmt(E * I)} N·m² does not match EI = {fmt(EI)} N·m².",\r
                               "Give either E and I, or EI, or make them consistent.", "inconsistent_EI")\r
        else:\r
            EI = E * I\r
        yt = cv.section(s.y_top) if s.y_top is not None else None\r
        yb = cv.section(s.y_bottom) if s.y_bottom is not None else yt\r
        secs.append(dict(id=k, a=a, b=b, E=E, I=I, EI=EI, yt=yt, yb=yb))\r
    secs.sort(key=lambda d: d["a"])\r
    if abs(secs[0]["a"]) > tol or abs(secs[-1]["b"] - Ltot) > tol or any(\r
            abs(secs[i]["b"] - secs[i + 1]["a"]) > tol for i in range(len(secs) - 1)):\r
        raise FEMError(\r
            "Beam sections must cover the beam from 0 to L with no gaps or overlaps.",\r
            "Make the first section start at 0, each section start where the previous one ends, "\r
            "and the last section end at the beam length.", "bad_section")\r
    stress_ok = all(s["I"] is not None and s["yt"] is not None for s in secs)\r
    if not stress_ok:\r
        warnings.append("Bending stress needs I and y_top (and y_bottom if unsymmetric) for every section; "\r
                        "it is not reported.")\r
\r
    # ------------------------------------------------------------ loads\r
    pls = [(cv.length(p.x), cv.force(p.P)) for p in req.point_loads]\r
    pms = [(cv.length(m.x), cv.moment(m.M)) for m in req.point_moments]\r
    dls = [(cv.length(d.x_start), cv.length(d.x_end), cv.dist_load(d.w), cv.dist_load(d.w), "UDL") for d in req.udls]\r
    dls += [(cv.length(d.x_start), cv.length(d.x_end), cv.dist_load(d.w_start), cv.dist_load(d.w_end), "UVL")\r
            for d in req.uvls]\r
    for x, _ in pls:\r
        check_x(x, "A point load")\r
    for x, _ in pms:\r
        check_x(x, "A point moment")\r
    for a, b, _, _, kind in dls:\r
        check_x(a, f"A {kind} start")\r
        check_x(b, f"A {kind} end")\r
    sups = []\r
    for s in req.supports:\r
        x = cv.length(s.x)\r
        check_x(x, f"A '{s.type}' support")\r
        sups.append((x, s))\r
\r
    # ------------------------------------------------------------ nodes and elements\r
    pts = [0.0, Ltot] + [s["a"] for s in secs] + [s["b"] for s in secs]\r
    pts += [x for x, _ in pls] + [x for x, _ in pms] + [x for x, _ in sups]\r
    for a, b, *_ in dls:\r
        pts += [a, b]\r
    xs = merge_points(pts, tol)\r
    nn, ne = len(xs), len(xs) - 1\r
    labels = []\r
    for i in range(nn):\r
        labels += [f"v{i + 1}", f"θ{i + 1}"]\r
\r
    elems = []\r
    for e in range(ne):\r
        xa, xb = xs[e], xs[e + 1]\r
        L = xb - xa\r
        mid = 0.5 * (xa + xb)\r
        sec = next(s for s in secs if s["a"] - tol <= mid <= s["b"] + tol)\r
        wa = wb = 0.0\r
        for a, b, w1, w2, _ in dls:\r
            if a <= xa + tol and b >= xb - tol:\r
                wa += w1 + (w2 - w1) * (xa - a) / (b - a)\r
                wb += w1 + (w2 - w1) * (xb - a) / (b - a)\r
        ke = beam_k(sec["EI"], L)\r
        feq = beam_feq(wa, wb, L)\r
        elems.append(dict(id=e + 1, n=(e, e + 1), dofs=[2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3], xa=xa, xb=xb,\r
                          L=L, sec=sec, EI=sec["EI"], wa=wa, wb=wb, ke=ke, feq=feq))\r
\r
    # ------------------------------------------------------------ assembly\r
    ndof = 2 * nn\r
    K = np.zeros((ndof, ndof))\r
    F_node = np.zeros(ndof)\r
    F_eq = np.zeros(ndof)\r
    for el in elems:\r
        assemble(K, el["ke"], el["dofs"])\r
        assemble_vector(F_eq, el["feq"], el["dofs"])\r
    for x, P in pls:\r
        F_node[2 * node_at(xs, x)] += P\r
    for x, M in pms:\r
        F_node[2 * node_at(xs, x) + 1] += M\r
    F = F_node + F_eq\r
\r
    # ------------------------------------------------------------ supports\r
    presc: Dict[int, float] = {}\r
    springs = []\r
    sup_by_node = {}\r
    K_springs = np.zeros(ndof)\r
    for x, s in sups:\r
        i = node_at(xs, x)\r
        if i in sup_by_node:\r
            raise FEMError(f"Two supports are defined at node {i + 1} (x = {fmt(cv.o_length(xs[i]))} {cv.u_length}).",\r
                           "Keep one support per position.", "duplicate_support")\r
        sup_by_node[i] = s\r
        if s.type == "fixed":\r
            presc[2 * i] = cv.disp(s.settlement)\r
            presc[2 * i + 1] = s.rotation\r
        elif s.type in ("pinned", "roller", "settlement"):\r
            presc[2 * i] = cv.disp(s.settlement)\r
        else:\r
            kv = cv.spring_trans(s.k_v or 0.0)\r
            kt = cv.spring_rot(s.k_theta or 0.0)\r
            K_springs[2 * i] += kv\r
            K_springs[2 * i + 1] += kt\r
            springs.append(dict(node=i, kv=kv, kt=kt))\r
    K_total = K + np.diag(K_springs)\r
    if not presc:\r
        if not springs:\r
            raise FEMError("No supports were given.", "Add supports.", "unstable")\r
        # springs alone may hold the beam; solve_system needs at least one prescribed DOF, so solve directly.\r
    if presc:\r
        sol = solve_system(K_total, F, presc, labels, opt.bc_method, opt.penalty_factor, warnings)\r
    else:\r
        sol = _solve_springs_only(K_total, F, labels, warnings)\r
    u = sol.u\r
\r
    # ------------------------------------------------------------ element recovery\r
    npts = opt.points_per_element\r
    P = {k: [] for k in ("x", "v", "theta", "V", "M", "st", "sb", "et", "eb")}\r
    strain_ok = stress_ok and all(s["E"] is not None for s in secs)\r
    contour_el = []\r
    el_out = []\r
    mismatch_v = mismatch_t = 0.0  # |v(L) − v_j|, |θ(L) − θ_j| from integrating M/EI along each element\r
    vmax_span = tmax_span = 0.0\r
    ext = {k: [] for k in ("v", "theta", "M", "V", "st", "sb")}  # (value, x) candidates\r
    for el in elems:\r
        L = el["L"]\r
        qv = u[el["dofs"]]\r
        f = el["ke"] @ qv - el["feq"]\r
        W = Poly([el["wa"], (el["wb"] - el["wa"]) / L])\r
        Vp = f[0] + W.integ(lbnd=0)\r
        Mp = -f[1] + Vp.integ(lbnd=0)\r
        Tp = qv[1] + Mp.integ(lbnd=0) / el["EI"]\r
        vp = qv[0] + Tp.integ(lbnd=0)\r
        mismatch_v = max(mismatch_v, abs(vp(L) - qv[2]))\r
        mismatch_t = max(mismatch_t, abs(Tp(L) - qv[3]))\r
        s = np.linspace(0.0, L, npts)\r
        x = el["xa"] + s\r
        vmax_span = max(vmax_span, float(np.max(np.abs(vp(s)))))\r
        tmax_span = max(tmax_span, float(np.max(np.abs(Tp(s)))))\r
        P["x"] += list(cv.o_length(x))\r
        P["v"] += list(cv.o_disp(vp(s)))\r
        P["theta"] += list(Tp(s))\r
        P["V"] += list(cv.o_force(Vp(s)))\r
        P["M"] += list(cv.o_moment(Mp(s)))\r
        sec = el["sec"]\r
        for key, poly in (("v", vp), ("theta", Tp), ("M", Mp), ("V", Vp)):\r
            ss = _extreme_points(poly, L, s)\r
            ext[key] += [(float(poly(t)), el["xa"] + t) for t in ss]\r
        res = dict(f=f, q=qv, V1=f[0], M1=-f[1], V2=-f[2], M2=f[3])\r
        if stress_ok:\r
            st = -Mp(s) * sec["yt"] / sec["I"]\r
            sb = Mp(s) * sec["yb"] / sec["I"]\r
            P["st"] += list(cv.o_stress(st))\r
            P["sb"] += list(cv.o_stress(sb))\r
            if strain_ok:\r
                P["et"] += list(st / sec["E"])\r
                P["eb"] += list(sb / sec["E"])\r
            ssm = _extreme_points(Mp, L, s)\r
            ext["st"] += [(float(-Mp(t) * sec["yt"] / sec["I"]), el["xa"] + t) for t in ssm]\r
            ext["sb"] += [(float(Mp(t) * sec["yb"] / sec["I"]), el["xa"] + t) for t in ssm]\r
            contour_el.append({"element": el["id"], "x": cv.o_length(x), "values": cv.o_stress(st),\r
                               "min": cv.o_stress(float(st.min())), "max": cv.o_stress(float(st.max()))})\r
        else:\r
            Ms = Mp(s)\r
            contour_el.append({"element": el["id"], "x": cv.o_length(x), "values": cv.o_moment(Ms),\r
                               "min": cv.o_moment(float(Ms.min())), "max": cv.o_moment(float(Ms.max()))})\r
        el["res"] = res\r
        item = {\r
            "id": el["id"], "nodes": [el["n"][0] + 1, el["n"][1] + 1], "section": sec["id"],\r
            "x_start": cv.o_length(el["xa"]), "x_end": cv.o_length(el["xb"]), "length": cv.o_length(L),\r
            "EI": cv.o_rigidity(el["EI"]), "EI_unit": f"{cv.u_force}·{cv.u_length}²",\r
            "w_start": cv.o_dist_load(el["wa"]), "w_end": cv.o_dist_load(el["wb"]),\r
            "w_unit": f"{cv.u_force}/{cv.u_length}",\r
            "end_forces": {"V_i": cv.o_force(f[0]), "M_i": cv.o_moment(f[1]),\r
                           "V_j": cv.o_force(f[2]), "M_j": cv.o_moment(f[3])},\r
            "shear_start": cv.o_force(res["V1"]), "shear_end": cv.o_force(res["V2"]),\r
            "moment_start": cv.o_moment(res["M1"]), "moment_end": cv.o_moment(res["M2"]),\r
        }\r
        if stress_ok:\r
            item["stress_top_start"] = cv.o_stress(-res["M1"] * sec["yt"] / sec["I"])\r
            item["stress_top_end"] = cv.o_stress(-res["M2"] * sec["yt"] / sec["I"])\r
            item["stress_bottom_start"] = cv.o_stress(res["M1"] * sec["yb"] / sec["I"])\r
            item["stress_bottom_end"] = cv.o_stress(res["M2"] * sec["yb"] / sec["I"])\r
        el_out.append(item)\r
    # relative to the largest deflection / slope anywhere on the span (nodal values can all be zero)\r
    compat = max(mismatch_v / vmax_span if vmax_span > 0 else 0.0,\r
                 mismatch_t / tmax_span if tmax_span > 0 else 0.0)\r
    if compat > 1e-6:\r
        warnings.append(f"Element end compatibility mismatch {compat:.2e} (relative); check the model.")\r
\r
    # ------------------------------------------------------------ reactions\r
    reactions = []\r
    Ry_total = 0.0\r
    Mo_total = 0.0\r
    for i, s in sorted(sup_by_node.items()):\r
        if s.type == "spring":\r
            continue\r
        Rv = float(sol.R[2 * i])\r
        Ry_total += Rv\r
        Mo_total += Rv * xs[i]\r
        reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": s.type, "component": "Ry",\r
                          "value": cv.o_force(Rv), "unit": cv.u_force})\r
        if s.type == "fixed":\r
            Rm = float(sol.R[2 * i + 1])\r
            Mo_total += Rm\r
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": s.type, "component": "M",\r
                              "value": cv.o_moment(Rm), "unit": cv.u_moment})\r
    for sp in springs:\r
        i = sp["node"]\r
        if sp["kv"] > 0:\r
            Rv = -sp["kv"] * u[2 * i]\r
            Ry_total += Rv\r
            Mo_total += Rv * xs[i]\r
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": "spring", "component": "Ry",\r
                              "value": cv.o_force(Rv), "unit": cv.u_force})\r
        if sp["kt"] > 0:\r
            Rm = -sp["kt"] * u[2 * i + 1]\r
            Mo_total += Rm\r
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": "spring", "component": "M",\r
                              "value": cv.o_moment(Rm), "unit": cv.u_moment})\r
\r
    # ------------------------------------------------------------ equilibrium (actual loads, not equivalents)\r
    Fy_app = sum(P_ for _, P_ in pls)\r
    Mo_app = sum(P_ * x for x, P_ in pls) + sum(M for _, M in pms)\r
    for a, b, w1, w2, _ in dls:\r
        span = b - a\r
        wl = Poly([w1, (w2 - w1) / span])  # w(t), t measured from the load start\r
        Fy_app += float(wl.integ(lbnd=0)(span))\r
        Mo_app += float((wl * Poly([a, 1.0])).integ(lbnd=0)(span))\r
    ref_F = sum(abs(P_) for _, P_ in pls) + sum(abs(w1 + w2) / 2 * (b - a) for a, b, w1, w2, _ in dls) \\\r
        + sum(abs(float(sol.R[d])) for d in sol.fixed if d % 2 == 0) \\\r
        + sum(abs(sp["kv"] * u[2 * sp["node"]]) for sp in springs)\r
    ref_M = ref_F * Ltot + sum(abs(M) for _, M in pms) + sum(abs(float(sol.R[d])) for d in sol.fixed if d % 2 == 1) \\\r
        + sum(abs(sp["kt"] * u[2 * sp["node"] + 1]) for sp in springs)\r
    eq_f = equilibrium_entry("ΣFy = 0", Fy_app, Ry_total, cv.o_force, ref_F)\r
    eq_m = equilibrium_entry("ΣM about x = 0 (CCW +)", Mo_app, Mo_total, cv.o_moment, ref_M)\r
    max_rel = max(eq_f["relative_residual"], eq_m["relative_residual"])\r
    checks = {"equilibrium": [eq_f, eq_m], "max_relative_residual": max_rel,\r
              "free_dof_relative_residual": sol.free_residual,\r
              "element_compatibility_relative": compat, "passed": max_rel < 1e-6 and compat < 1e-6}\r
    if max_rel >= 1e-6:\r
        warnings.append(f"Equilibrium residual is large (relative {max_rel:.2e}).")\r
\r
    # ------------------------------------------------------------ summary\r
    def pick(key, fn):\r
        val, x = fn(ext[key], key=lambda t: t[0]) if fn is not None else max(ext[key], key=lambda t: abs(t[0]))\r
        return val, x\r
\r
    v_val, v_x = pick("v", None)\r
    t_val, t_x = pick("theta", None)\r
    Mp_val, Mp_x = pick("M", max)\r
    Mn_val, Mn_x = pick("M", min)\r
    V_val, V_x = pick("V", None)\r
    summary = {\r
        "max_deflection": {"value": cv.o_disp(v_val), "unit": cv.u_disp, "x": cv.o_length(v_x)},\r
        "max_slope": {"value": t_val, "unit": "rad", "x": cv.o_length(t_x)},\r
        "max_sagging_moment": {"value": cv.o_moment(max(Mp_val, 0.0)), "unit": cv.u_moment, "x": cv.o_length(Mp_x)},\r
        "max_hogging_moment": {"value": cv.o_moment(min(Mn_val, 0.0)), "unit": cv.u_moment, "x": cv.o_length(Mn_x)},\r
        "max_abs_moment": {"value": cv.o_moment(Mp_val if abs(Mp_val) >= abs(Mn_val) else Mn_val), "unit": cv.u_moment,\r
                           "x": cv.o_length(Mp_x if abs(Mp_val) >= abs(Mn_val) else Mn_x)},\r
        "max_shear": {"value": cv.o_force(V_val), "unit": cv.u_force, "x": cv.o_length(V_x)},\r
        "length": {"value": cv.o_length(Ltot), "unit": cv.u_length},\r
        "n_nodes": nn, "n_elements": ne,\r
    }\r
    if stress_ok:\r
        st_max = max(ext["st"] + ext["sb"], key=lambda t: t[0])\r
        st_min = min(ext["st"] + ext["sb"], key=lambda t: t[0])\r
        summary["max_tensile_bending_stress"] = {"value": cv.o_stress(max(st_max[0], 0.0)), "unit": cv.u_stress,\r
                                                 "x": cv.o_length(st_max[1])}\r
        summary["max_compressive_bending_stress"] = {"value": cv.o_stress(min(st_min[0], 0.0)), "unit": cv.u_stress,\r
                                                     "x": cv.o_length(st_min[1])}\r
\r
    nodes_out = [{"id": i + 1, "x": cv.o_length(xs[i]), "v": cv.o_disp(u[2 * i]), "theta": u[2 * i + 1],\r
                  "restrained_v": (2 * i) in presc, "restrained_theta": (2 * i + 1) in presc} for i in range(nn)]\r
\r
    plots = {\r
        "deflection": {"x": P["x"], "y": P["v"], "x_label": "x", "x_unit": cv.u_length,\r
                       "y_label": "Deflection v", "y_unit": cv.u_disp},\r
        "slope": {"x": P["x"], "y": P["theta"], "x_label": "x", "x_unit": cv.u_length,\r
                  "y_label": "Slope θ", "y_unit": "rad"},\r
        "shear_force": {"x": P["x"], "y": P["V"], "x_label": "x", "x_unit": cv.u_length,\r
                        "y_label": "Shear force V", "y_unit": cv.u_force},\r
        "bending_moment": {"x": P["x"], "y": P["M"], "x_label": "x", "x_unit": cv.u_length,\r
                           "y_label": "Bending moment M (sagging +)", "y_unit": cv.u_moment},\r
    }\r
    if stress_ok:\r
        plots["bending_stress_top"] = {"x": P["x"], "y": P["st"], "x_label": "x", "x_unit": cv.u_length,\r
                                       "y_label": "Bending stress, top fibre", "y_unit": cv.u_stress}\r
        plots["bending_stress_bottom"] = {"x": P["x"], "y": P["sb"], "x_label": "x", "x_unit": cv.u_length,\r
                                          "y_label": "Bending stress, bottom fibre", "y_unit": cv.u_stress}\r
        if strain_ok:\r
            plots["bending_strain_top"] = {"x": P["x"], "y": P["et"], "x_label": "x", "x_unit": cv.u_length,\r
                                           "y_label": "Bending strain, top fibre", "y_unit": "-"}\r
            plots["bending_strain_bottom"] = {"x": P["x"], "y": P["eb"], "x_label": "x", "x_unit": cv.u_length,\r
                                              "y_label": "Bending strain, bottom fibre", "y_unit": "-"}\r
        allv = P["st"] + P["sb"]\r
        contour = {"quantity": "bending stress, top fibre (σ = −M·y/I)", "unit": cv.u_stress, "elements": contour_el,\r
                   "min": min(P["st"]), "max": max(P["st"]), "overall_min": min(allv), "overall_max": max(allv)}\r
    else:\r
        contour = {"quantity": "bending moment", "unit": cv.u_moment, "elements": contour_el,\r
                   "min": min(P["M"]), "max": max(P["M"])}\r
\r
    _beam_steps(steps, cv, secs, xs, elems, pls, pms, dls, K, K_springs, F, F_node, F_eq, sol, labels,\r
                sup_by_node, springs, reactions, eq_f, eq_m, Ltot, stress_ok)\r
\r
    return to_json({\r
        "problem": "beam", "units": cv.labels(), "summary": summary, "nodes": nodes_out, "elements": el_out,\r
        "reactions": reactions, "steps": steps.items, "plots": plots, "contour": contour, "checks": checks,\r
        "warnings": warnings,\r
    })\r
\r
\r
def _solve_springs_only(K, F, labels, warnings):\r
    """Beam held only by springs: no prescribed DOFs, solve the full system."""\r
    from ..core.fem import LinearSolution, check_stability\r
    check_stability(K, labels, warnings)\r
    try:\r
        u = np.linalg.solve(K, F)\r
    except np.linalg.LinAlgError as exc:\r
        raise FEMError("The stiffness matrix is singular.", "Add supports.", "singular") from exc\r
    return LinearSolution(u=u, R=np.zeros_like(F), free=list(range(len(F))), fixed=[], method="none",\r
                          reduced_K=K, reduced_F=F, reduced_labels=list(labels))\r
\r
\r
def _beam_steps(steps, cv, secs, xs, elems, pls, pms, dls, K, K_springs, F, F_node, F_eq, sol, labels,\r
                sup_by_node, springs, reactions, eq_f, eq_m, Ltot, stress_ok):\r
    nn = len(xs)\r
    sec_rows = [[s["id"], fmt(s["a"]), fmt(s["b"]), fmt(s["E"]) if s["E"] else "-", fmt(s["I"]) if s["I"] else "-",\r
                 fmt(s["EI"]), fmt(s["yt"]) if s["yt"] else "-", fmt(s["yb"]) if s["yb"] else "-"] for s in secs]\r
    load_rows = [["point load", fmt(x), f"{fmt(P)} N"] for x, P in pls]\r
    load_rows += [["point moment", fmt(x), f"{fmt(M)} N·m"] for x, M in pms]\r
    load_rows += [[kind, f"{fmt(a)} → {fmt(b)}", f"{fmt(w1)} → {fmt(w2)} N/m"] for a, b, w1, w2, kind in dls]\r
    sup_rows = []\r
    for i, s in sorted(sup_by_node.items()):\r
        if s.type == "fixed":\r
            cond = f"v = {fmt(cv.disp(s.settlement))} m, θ = {fmt(s.rotation)} rad"\r
        elif s.type == "spring":\r
            cond = f"k_v = {fmt(cv.spring_trans(s.k_v or 0))} N/m, k_θ = {fmt(cv.spring_rot(s.k_theta or 0))} N·m/rad"\r
        else:\r
            cond = f"v = {fmt(cv.disp(s.settlement))} m"\r
        sup_rows.append([i + 1, fmt(xs[i]), s.type, cond])\r
    steps.add(STEP_TITLES[0], text=[\r
        "All calculations are in SI units: N, m, Pa. Upward forces/deflections and counter-clockwise moments/rotations are positive.",\r
        f"Beam length L = {fmt(Ltot)} m, discretised into {len(elems)} element(s) and {nn} node(s).",\r
        "A node is created automatically at each support, point load, point moment, section change and distributed-load start/end.",\r
        "Pinned and roller supports both restrain only v here (the beam element has no axial DOF).",\r
    ], tables=[\r
        table("Sections", ["Section", "x start (m)", "x end (m)", "E (Pa)", "I (m⁴)", "EI (N·m²)", "y top (m)", "y bottom (m)"], sec_rows),\r
        table("Nodes", ["Node", "x (m)"], [[i + 1, fmt(x)] for i, x in enumerate(xs)]),\r
        table("Loads", ["Type", "Position (m)", "Value"], load_rows),\r
        table("Supports", ["Node", "x (m)", "Type", "Condition"], sup_rows),\r
    ])\r
    steps.add(STEP_TITLES[1], tables=[table(\r
        "Connectivity", ["Element", "Node i", "Node j", "DOFs", "L (m)", "EI (N·m²)", "w start (N/m)", "w end (N/m)"],\r
        [[el["id"], el["n"][0] + 1, el["n"][1] + 1, ", ".join(labels[d] for d in el["dofs"]), fmt(el["L"]),\r
          fmt(el["EI"]), fmt(el["wa"]), fmt(el["wb"])] for el in elems])])\r
    eqs, mats = [], []\r
    for el in elems:\r
        L, EI = el["L"], el["EI"]\r
        lab = [labels[d] for d in el["dofs"]]\r
        eqs.append(f"Element {el['id']}: L = {fmt(L)} m, EI/L³ = {fmt(EI)} / {fmt(L)}³ = {fmt(EI / L ** 3)} N/m; "\r
                   f"6L = {fmt(6 * L)}, 4L² = {fmt(4 * L ** 2)}, 2L² = {fmt(2 * L ** 2)}")\r
        mats.append(matrix_block(f"k{el['id']}", el["ke"], lab, lab, "N/m, N/rad, N·m/rad"))\r
        if el["wa"] != 0 or el["wb"] != 0:\r
            fe = el["feq"]\r
            eqs.append(f"Element {el['id']} distributed load w = {fmt(el['wa'])} → {fmt(el['wb'])} N/m: "\r
                       f"f_eq = [L(7wi+3wj)/20, L²(3wi+2wj)/60, L(3wi+7wj)/20, −L²(2wi+3wj)/60] = "\r
                       f"[{fmt(fe[0])} N, {fmt(fe[1])} N·m, {fmt(fe[2])} N, {fmt(fe[3])} N·m]")\r
    steps.add(STEP_TITLES[2], text=["k = (EI/L³)[[12, 6L, −12, 6L], [6L, 4L², −6L, 2L²], [−12, −6L, 12, −6L], [6L, 2L², −6L, 4L²]]"],\r
              equations=eqs, matrices=mats)\r
    txt = ["Element matrices are added at their DOFs. {F} = nodal loads + consistent nodal loads of UDL/UVL."]\r
    mats = [matrix_block("K", K, labels, labels, "N/m, N/rad, N·m/rad")]\r
    if np.any(K_springs):\r
        txt.append("Spring stiffnesses are added to the diagonal: " + ", ".join(\r
            f"{labels[d]} += {fmt(K_springs[d])}" for d in np.nonzero(K_springs)[0]))\r
        mats.append(matrix_block("K_with_springs", K + np.diag(K_springs), labels, labels, "N/m, N/rad, N·m/rad"))\r
    mats += [matrix_block("F_nodal", F_node, labels, unit="N, N·m", vector=True),\r
             matrix_block("F_equivalent", F_eq, labels, unit="N, N·m", vector=True),\r
             matrix_block("F", F, labels, unit="N, N·m", vector=True)]\r
    steps.add(STEP_TITLES[3], text=txt, matrices=mats)\r
    bc = [f"{labels[d]} = {fmt(_presc(d, sup_by_node, cv))}" for d in sol.fixed]\r
    steps.add(STEP_TITLES[4], text=(bc_method_text(sol.method, sol.penalty_C) if sol.method != "none"\r
                                    else ["Supported by springs only; no DOF is prescribed."]) + bc)\r
    if sol.reduced_K.size:\r
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[\r
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels),\r
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, vector=True)])\r
    else:\r
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])\r
    steps.add(STEP_TITLES[6], tables=[table(\r
        "Nodal displacements", ["Node", "x (m)", "v (m)", f"v ({cv.u_disp})", "θ (rad)"],\r
        [[i + 1, fmt(xs[i]), fmt(sol.u[2 * i]), fmt(cv.o_disp(sol.u[2 * i])), fmt(sol.u[2 * i + 1])] for i in range(nn)])])\r
    eqs, rows = [], []\r
    for el in elems:\r
        r = el["res"]\r
        f, q, feq = r["f"], r["q"], el["feq"]\r
        kq = el["ke"] @ q\r
        eqs.append(f"Element {el['id']}: {{f}} = [k]{{q}} − {{f_eq}} = [{', '.join(fmt(v) for v in kq)}] − "\r
                   f"[{', '.join(fmt(v) for v in feq)}] = [{', '.join(fmt(v) for v in f)}]  (N, N·m)")\r
        eqs.append(f"  Shear V(start) = f1 = {fmt(r['V1'])} N, V(end) = −f3 = {fmt(r['V2'])} N; "\r
                   f"moment M(start) = −f2 = {fmt(r['M1'])} N·m, M(end) = f4 = {fmt(r['M2'])} N·m")\r
        row = [el["id"], fmt(cv.o_force(r["V1"])), fmt(cv.o_force(r["V2"])), fmt(cv.o_moment(r["M1"])), fmt(cv.o_moment(r["M2"]))]\r
        if stress_ok:\r
            sec = el["sec"]\r
            eqs.append(f"  σ = −M·y/I: top fibre (y = {fmt(sec['yt'])} m) at start {fmt(-r['M1'] * sec['yt'] / sec['I'])} Pa, "\r
                       f"at end {fmt(-r['M2'] * sec['yt'] / sec['I'])} Pa")\r
        rows.append(row)\r
    steps.add(STEP_TITLES[7], text=[\r
        "Inside each element: V(s) = f1 + ∫w ds, M(s) = −f2 + ∫V ds (sagging +), θ(s) = θi + ∫M/EI ds, v(s) = vi + ∫θ ds.",\r
        "These include the distributed load acting inside the element, so diagrams between nodes are exact.",\r
    ], equations=eqs, tables=[table("Element end actions", ["Element", f"V start ({cv.u_force})", f"V end ({cv.u_force})",\r
                                                             f"M start ({cv.u_moment})", f"M end ({cv.u_moment})"], rows)])\r
    eqs = []\r
    for r in reactions:\r
        eqs.append(f"Node {r['node']} ({r['support']}): {r['component']} = {fmt(r['value'])} {r['unit']}")\r
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at restrained DOFs; spring reaction = −k × displacement."],\r
              equations=eqs)\r
    steps.add(STEP_TITLES[9], equations=[\r
        f"ΣFy: applied {fmt(eq_f['applied'])} + reactions {fmt(eq_f['reactions'])} = {fmt(eq_f['residual'])} {cv.u_force}",\r
        f"ΣM about x = 0: applied {fmt(eq_m['applied'])} + reactions {fmt(eq_m['reactions'])} = {fmt(eq_m['residual'])} {cv.u_moment}",\r
        f"Relative residuals: {eq_f['relative_residual']:.3e}, {eq_m['relative_residual']:.3e}",\r
    ])\r
\r
\r
def _presc(d, sup_by_node, cv):\r
    s = sup_by_node[d // 2]\r
    if d % 2 == 0:\r
        return cv.disp(s.settlement)\r
    return s.rotation\r
`,"../../../fem_studio/app/solvers/truss.py":`"""2D truss: 2-node bar element, DOFs (ux, uy) per node.\r
\r
l = (x2 − x1)/L, m = (y2 − y1)/L\r
k = (AE/L) [[l², lm, −l², −lm], [lm, m², −lm, −m²], [−l², −lm, l², lm], [−lm, −m², lm, m²]]\r
Thermal load  f_T = E A α ΔT [−l, −m, l, m]\r
Member force  N = (AE/L)[−l, −m, l, m]{d} − E A α ΔT   (tension +)\r
\r
Inclined roller at a node: the node's DOFs are rotated to (t, n), along and\r
normal to the rolling surface, with [T] = [[c, s], [−s, c]]. The system\r
[T][K][T]ᵀ{u'} = [T]{F} is solved with u'_n = 0, then {u} = [T]ᵀ{u'}.\r
"""\r
\r
from __future__ import annotations\r
\r
import math\r
from typing import Dict, List\r
\r
import numpy as np\r
\r
from ..core.fem import assemble, assemble_vector, equilibrium_entry, solve_system, to_json\r
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table\r
from ..errors import FEMError\r
from ..schemas import TrussRequest\r
from ..units import AREA, AREA_LABEL, Converter\r
\r
\r
def truss_k(E: float, A: float, L: float, l: float, m: float) -> np.ndarray:\r
    return E * A / L * np.array([\r
        [l * l, l * m, -l * l, -l * m],\r
        [l * m, m * m, -l * m, -m * m],\r
        [-l * l, -l * m, l * l, l * m],\r
        [-l * m, -m * m, l * m, m * m],\r
    ])\r
\r
\r
def solve(req: TrussRequest) -> dict:\r
    cv = Converter(req.units, req.output_units)\r
    warnings: List[str] = []\r
    steps = StepLog()\r
    opt = req.options\r
\r
    # ------------------------------------------------------------ nodes\r
    idx: Dict[int, int] = {}\r
    coords = []\r
    for n in req.nodes:\r
        if n.id in idx:\r
            raise FEMError(f"Node id {n.id} is used twice.", "Give every node a unique id.", "duplicate_node")\r
        idx[n.id] = len(coords)\r
        coords.append((cv.length(n.x), cv.length(n.y)))\r
    coords = np.array(coords)\r
    ids = [n.id for n in req.nodes]\r
    nn = len(ids)\r
    span = float(np.max(np.ptp(coords, axis=0))) if nn > 1 else 0.0\r
    if span == 0.0:\r
        raise FEMError("All nodes are at the same point.", "Give the nodes distinct coordinates.", "zero_length")\r
    for a in range(nn):\r
        for b in range(a + 1, nn):\r
            if np.hypot(*(coords[a] - coords[b])) <= 1e-9 * span:\r
                raise FEMError(f"Nodes {ids[a]} and {ids[b]} have the same coordinates.",\r
                               "Merge them into one node or correct the coordinates.", "duplicate_node")\r
    labels = []\r
    for nid in ids:\r
        labels += [f"u{nid}x", f"u{nid}y"]\r
\r
    def node_index(nid: int, what: str) -> int:\r
        if nid not in idx:\r
            raise FEMError(f"{what} refers to node {nid}, which does not exist.",\r
                           "Use one of the defined node ids: " + ", ".join(map(str, ids)) + ".", "unknown_node")\r
        return idx[nid]\r
\r
    # ------------------------------------------------------------ members\r
    mems = []\r
    used_ids = set()\r
    pairs = set()\r
    for k, mb in enumerate(req.members, 1):\r
        mid = mb.id if mb.id is not None else k\r
        if mid in used_ids:\r
            raise FEMError(f"Member id {mid} is used twice.", "Give every member a unique id.", "duplicate_member")\r
        used_ids.add(mid)\r
        i = node_index(mb.start, f"Member {mid}")\r
        j = node_index(mb.end, f"Member {mid}")\r
        if i == j:\r
            raise FEMError(f"Member {mid} starts and ends at node {mb.start} (zero length).",\r
                           "Connect the member to two different nodes.", "zero_length")\r
        dx, dy = coords[j] - coords[i]\r
        L = float(np.hypot(dx, dy))\r
        if L <= 1e-9 * span:\r
            raise FEMError(f"Member {mid} has zero length.", "Check its node coordinates.", "zero_length")\r
        key = (min(i, j), max(i, j))\r
        if key in pairs:\r
            warnings.append(f"Member {mid} duplicates another member between nodes {mb.start} and {mb.end}; both are included.")\r
        pairs.add(key)\r
        l, m = dx / L, dy / L\r
        E, A = cv.modulus(mb.E), cv.area(mb.A)\r
        ke = truss_k(E, A, L, l, m)\r
        th = E * A * mb.alpha * mb.delta_T\r
        fT = th * np.array([-l, -m, l, m])\r
        mems.append(dict(id=mid, i=i, j=j, L=L, l=l, m=m, E=E, A=A, alpha=mb.alpha, dT=mb.delta_T,\r
                         ke=ke, fT=fT, dofs=[2 * i, 2 * i + 1, 2 * j, 2 * j + 1]))\r
\r
    # ------------------------------------------------------------ supports\r
    presc: Dict[int, float] = {}\r
    sup_by_node = {}\r
    incl = {}\r
    for s in req.supports:\r
        i = node_index(s.node, "A support")\r
        if i in sup_by_node:\r
            raise FEMError(f"Two supports are defined at node {s.node}.", "Keep one support per node.", "duplicate_support")\r
        sup_by_node[i] = s\r
        if s.type == "pin":\r
            presc[2 * i] = cv.disp(s.ux or 0.0)\r
            presc[2 * i + 1] = cv.disp(s.uy or 0.0)\r
        elif s.type == "roller_x":\r
            presc[2 * i + 1] = cv.disp(s.uy or 0.0)\r
        elif s.type == "roller_y":\r
            presc[2 * i] = cv.disp(s.ux or 0.0)\r
        elif s.type == "displacement":\r
            if s.ux is not None:\r
                presc[2 * i] = cv.disp(s.ux)\r
            if s.uy is not None:\r
                presc[2 * i + 1] = cv.disp(s.uy)\r
        else:\r
            th = math.radians(s.angle_deg)\r
            incl[i] = (math.cos(th), math.sin(th), s.angle_deg)\r
            presc[2 * i + 1] = 0.0  # local normal DOF\r
\r
    connected = set()\r
    for mb in mems:\r
        connected.update((mb["i"], mb["j"]))\r
    for i in range(nn):\r
        if i not in connected:\r
            s = sup_by_node.get(i)\r
            if s is not None and (2 * i in presc and 2 * i + 1 in presc) and i not in incl:\r
                warnings.append(f"Node {ids[i]} is not connected to any member.")\r
            else:\r
                raise FEMError(f"Node {ids[i]} is not connected to any member, so nothing holds it.",\r
                               "Connect it with a member or delete the node.", "unconnected_node")\r
\r
    # ------------------------------------------------------------ assembly\r
    ndof = 2 * nn\r
    K = np.zeros((ndof, ndof))\r
    F_node = np.zeros(ndof)\r
    F_T = np.zeros(ndof)\r
    for mb in mems:\r
        assemble(K, mb["ke"], mb["dofs"])\r
        assemble_vector(F_T, mb["fT"], mb["dofs"])\r
    for ld in req.loads:\r
        i = node_index(ld.node, "A load")\r
        F_node[2 * i] += cv.force(ld.Fx)\r
        F_node[2 * i + 1] += cv.force(ld.Fy)\r
    F = F_node + F_T\r
\r
    # ------------------------------------------------------------ transformation for inclined rollers\r
    T = np.eye(ndof)\r
    lab_solve = list(labels)\r
    for i, (c, s, _) in incl.items():\r
        T[2 * i:2 * i + 2, 2 * i:2 * i + 2] = [[c, s], [-s, c]]\r
        lab_solve[2 * i] = f"u{ids[i]}t"\r
        lab_solve[2 * i + 1] = f"u{ids[i]}n"\r
    Ks = T @ K @ T.T\r
    Fs = T @ F\r
\r
    sol = solve_system(Ks, Fs, presc, lab_solve, opt.bc_method, opt.penalty_factor, warnings)\r
    u = T.T @ sol.u\r
    R_glob = T.T @ sol.R  # reactions in global x, y\r
\r
    # ------------------------------------------------------------ member results\r
    Fref = max(float(np.max(np.abs(F_node))), 1e-30)\r
    res = []\r
    for mb in mems:\r
        d = u[mb["dofs"]]\r
        f = mb["ke"] @ d - mb["fT"]\r
        N = f[2] * mb["l"] + f[3] * mb["m"]\r
        elong = mb["l"] * (d[2] - d[0]) + mb["m"] * (d[3] - d[1])\r
        res.append(dict(N=N, f=f, d=d, elong=elong, strain=elong / mb["L"]))\r
    Nmax = max(abs(r["N"]) for r in res)\r
    ztol = 1e-9 * max(Nmax, Fref, 1.0)\r
    el_out = []\r
    contour_el = []\r
    for mb, r in zip(mems, res):\r
        N = 0.0 if abs(r["N"]) < ztol else r["N"]\r
        r["N"] = N\r
        sig = N / mb["A"]\r
        label = "zero-force" if N == 0.0 else ("tension" if N > 0 else "compression")\r
        r["label"] = label\r
        xi, yi = coords[mb["i"]]\r
        xj, yj = coords[mb["j"]]\r
        el_out.append({\r
            "id": mb["id"], "nodes": [ids[mb["i"]], ids[mb["j"]]], "length": cv.o_length(mb["L"]),\r
            "l": mb["l"], "m": mb["m"], "angle_deg": math.degrees(math.atan2(mb["m"], mb["l"])),\r
            "E": cv.o_stress(mb["E"]), "area": mb["A"] / AREA[req.units.area], "area_unit": AREA_LABEL[req.units.area], "alpha": mb["alpha"], "delta_T": mb["dT"],\r
            "force": cv.o_force(N), "stress": cv.o_stress(sig), "strain": r["strain"],\r
            "mechanical_strain": sig / mb["E"], "thermal_strain": mb["alpha"] * mb["dT"],\r
            "elongation": cv.o_disp(r["elong"]), "label": label,\r
        })\r
        contour_el.append({"element": mb["id"], "x": [cv.o_length(xi), cv.o_length(xj)],\r
                           "y": [cv.o_length(yi), cv.o_length(yj)],\r
                           "values": [cv.o_stress(sig), cv.o_stress(sig)],\r
                           "min": cv.o_stress(sig), "max": cv.o_stress(sig)})\r
\r
    # ------------------------------------------------------------ reactions\r
    reactions = []\r
    Rx_t = Ry_t = Mo_t = 0.0\r
    for i, s in sorted(sup_by_node.items()):\r
        Rx, Ry = float(R_glob[2 * i]), float(R_glob[2 * i + 1])\r
        Rx_t += Rx\r
        Ry_t += Ry\r
        Mo_t += coords[i][0] * Ry - coords[i][1] * Rx\r
        item = {"node": ids[i], "support": s.type, "Rx": cv.o_force(Rx), "Ry": cv.o_force(Ry),\r
                "resultant": cv.o_force(math.hypot(Rx, Ry)), "unit": cv.u_force}\r
        if i in incl:\r
            item["Rn"] = cv.o_force(float(sol.R[2 * i + 1]))\r
            item["surface_angle_deg"] = incl[i][2]\r
        reactions.append(item)\r
\r
    # ------------------------------------------------------------ equilibrium\r
    Fx_a = float(F_node[0::2].sum())\r
    Fy_a = float(F_node[1::2].sum())\r
    Mo_a = float(np.sum(coords[:, 0] * F_node[1::2] - coords[:, 1] * F_node[0::2]))\r
    ref_F = float(np.sum(np.abs(F_node)) + np.sum(np.abs(R_glob)))\r
    ref_M = ref_F * max(span, float(np.max(np.abs(coords))))\r
    eqs = [equilibrium_entry("ΣFx = 0", Fx_a, Rx_t, cv.o_force, ref_F),\r
           equilibrium_entry("ΣFy = 0", Fy_a, Ry_t, cv.o_force, ref_F),\r
           equilibrium_entry("ΣM about origin = 0 (CCW +)", Mo_a, Mo_t, cv.o_moment, ref_M)]\r
    # joint equilibrium of every node with member forces\r
    joint = 0.0\r
    for i in range(nn):\r
        sx = F_node[2 * i] + R_glob[2 * i]\r
        sy = F_node[2 * i + 1] + R_glob[2 * i + 1]\r
        for mb, r in zip(mems, res):\r
            if mb["i"] == i:\r
                sx += r["N"] * mb["l"]\r
                sy += r["N"] * mb["m"]\r
            elif mb["j"] == i:\r
                sx -= r["N"] * mb["l"]\r
                sy -= r["N"] * mb["m"]\r
        joint = max(joint, math.hypot(sx, sy))\r
    ref = max(Fref, Nmax, float(np.max(np.abs(R_glob))), 1e-30)\r
    max_rel = max(e["relative_residual"] for e in eqs)\r
    checks = {"equilibrium": eqs, "max_relative_residual": max_rel,\r
              "joint_equilibrium_relative": joint / ref, "free_dof_relative_residual": sol.free_residual,\r
              "passed": max_rel < 1e-6 and joint / ref < 1e-6}\r
    if not checks["passed"]:\r
        warnings.append(f"Equilibrium residual is large (global {max_rel:.2e}, joints {joint / ref:.2e}).")\r
\r
    # ------------------------------------------------------------ summary\r
    disp_mag = np.hypot(u[0::2], u[1::2])\r
    imax = int(np.argmax(disp_mag))\r
    tens = [(r["N"], mb) for mb, r in zip(mems, res) if r["N"] > 0]\r
    comp = [(r["N"], mb) for mb, r in zip(mems, res) if r["N"] < 0]\r
    sig_all = [(r["N"] / mb["A"], mb) for mb, r in zip(mems, res)]\r
    smax = max(sig_all, key=lambda t: abs(t[0]))\r
    summary = {\r
        "max_displacement": {"value": cv.o_disp(disp_mag[imax]), "unit": cv.u_disp, "node": ids[imax],\r
                             "ux": cv.o_disp(u[2 * imax]), "uy": cv.o_disp(u[2 * imax + 1])},\r
        "max_tension": ({"value": cv.o_force(max(tens, key=lambda t: t[0])[0]), "unit": cv.u_force,\r
                         "member": max(tens, key=lambda t: t[0])[1]["id"]} if tens else None),\r
        "max_compression": ({"value": cv.o_force(min(comp, key=lambda t: t[0])[0]), "unit": cv.u_force,\r
                             "member": min(comp, key=lambda t: t[0])[1]["id"]} if comp else None),\r
        "max_abs_stress": {"value": cv.o_stress(smax[0]), "unit": cv.u_stress, "member": smax[1]["id"]},\r
        "zero_force_members": [mb["id"] for mb, r in zip(mems, res) if r["label"] == "zero-force"],\r
        "n_nodes": nn, "n_members": len(mems),\r
        "determinacy": _determinacy(len(mems), len(presc), nn),\r
    }\r
\r
    nodes_out = [{"id": ids[i], "x": cv.o_length(coords[i][0]), "y": cv.o_length(coords[i][1]),\r
                  "ux": cv.o_disp(u[2 * i]), "uy": cv.o_disp(u[2 * i + 1]),\r
                  "Fx": cv.o_force(F_node[2 * i]), "Fy": cv.o_force(F_node[2 * i + 1])} for i in range(nn)]\r
\r
    umax = float(disp_mag.max())\r
    scale = 0.1 * span / umax if umax > 0 else 1.0\r
    und, dfm = [], []\r
    for mb in mems:\r
        i, j = mb["i"], mb["j"]\r
        und.append({"member": mb["id"], "x": [cv.o_length(coords[i][0]), cv.o_length(coords[j][0])],\r
                    "y": [cv.o_length(coords[i][1]), cv.o_length(coords[j][1])]})\r
        dfm.append({"member": mb["id"],\r
                    "x": [cv.o_length(coords[i][0] + scale * u[2 * i]), cv.o_length(coords[j][0] + scale * u[2 * j])],\r
                    "y": [cv.o_length(coords[i][1] + scale * u[2 * i + 1]), cv.o_length(coords[j][1] + scale * u[2 * j + 1])]})\r
    plots = {\r
        "undeformed": {"members": und, "x_unit": cv.u_length, "y_unit": cv.u_length},\r
        "deformed": {"members": dfm, "scale_factor": scale, "x_unit": cv.u_length, "y_unit": cv.u_length},\r
        "member_forces": {"x": [mb["id"] for mb in mems], "y": [cv.o_force(r["N"]) for r in res],\r
                          "x_label": "Member", "y_label": "Axial force (tension +)", "y_unit": cv.u_force},\r
        "member_stress": {"x": [mb["id"] for mb in mems], "y": [cv.o_stress(r["N"] / mb["A"]) for mb, r in zip(mems, res)],\r
                          "x_label": "Member", "y_label": "Axial stress", "y_unit": cv.u_stress},\r
    }\r
    svals = [cv.o_stress(r["N"] / mb["A"]) for mb, r in zip(mems, res)]\r
    contour = {"quantity": "member axial stress", "unit": cv.u_stress, "elements": contour_el,\r
               "min": min(svals), "max": max(svals)}\r
\r
    _truss_steps(steps, cv, ids, coords, mems, res, K, F, F_node, F_T, T, Ks, Fs, incl, sol, labels, lab_solve,\r
                 sup_by_node, reactions, eqs, u)\r
\r
    return to_json({\r
        "problem": "truss", "units": cv.labels(), "summary": summary, "nodes": nodes_out, "elements": el_out,\r
        "reactions": reactions, "steps": steps.items, "plots": plots, "contour": contour, "checks": checks,\r
        "warnings": warnings,\r
    })\r
\r
\r
def _determinacy(m: int, r: int, j: int) -> str:\r
    d = m + r - 2 * j\r
    if d < 0:\r
        return f"m + r − 2j = {d} < 0: unstable"\r
    if d == 0:\r
        return "m + r − 2j = 0: statically determinate (if geometrically stable)"\r
    return f"m + r − 2j = {d}: statically indeterminate to degree {d}"\r
\r
\r
def _truss_steps(steps, cv, ids, coords, mems, res, K, F, F_node, F_T, T, Ks, Fs, incl, sol, labels, lab_solve,\r
                 sup_by_node, reactions, eqs, u):\r
    nn = len(ids)\r
    sup_rows = []\r
    for i, s in sorted(sup_by_node.items()):\r
        if s.type == "inclined_roller":\r
            cond = f"rolls on a surface at {fmt(s.angle_deg)}° from +x; normal displacement = 0"\r
        elif s.type == "pin":\r
            cond = f"ux = {fmt(cv.disp(s.ux or 0))} m, uy = {fmt(cv.disp(s.uy or 0))} m"\r
        elif s.type == "roller_x":\r
            cond = f"uy = {fmt(cv.disp(s.uy or 0))} m (free in x)"\r
        elif s.type == "roller_y":\r
            cond = f"ux = {fmt(cv.disp(s.ux or 0))} m (free in y)"\r
        else:\r
            cond = ", ".join(c for c in [f"ux = {fmt(cv.disp(s.ux))} m" if s.ux is not None else "",\r
                                         f"uy = {fmt(cv.disp(s.uy))} m" if s.uy is not None else ""] if c)\r
        sup_rows.append([ids[i], s.type, cond])\r
    load_rows = [[ids[i], fmt(F_node[2 * i]), fmt(F_node[2 * i + 1])] for i in range(nn)\r
                 if F_node[2 * i] != 0 or F_node[2 * i + 1] != 0]\r
    steps.add(STEP_TITLES[0], text=[\r
        "All calculations are in SI units: N, m, Pa. x to the right, y upward, tension positive.",\r
        f"{nn} nodes, {len(mems)} members, {2 * nn} DOFs (ux, uy per node).",\r
    ], tables=[\r
        table("Nodes", ["Node", "x (m)", "y (m)"], [[ids[i], fmt(coords[i][0]), fmt(coords[i][1])] for i in range(nn)]),\r
        table("Nodal loads", ["Node", "Fx (N)", "Fy (N)"], load_rows),\r
        table("Supports", ["Node", "Type", "Condition"], sup_rows),\r
    ])\r
    steps.add(STEP_TITLES[1], tables=[table(\r
        "Connectivity", ["Member", "Node i", "Node j", "L (m)", "l = cosθ", "m = sinθ", "A (m²)", "E (Pa)", "AE/L (N/m)", "α ΔT"],\r
        [[mb["id"], ids[mb["i"]], ids[mb["j"]], fmt(mb["L"]), fmt(mb["l"]), fmt(mb["m"]), fmt(mb["A"]), fmt(mb["E"]),\r
          fmt(mb["E"] * mb["A"] / mb["L"]), fmt(mb["alpha"] * mb["dT"])] for mb in mems])])\r
    eqs_t, mats = [], []\r
    for mb in mems:\r
        xi, yi = coords[mb["i"]]\r
        xj, yj = coords[mb["j"]]\r
        lab = [labels[d] for d in mb["dofs"]]\r
        eqs_t.append(f"Member {mb['id']}: L = √(({fmt(xj)} − {fmt(xi)})² + ({fmt(yj)} − {fmt(yi)})²) = {fmt(mb['L'])} m, "\r
                     f"l = {fmt(mb['l'])}, m = {fmt(mb['m'])}, l² = {fmt(mb['l'] ** 2)}, lm = {fmt(mb['l'] * mb['m'])}, "\r
                     f"m² = {fmt(mb['m'] ** 2)}, AE/L = {fmt(mb['A'])} × {fmt(mb['E'])} / {fmt(mb['L'])} = "\r
                     f"{fmt(mb['E'] * mb['A'] / mb['L'])} N/m")\r
        mats.append(matrix_block(f"k{mb['id']}", mb["ke"], lab, lab, "N/m"))\r
        if np.any(mb["fT"] != 0):\r
            eqs_t.append(f"Member {mb['id']} thermal load: E A α ΔT = {fmt(mb['E'] * mb['A'] * mb['alpha'] * mb['dT'])} N, "\r
                         f"f_T = [{', '.join(fmt(v) for v in mb['fT'])}] N")\r
    steps.add(STEP_TITLES[2], text=["k = (AE/L)[[l², lm, −l², −lm], [lm, m², −lm, −m²], [−l², −lm, l², lm], [−lm, −m², lm, m²]]"],\r
              equations=eqs_t, matrices=mats)\r
    steps.add(STEP_TITLES[3], matrices=[matrix_block("K", K, labels, labels, "N/m"),\r
                                        matrix_block("F_nodal", F_node, labels, unit="N", vector=True),\r
                                        matrix_block("F_thermal", F_T, labels, unit="N", vector=True),\r
                                        matrix_block("F", F, labels, unit="N", vector=True)])\r
    txt = bc_method_text(sol.method, sol.penalty_C)\r
    mats = []\r
    if incl:\r
        for i, (c, s, ang) in incl.items():\r
            txt.append(f"Inclined roller at node {ids[i]} (surface at {fmt(ang)}°): DOFs rotated to (t, n) with "\r
                       f"[T] = [[{fmt(c)}, {fmt(s)}], [{fmt(-s)}, {fmt(c)}]]; u{ids[i]}n = 0.")\r
        txt.append("Transformed system: [K'] = [T][K][T]ᵀ, {F'} = [T]{F}.")\r
        mats = [matrix_block("K_transformed", Ks, lab_solve, lab_solve, "N/m"),\r
                matrix_block("F_transformed", Fs, lab_solve, unit="N", vector=True)]\r
    txt += [f"{lab_solve[d]} = {fmt(_presc(d, sup_by_node, cv))} m" for d in sol.fixed]\r
    steps.add(STEP_TITLES[4], text=txt, matrices=mats)\r
    if sol.reduced_K.size:\r
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[\r
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, "N/m"),\r
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, unit="N", vector=True)])\r
    else:\r
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])\r
    steps.add(STEP_TITLES[6], text=["Global displacements {u} = [T]ᵀ{u'}." if incl else ""], tables=[table(\r
        "Nodal displacements", ["Node", "ux (m)", "uy (m)", f"ux ({cv.u_disp})", f"uy ({cv.u_disp})"],\r
        [[ids[i], fmt(u[2 * i]), fmt(u[2 * i + 1]), fmt(cv.o_disp(u[2 * i])), fmt(cv.o_disp(u[2 * i + 1]))] for i in range(nn)])])\r
    eqs_s, rows = [], []\r
    for mb, r in zip(mems, res):\r
        d = r["d"]\r
        th = f" − E A α ΔT ({fmt(mb['E'] * mb['A'] * mb['alpha'] * mb['dT'])})" if mb["alpha"] * mb["dT"] != 0 else ""\r
        eqs_s.append(f"Member {mb['id']}: N = (AE/L)[−l, −m, l, m]{{d}}{th} = {fmt(mb['E'] * mb['A'] / mb['L'])} × "\r
                     f"(−{fmt(mb['l'])}×{fmt(d[0])} − {fmt(mb['m'])}×{fmt(d[1])} + {fmt(mb['l'])}×{fmt(d[2])} + "\r
                     f"{fmt(mb['m'])}×{fmt(d[3])}) = {fmt(r['N'])} N ({r['label']})")\r
        eqs_s.append(f"  σ = N/A = {fmt(r['N'])} / {fmt(mb['A'])} = {fmt(r['N'] / mb['A'])} Pa; "\r
                     f"ε = ΔL/L = {fmt(r['elong'])} / {fmt(mb['L'])} = {fmt(r['strain'])}")\r
        rows.append([mb["id"], fmt(cv.o_force(r["N"])), fmt(cv.o_stress(r["N"] / mb["A"])), fmt(r["strain"]), r["label"]])\r
    steps.add(STEP_TITLES[7], equations=eqs_s, tables=[table(\r
        "Member results", ["Member", f"Force ({cv.u_force})", f"Stress ({cv.u_stress})", "Strain", "State"], rows)])\r
    eqs_r = []\r
    for r in reactions:\r
        line = f"Node {r['node']} ({r['support']}): Rx = {fmt(r['Rx'])} {r['unit']}, Ry = {fmt(r['Ry'])} {r['unit']}"\r
        if "Rn" in r:\r
            line += f", normal reaction Rn = {fmt(r['Rn'])} {r['unit']}"\r
        eqs_r.append(line)\r
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at restrained DOFs (rotated back to x, y for inclined rollers)."],\r
              equations=eqs_r)\r
    steps.add(STEP_TITLES[9], equations=[\r
        f"{e['equation']}: applied {fmt(e['applied'])} + reactions {fmt(e['reactions'])} = {fmt(e['residual'])}"\r
        for e in eqs] + ["Relative residuals: " + ", ".join(f"{e['relative_residual']:.3e}" for e in eqs)])\r
\r
\r
def _presc(d, sup_by_node, cv):\r
    s = sup_by_node[d // 2]\r
    if s.type == "inclined_roller":\r
        return 0.0\r
    v = s.ux if d % 2 == 0 else s.uy\r
    return cv.disp(v or 0.0)\r
`,"../../../fem_studio/app/units.py":`"""Unit conversion.\r
\r
All solver arithmetic is done in SI (N, m, Pa, rad). Values are converted\r
from the request's input units on the way in, and to the request's output\r
units on the way out. Nothing else in the code base converts units.\r
"""\r
\r
from __future__ import annotations\r
\r
from typing import Literal, Optional\r
\r
from pydantic import BaseModel, ConfigDict\r
\r
LengthUnit = Literal["m", "cm", "mm"]\r
ForceUnit = Literal["N", "kN", "MN"]\r
StressUnit = Literal["Pa", "kPa", "MPa", "GPa"]\r
AreaUnit = Literal["m2", "cm2", "mm2"]\r
InertiaUnit = Literal["m4", "cm4", "mm4"]\r
\r
LENGTH = {"m": 1.0, "cm": 1e-2, "mm": 1e-3}\r
FORCE = {"N": 1.0, "kN": 1e3, "MN": 1e6}\r
STRESS = {"Pa": 1.0, "kPa": 1e3, "MPa": 1e6, "GPa": 1e9}\r
AREA = {"m2": 1.0, "cm2": 1e-4, "mm2": 1e-6}\r
INERTIA = {"m4": 1.0, "cm4": 1e-8, "mm4": 1e-12}\r
\r
AREA_LABEL = {"m2": "m²", "cm2": "cm²", "mm2": "mm²"}\r
\r
\r
class InputUnits(BaseModel):\r
    """Units in which the request is written.\r
\r
    Derived quantities use the base units: distributed load = force/length,\r
    moment = force*length, EI = force*length², translational spring =\r
    force/length, rotational spring = force*length/rad. Temperatures are\r
    in °C (or K, a change is the same), alpha in 1/°C, density in kg/m³,\r
    rotations in rad.\r
    """\r
\r
    model_config = ConfigDict(extra="forbid")\r
\r
    length: LengthUnit = "m"\r
    force: ForceUnit = "N"\r
    modulus: StressUnit = "Pa"\r
    area: AreaUnit = "m2"\r
    inertia: InertiaUnit = "m4"\r
    displacement: Optional[LengthUnit] = None  # prescribed displacements, settlements, gaps; default = length\r
    section: Optional[LengthUnit] = None  # extreme fibre distances y_top / y_bottom; default = length\r
\r
\r
class OutputUnits(BaseModel):\r
    """Units used in the response (summary, nodes, elements, reactions, plots)."""\r
\r
    model_config = ConfigDict(extra="forbid")\r
\r
    length: LengthUnit = "m"\r
    displacement: LengthUnit = "mm"\r
    force: ForceUnit = "kN"\r
    stress: StressUnit = "MPa"\r
\r
\r
class Converter:\r
    """Converts input values to SI and SI values to output units."""\r
\r
    def __init__(self, inp: InputUnits, out: OutputUnits):\r
        self.inp = inp\r
        self.out = out\r
        self._L = LENGTH[inp.length]\r
        self._F = FORCE[inp.force]\r
        self._E = STRESS[inp.modulus]\r
        self._A = AREA[inp.area]\r
        self._I = INERTIA[inp.inertia]\r
        self._D = LENGTH[inp.displacement or inp.length]\r
        self._Y = LENGTH[inp.section or inp.length]\r
        self._oL = LENGTH[out.length]\r
        self._oD = LENGTH[out.displacement]\r
        self._oF = FORCE[out.force]\r
        self._oS = STRESS[out.stress]\r
\r
    # ---- input -> SI -------------------------------------------------\r
    def length(self, v):\r
        return v * self._L\r
\r
    def force(self, v):\r
        return v * self._F\r
\r
    def modulus(self, v):\r
        return v * self._E\r
\r
    def area(self, v):\r
        return v * self._A\r
\r
    def inertia(self, v):\r
        return v * self._I\r
\r
    def disp(self, v):\r
        return v * self._D\r
\r
    def section(self, v):\r
        return v * self._Y\r
\r
    def dist_load(self, v):\r
        return v * self._F / self._L\r
\r
    def moment(self, v):\r
        return v * self._F * self._L\r
\r
    def flexural_rigidity(self, v):\r
        return v * self._F * self._L ** 2\r
\r
    def spring_trans(self, v):\r
        return v * self._F / self._L\r
\r
    def spring_rot(self, v):\r
        return v * self._F * self._L\r
\r
    # ---- SI -> output ------------------------------------------------\r
    def o_length(self, v):\r
        return v / self._oL\r
\r
    def o_disp(self, v):\r
        return v / self._oD\r
\r
    def o_force(self, v):\r
        return v / self._oF\r
\r
    def o_stress(self, v):\r
        return v / self._oS\r
\r
    def o_moment(self, v):\r
        return v / (self._oF * self._oL)\r
\r
    def o_rigidity(self, v):\r
        return v / (self._oF * self._oL ** 2)\r
\r
    def o_dist_load(self, v):\r
        return v * self._oL / self._oF\r
\r
    # ---- labels ------------------------------------------------------\r
    @property\r
    def u_length(self) -> str:\r
        return self.out.length\r
\r
    @property\r
    def u_disp(self) -> str:\r
        return self.out.displacement\r
\r
    @property\r
    def u_force(self) -> str:\r
        return self.out.force\r
\r
    @property\r
    def u_stress(self) -> str:\r
        return self.out.stress\r
\r
    @property\r
    def u_moment(self) -> str:\r
        return f"{self.out.force}·{self.out.length}"\r
\r
    def labels(self) -> dict:\r
        return {\r
            "length": self.u_length,\r
            "displacement": self.u_disp,\r
            "force": self.u_force,\r
            "stress": self.u_stress,\r
            "moment": self.u_moment,\r
            "rotation": "rad",\r
            "strain": "-",\r
        }\r
`}),r=null;async function i(){let r=await(await e(()=>import(`${t}pyodide.mjs`),[])).loadPyodide({indexURL:t});await r.loadPackage([`numpy`,`pydantic`]);let i=`/home/pyodide/fem`;for(let[e,t]of Object.entries(n)){let n=e.slice(e.indexOf(`fem_studio/`)+11),a=`${i}/${n.slice(0,n.lastIndexOf(`/`))}`;r.FS.mkdirTree(a),r.FS.writeFile(`${i}/${n}`,t)}return r.runPython(`import sys
sys.path.insert(0, ${JSON.stringify(i)})`),r.pyimport(`app.service`).handle}function a(){return r||=i().catch(e=>{throw r=null,e})}async function o(e,t){let n=await a();return JSON.parse(n(e,JSON.stringify(t)))}export{a as loadEngine,o as solveInBrowser};