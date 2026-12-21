"""Framework-free entry point shared by the FastAPI app and the in-browser build.

`main.py` serves these functions over HTTP. The static website (GitHub Pages)
runs this same file inside the browser with Pyodide and calls `handle()`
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
