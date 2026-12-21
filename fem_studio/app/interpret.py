"""Optional AI interpreter: plain-English problem -> structured problem JSON.

Used only when the backend runs with an Anthropic credential (ANTHROPIC_API_KEY, or
FEM_STUDIO_AI=1 with a credential from `ant auth login`). The key stays on the server.
The model only *reads* the problem: it returns data in a fixed JSON schema, which the
frontend validates again before use. It never computes results and no code it returns
is executed. The FEM solver produces every number.
"""

from __future__ import annotations

import json
import os
from typing import Any

MODEL = "claude-opus-5-5"
MAX_TEXT = 4000

# ---------------------------------------------------------------- JSON schema

def _nullable(s: dict) -> dict:
    return {"anyOf": [s, {"type": "null"}]}


def _obj(props: dict) -> dict:
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


QV = _obj({
    "si": {"type": "number", "description": "value in SI units (m, N, N/m, Pa, m^2, m^4, N*m, N*m^2; degC; 1/degC)"},
    "text": {"type": "string", "description": "the value exactly as written, with its unit"},
    "origin": {"type": "string", "enum": ["text", "derived"]},
    "note": _nullable({"type": "string"}),
})
POS = _obj({
    "frac": _nullable({"type": "number", "description": "fraction of the total length from the left end (0..1)"}),
    "si": _nullable({"type": "number", "description": "distance from the left end in metres"}),
    "text": {"type": "string", "description": "e.g. 'midspan', 'free end', '2 m from left'"},
})
WANTS = {"type": "array", "items": {"type": "string", "enum": ["reactions", "moment", "shear", "deflection", "slope", "stress", "displacement", "forces", "elongation"]}}
BC_METHOD = _nullable({"type": "string", "enum": ["elimination", "penalty"],
                       "description": "boundary-condition method the text asks for; null if it names none"})
MATERIAL = _nullable({"type": "string", "description": "material named in the text (lower case), e.g. steel, aluminium"})

BEAM = _obj({
    "kind": {"type": "string", "enum": ["beam"]},
    "material": MATERIAL,
    "bcMethod": BC_METHOD,
    "length": _nullable(QV),
    "supportKind": _nullable({"type": "string", "enum": ["simply_supported", "cantilever", "fixed_fixed", "propped_cantilever", "overhanging", "explicit"]}),
    "supports": {"type": "array", "items": _obj({"x": POS, "type": {"type": "string", "enum": ["fixed", "pinned", "roller"]}})},
    "pointLoads": {"type": "array", "items": _obj({"x": _nullable(POS), "P": QV, "down": {"type": "boolean"}})},
    "moments": {"type": "array", "items": _obj({"x": _nullable(POS), "M": QV, "ccw": _nullable({"type": "boolean"})})},
    "udls": {"type": "array", "items": _obj({"x1": POS, "x2": POS, "w": QV, "down": {"type": "boolean"}})},
    "uvls": {"type": "array", "items": _obj({"x1": POS, "x2": POS, "w1": QV, "w2": QV, "down": {"type": "boolean"}})},
    "E": _nullable(QV), "I": _nullable(QV), "EI": _nullable(QV), "y": _nullable(QV),
    "section": {"type": "null"},
    "wants": WANTS,
})
AXIAL = _obj({
    "kind": {"type": "string", "enum": ["axial"]},
    "material": MATERIAL,
    "bcMethod": BC_METHOD,
    "E": _nullable(QV), "alpha": _nullable(QV), "deltaT": _nullable(QV),
    "segments": {"type": "array", "items": _obj({"length": _nullable(QV), "A": _nullable(QV), "A2": _nullable(QV), "label": _nullable({"type": "string"})})},
    "supports": {"type": "array", "items": _obj({"at": {"type": "string", "enum": ["left", "right"]}, "type": {"type": "string", "enum": ["fixed"]}})},
    "gap": _nullable(QV),
    "loads": {"type": "array", "items": _obj({"x": _nullable(POS), "P": QV, "dir": {"type": "integer", "enum": [1, -1, 0]}})},
    "wants": WANTS,
})
TRUSS = _obj({
    "kind": {"type": "string", "enum": ["truss"]},
    "material": MATERIAL,
    "bcMethod": BC_METHOD,
    "template": _nullable({"type": "string"}),
    "nodes": {"type": "array", "items": _obj({"id": {"type": "string"}, "x": {"type": "number"}, "y": {"type": "number"}})},
    "coordUnit": _nullable({"type": "string", "enum": ["m", "mm"]}),
    "members": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
    "supports": {"type": "array", "items": _obj({"node": {"type": "string"}, "type": {"type": "string", "enum": ["pin", "roller_x", "roller_y"]}})},
    "loads": {"type": "array", "items": _obj({"node": {"type": "string"}, "Fx": {"type": "number"}, "Fy": {"type": "number"}, "text": {"type": "string"}})},
    "E": _nullable(QV), "A": _nullable(QV),
    "wants": WANTS,
})
SCHEMA = _obj({
    "kind": _nullable({"type": "string", "enum": ["axial", "beam", "truss"]}),
    "unsupported": _nullable({"type": "string", "description": "why the problem is outside the supported modules"}),
    "evidence": {"type": "array", "items": {"type": "string"}, "description": "words in the text that decided the module"},
    "notes": {"type": "array", "items": {"type": "string"}, "description": "every interpretation made where the text allowed more than one reading"},
    "problem": {"anyOf": [BEAM, AXIAL, TRUSS, {"type": "null"}]},
})

SYSTEM = """You read statements of structural mechanics problems for FEM Studio and return them as data.
FEM Studio solves only: axial bars (uniform, stepped, tapered; point loads, temperature change, a gap to a rigid wall),
straight beams (pinned, roller and fixed supports; point loads, point moments, UDL, linearly varying load), and plane
pin-jointed trusses with joint loads. Anything else (frames, plates, shafts in torsion, buckling, dynamics, 3D, heat flow,
composite bars in parallel, nonlinear problems) is unsupported: set kind and problem to null and explain in `unsupported`.

Rules:
- Extract only what the text states. Never invent a value. A value that is not given is null (or the field is left out of
  its list); the application asks the user for it. Never fill in material properties, dimensions, section properties,
  supports or loads that are not stated, even when a typical value exists.
- Values: `si` in SI units (m, N, N/m, Pa, m^2, m^4, N*m, N*m^2), positive magnitudes; `text` exactly as written; origin "text".
  Use origin "derived" only for an area from a stated diameter (pi d^2/4) and say so in `note`.
- Positions are measured from the left end. Use `frac` for words (midspan 0.5, left end 0, right/free end 1 for a cantilever
  fixed at the left), otherwise `si` in metres; never both.
- Beam loads: `down` true for downward (gravity) loads. A UDL with no stated extent covers the whole beam (record a note).
  Moments: `ccw` true for anticlockwise, null if the sense is not stated.
- Axial loads: `dir` +1 towards +x (right), -1 towards -x, 0 if the text does not say; tensile at the free right end of a bar
  fixed at the left is +1. `x` null if the position is not stated.
- Truss: node coordinates in `coordUnit` (null if the text does not give the unit); members as pairs of node ids; loads Fx, Fy
  in newtons with sign (+x right, +y up).
- Axial segments are lengths of bar with their own section, in series. A load position is not a segment: "a bar 300 mm
  long loaded at its midpoint, 150 mm on each side of the load" is ONE segment of 300 mm with the load at frac 0.5.
- `bcMethod`: "penalty" or "elimination" when the text asks for that method of handling boundary conditions, else null.
- Record in `notes` every reading that needed interpretation. List the requested outputs in `wants`.
Return only the JSON object required by the schema."""


# ---------------------------------------------------------------- configuration

def configured() -> bool:
    if os.environ.get("FEM_STUDIO_AI", "") == "0":
        return False
    try:
        import anthropic  # noqa: F401
    except ImportError:
        return False
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN") or os.environ.get("FEM_STUDIO_AI") == "1")


class InterpretError(Exception):
    def __init__(self, message: str, fix: str, code: str, status: int = 503):
        super().__init__(message)
        self.body = {"error": message, "fix": fix, "code": code}
        self.status = status


def _clean(v: Any) -> Any:
    """Drop null `frac`, `si`, `note` and `label` keys, which mean 'absent' to the frontend."""
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items() if not (x is None and k in ("frac", "si", "note", "label"))}
    if isinstance(v, list):
        return [_clean(x) for x in v]
    return v


def interpret(text: str) -> dict:
    text = (text or "").strip()
    if not text:
        raise InterpretError("No problem text was sent.", "Type the problem description.", "empty", 422)
    if len(text) > MAX_TEXT:
        raise InterpretError(f"The description is longer than {MAX_TEXT} characters.", "Shorten the problem text.", "too_long", 422)
    if not configured():
        raise InterpretError("No AI model is configured on this server.", "Set ANTHROPIC_API_KEY (or run `ant auth login` and set FEM_STUDIO_AI=1), then restart the backend.", "not_configured")

    import anthropic

    client = anthropic.Anthropic()
    try:
        resp = client.beta.messages.create(
            model=MODEL,
            max_tokens=8000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
            system=SYSTEM,
            messages=[{"role": "user", "content": text}],
        )
    except anthropic.AuthenticationError as e:
        raise InterpretError("The AI model rejected the server's credentials.", "Check ANTHROPIC_API_KEY on the server.", "auth") from e
    except anthropic.PermissionDeniedError as e:
        raise InterpretError("This API key may not use the AI model.", "Check the key's permissions.", "permission") from e
    except anthropic.RateLimitError as e:
        raise InterpretError("The AI model is rate-limited right now.", "Wait a moment and try again, or use the local parser.", "rate_limit") from e
    except anthropic.APITimeoutError as e:
        raise InterpretError("The AI model did not answer in time.", "Try again.", "timeout") from e
    except anthropic.APIConnectionError as e:
        raise InterpretError("The AI model could not be reached from the server.", "Check the server's network connection.", "network") from e
    except anthropic.APIStatusError as e:
        raise InterpretError(f"The AI model returned an error ({e.status_code}).", "Try again later.", "api_error") from e

    if resp.stop_reason == "refusal":
        raise InterpretError("The AI model declined to read this text.", "Rephrase the problem, or use the local parser.", "refusal", 422)
    if resp.stop_reason == "max_tokens":
        raise InterpretError("The AI model's answer was cut off.", "Shorten the problem text.", "truncated", 502)
    raw = "".join(b.text for b in resp.content if getattr(b, "type", "") == "text")
    try:
        out = json.loads(raw)
    except json.JSONDecodeError as e:
        raise InterpretError("The AI model's answer was not valid JSON.", "Try again.", "bad_json", 502) from e
    if not isinstance(out, dict):
        raise InterpretError("The AI model's answer had the wrong shape.", "Try again.", "bad_shape", 502)
    return _clean(out)
