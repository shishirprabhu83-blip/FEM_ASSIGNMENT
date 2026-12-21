"""FastAPI application: POST /solve/axial, /solve/beam, /solve/truss."""

from __future__ import annotations

from fastapi import FastAPI, Request
from pydantic import BaseModel
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import __version__
from .errors import FEMError
from . import interpret as ai
from .schemas import AxialRequest, BeamRequest, SolveResponse, TrussRequest
from .service import invalid_input, run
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
    return JSONResponse(status_code=422, content=invalid_input(exc.errors()))


@app.get("/health")
def health():
    return {"status": "ok", "version": __version__}


@app.post("/solve/axial", response_model=SolveResponse)
def solve_axial(req: AxialRequest):
    return run(axial.solve, req)


@app.post("/solve/beam", response_model=SolveResponse)
def solve_beam(req: BeamRequest):
    return run(beam.solve, req)


@app.post("/solve/truss", response_model=SolveResponse)
def solve_truss(req: TrussRequest):
    return run(truss.solve, req)


class InterpretRequest(BaseModel):
    text: str


@app.get("/interpret/status")
def interpret_status():
    """Whether an AI model is configured for reading problem text (the key never leaves the server)."""
    return {"ai": ai.configured(), "model": ai.MODEL if ai.configured() else None}


@app.post("/interpret")
def interpret(req: InterpretRequest):
    """Plain-English problem -> structured problem JSON (validated again by the client). Computes nothing."""
    try:
        return ai.interpret(req.text)
    except ai.InterpretError as e:
        return JSONResponse(status_code=e.status, content=e.body)
