"""Builders for the step-by-step solution ("handwritten answer") output."""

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
        "text": "\n".join(lines),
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


def penalty_text(sol, unit_k: str = "N/m", unit_f: str = "N", unit_u: str = "m") -> List[str]:
    """Penalty working as written by hand: C, then the terms added to K and F at each restrained DOF."""
    if sol.method != "penalty" or sol.penalty_C is None:
        return []
    C = sol.penalty_C
    lab = sol.reduced_labels
    out = [f"C = {fmt(sol.penalty_factor)} × max|K_ij| = {fmt(sol.penalty_factor)} × {fmt(sol.k_max)} = {fmt(C)} {unit_k}"]
    for i in sol.fixed:
        a = sol.prescribed.get(i, 0.0)
        k0 = sol.reduced_K[i, i] - C
        f0 = sol.reduced_F[i] - C * a
        n = i + 1
        out.append(f"Add C to K{n}{n} ({lab[i]} restrained, {lab[i]} = {fmt(a)} {unit_u}): "
                   f"K{n}{n} = {fmt(k0)} + {fmt(C)} = {fmt(sol.reduced_K[i, i])} {unit_k}")
        out.append(f"  F{n} + C·a{n} = {fmt(f0)} + {fmt(C)} × {fmt(a)} = {fmt(sol.reduced_F[i])} {unit_f}")
    return out


def penalty_reactions(sol, unit_f: str = "N", unit_u: str = "m") -> List[str]:
    """R_i = −C (u_i − a_i) at each restrained DOF."""
    if sol.method != "penalty" or sol.penalty_C is None:
        return []
    C = sol.penalty_C
    out = []
    for i in sol.fixed:
        a = sol.prescribed.get(i, 0.0)
        out.append(f"R({sol.reduced_labels[i]}) = −C ({sol.reduced_labels[i]} − a) = −{fmt(C)} × ({fmt(sol.u[i], 7)} − {fmt(a)}) "
                   f"= {fmt(-C * (sol.u[i] - a))} {unit_f}")
    return out


def solve_step(sol, unit_k: str = "N/m", unit_f: str = "N") -> dict:
    """Arguments for STEP_TITLES[5]: the reduced (elimination) or modified (penalty) system."""
    if not sol.reduced_K.size:
        return dict(text=["Every DOF is prescribed; there is nothing to solve."])
    if sol.method == "penalty":
        return dict(text=["Modified system [K + C]{u} = {F + C·a} (the full system, C added at the restrained DOFs):"], matrices=[
            matrix_block("K_modified", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, unit_k),
            matrix_block("F_modified", sol.reduced_F, sol.reduced_labels, unit=unit_f, vector=True)])
    return dict(text=["Reduced system to solve:"], matrices=[
        matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, unit_k),
        matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, unit=unit_f, vector=True)])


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
