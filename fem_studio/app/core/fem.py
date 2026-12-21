"""Problem-independent finite element machinery.

Assembly, boundary conditions (elimination or penalty), stability checks,
the linear solve, and the conversion of results to plain JSON values.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence

import numpy as np

from ..errors import FEMError

# Smallest eigenvalue of the diagonally scaled reduced stiffness matrix
# below which the structure is treated as a mechanism. A genuine mechanism
# gives values of order 1e-16; stable models in this app stay far above.
SINGULAR_TOL = 1e-12
ILL_CONDITIONED = 1e10


def assemble(K: np.ndarray, ke: np.ndarray, dofs: Sequence[int]) -> None:
    """Add an element matrix into the global matrix in place."""
    idx = np.asarray(dofs)
    K[np.ix_(idx, idx)] += ke


def assemble_vector(F: np.ndarray, fe: np.ndarray, dofs: Sequence[int]) -> None:
    F[np.asarray(dofs)] += fe


def check_stability(Kff: np.ndarray, labels: List[str], warnings: List[str]) -> None:
    """Raise FEMError if the reduced stiffness matrix is singular."""
    if Kff.size == 0:
        return
    if not np.all(np.isfinite(Kff)):
        raise FEMError(
            "The stiffness matrix contains non-finite numbers.",
            "Check that every E, A, I and length is a finite positive number.",
            "non_finite",
        )
    d = np.abs(np.diag(Kff))
    dmax = float(d.max())
    if dmax <= 0.0:
        raise FEMError(
            "The structure has no stiffness at all after applying the supports.",
            "Check that elements are defined and that E, A (and I for beams) are positive.",
            "unstable",
        )
    zero = [labels[i] for i in range(len(d)) if d[i] <= 1e-14 * dmax]
    if zero:
        raise FEMError(
            "Unstable structure: nothing resists the degree(s) of freedom " + ", ".join(zero) + ".",
            "Those degrees of freedom are not connected to any element, spring or support. "
            "Add a support or a member there, or remove the unused node.",
            "unstable",
        )
    s = 1.0 / np.sqrt(d)
    S = Kff * s[:, None] * s[None, :]
    S = 0.5 * (S + S.T)
    w, V = np.linalg.eigh(S)
    if w[0] < SINGULAR_TOL * max(1.0, w[-1]):
        mode = np.abs(V[:, 0])
        involved = [labels[i] for i in np.where(mode > 0.2 * mode.max())[0]]
        raise FEMError(
            "Unstable structure (mechanism): the reduced stiffness matrix is singular, so the "
            "structure can move without resistance. Degrees of freedom in the free motion: "
            + ", ".join(involved) + ".",
            "Add supports or members that stop this motion. A beam needs at least two vertical "
            "restraints (or one fixed support); a bar needs at least one axial restraint; a plane "
            "truss needs at least three reaction components that are not all parallel or all "
            "concurrent, and m + r >= 2j with a geometrically stable layout.",
            "unstable",
        )
    cond = w[-1] / w[0]
    if cond > ILL_CONDITIONED:
        warnings.append(
            f"The reduced stiffness matrix is ill-conditioned (scaled condition number {cond:.2e}). "
            "Results may lose accuracy; check for very different stiffnesses or near-mechanisms."
        )


@dataclass
class LinearSolution:
    u: np.ndarray
    R: np.ndarray  # K u - F, nonzero only at constrained DOFs
    free: List[int]
    fixed: List[int]
    method: str
    reduced_K: np.ndarray
    reduced_F: np.ndarray
    reduced_labels: List[str]
    penalty_C: Optional[float] = None
    free_residual: float = 0.0
    penalty_factor: Optional[float] = None
    k_max: Optional[float] = None
    prescribed: Dict[int, float] = field(default_factory=dict)
    notes: List[str] = field(default_factory=list)


def solve_system(
    K: np.ndarray,
    F: np.ndarray,
    prescribed: Dict[int, float],
    labels: List[str],
    method: str = "elimination",
    penalty_factor: float = 1e6,
    warnings: Optional[List[str]] = None,
) -> LinearSolution:
    """Apply boundary conditions and solve K u = F.

    prescribed maps a DOF index to its known displacement (SI).
    """
    if warnings is None:
        warnings = []
    n = len(F)
    fixed = sorted(prescribed)
    free = [i for i in range(n) if i not in prescribed]
    if not fixed:
        raise FEMError(
            "No supports were given, so the structure is free to move as a rigid body.",
            "Add supports (fixed, pinned, roller or prescribed displacement).",
            "unstable",
        )
    u = np.zeros(n)
    for i in fixed:
        u[i] = prescribed[i]

    if free:
        check_stability(K[np.ix_(free, free)], [labels[i] for i in free], warnings)

    C = None
    k_max = None
    if method == "elimination":
        if free:
            Kff = K[np.ix_(free, free)]
            Ff = F[free] - K[np.ix_(free, fixed)] @ u[fixed]
            try:
                u[free] = np.linalg.solve(Kff, Ff)
            except np.linalg.LinAlgError as exc:
                raise FEMError(
                    "The reduced stiffness matrix is singular and cannot be solved.",
                    "The structure is unstable: add supports or members.",
                    "singular",
                ) from exc
            red_K, red_F, red_lab = Kff, Ff, [labels[i] for i in free]
        else:
            red_K, red_F, red_lab = np.zeros((0, 0)), np.zeros(0), []
    elif method == "penalty":
        k_max = float(np.max(np.abs(K)))
        C = penalty_factor * k_max
        Km = K.copy()
        Fm = F.copy()
        for i in fixed:
            Km[i, i] += C
            Fm[i] += C * prescribed[i]
        try:
            u = np.linalg.solve(Km, Fm)
        except np.linalg.LinAlgError as exc:
            raise FEMError(
                "The penalty-modified stiffness matrix is singular.",
                "The structure is unstable: add supports or members.",
                "singular",
            ) from exc
        red_K, red_F, red_lab = Km, Fm, list(labels)
    else:
        raise FEMError(f"Unknown boundary condition method '{method}'.", "Use 'elimination' or 'penalty'.")

    if not np.all(np.isfinite(u)):
        raise FEMError(
            "The solution contains non-finite values.",
            "The structure is probably unstable or the input has extreme values; check supports and properties.",
            "non_finite",
        )
    R = K @ u - F
    scale = max(float(np.max(np.abs(F))) if n else 0.0, float(np.max(np.abs(K @ u))) if n else 0.0, 1e-30)
    free_res = float(np.max(np.abs(R[free]))) / scale if free else 0.0
    if method == "elimination" and free_res > 1e-6:
        warnings.append(f"Large residual at free DOFs after the solve (relative {free_res:.2e}).")
    R_out = np.zeros(n)
    R_out[fixed] = R[fixed]
    return LinearSolution(
        u=u, R=R_out, free=free, fixed=fixed, method=method,
        reduced_K=red_K, reduced_F=red_F, reduced_labels=red_lab,
        penalty_C=C, free_residual=free_res,
        penalty_factor=penalty_factor if method == "penalty" else None, k_max=k_max,
        prescribed={i: float(prescribed[i]) for i in fixed},
    )


def to_json(obj):
    """Convert numpy types to plain Python and refuse NaN or infinity."""
    if isinstance(obj, dict):
        return {str(k): to_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [to_json(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return [to_json(v) for v in obj.tolist()]
    if isinstance(obj, (bool, np.bool_)):
        return bool(obj)
    if isinstance(obj, (int, np.integer)):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        v = float(obj)
        if not np.isfinite(v):
            raise FEMError(
                "The computation produced a non-finite value (NaN or infinity).",
                "Check the model for unstable parts, zero or extreme properties.",
                "non_finite",
            )
        if v == 0.0:
            return 0.0
        return float(f"{v:.12g}")  # drop binary round-off such as 39.99999999999999
    return obj


def snap(values: np.ndarray, ref: float, rel: float = 1e-10) -> np.ndarray:
    """Set round-off noise (|v| < rel*ref) to exactly zero."""
    out = np.array(values, dtype=float, copy=True)
    if ref > 0:
        out[np.abs(out) < rel * ref] = 0.0
    return out


def merge_points(points: List[float], tol: float) -> List[float]:
    """Sort coordinates and merge those closer than tol."""
    pts = sorted(points)
    merged: List[float] = []
    for p in pts:
        if not merged or p - merged[-1] > tol:
            merged.append(p)
    return merged


def node_at(xs: List[float], x: float) -> int:
    return int(np.argmin(np.abs(np.asarray(xs) - x)))


def equilibrium_entry(name: str, applied: float, reactions: float, unit_scale, ref: float) -> dict:
    """One line of the equilibrium check.

    ref is the overall magnitude of loads and reactions for this kind of
    equation (force or moment), so round-off in an equation whose applied
    total is zero does not show up as a 100 % error.
    """
    residual = applied + reactions
    return {
        "equation": name,
        "applied": unit_scale(applied),
        "reactions": unit_scale(reactions),
        "residual": unit_scale(residual),
        "relative_residual": abs(residual) / ref if ref > 0 else 0.0,
    }
