"""FastAPI application: POST /solve/axial, /solve/beam, /solve/truss."""

from __future__ import annotations

import numpy as np
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import __version__
from .errors import FEMError
from .schemas import AxialRequest, BeamRequest, SolveResponse, TrussRequest
from .solvers import axial, beam, truss

app = FastAPI(
    title="FEM Studio API",
    version=__version__,
    description="Finite element solutions, with every step shown, for axial bars, beams and 2D trusses.",
)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(FEMError)
async def fem_error_handler(_: Request, exc: FEMError):
    return JSONResponse(status_code=422, content=exc.to_dict())


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError):
    issues = []
    for e in exc.errors():
        loc = ".".join(str(p) for p in e.get("loc", ()) if p != "body")
        msg = e.get("msg", "invalid value")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        issues.append({"field": loc, "message": msg})
    summary = "; ".join(f"{i['field']}: {i['message']}" if i["field"] else i["message"] for i in issues)
    return JSONResponse(status_code=422, content={
        "error": f"Invalid input: {summary}",
        "fix": "Correct the listed fields. Properties such as E, A, I and lengths must be positive numbers, "
               "and every required field must be given.",
        "code": "invalid_input",
        "issues": issues,
    })


def _run(fn, req):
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


@app.get("/health")
def health():
    return {"status": "ok", "version": __version__}


@app.post("/solve/axial", response_model=SolveResponse)
def solve_axial(req: AxialRequest):
    return _run(axial.solve, req)


@app.post("/solve/beam", response_model=SolveResponse)
def solve_beam(req: BeamRequest):
    return _run(beam.solve, req)


@app.post("/solve/truss", response_model=SolveResponse)
def solve_truss(req: TrussRequest):
    return _run(truss.solve, req)
