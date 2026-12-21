"""service.handle() (used by the in-browser build) must match the HTTP API exactly."""

import json
from pathlib import Path

import pytest

from app.service import handle

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"


@pytest.mark.parametrize("kind,file", [("axial", "axial_A.json"), ("beam", "beam_C.json"), ("truss", "truss_D.json")])
def test_handle_matches_http(client, kind, file):
    payload = (EXAMPLES / file).read_text()
    http = client.post(f"/solve/{kind}", content=payload, headers={"Content-Type": "application/json"})
    out = json.loads(handle(kind, payload))
    assert out["status"] == http.status_code == 200
    assert out["body"] == http.json()


@pytest.mark.parametrize("kind,payload", [
    ("beam", {"length": -1, "sections": [{"EI": 1e6}], "supports": [{"x": 0, "type": "fixed"}]}),
    ("beam", {"length": 4, "sections": [{"EI": 1e6}], "point_loads": [{"x": 2, "P": -1}],
              "supports": [{"x": 0, "type": "roller"}]}),
])
def test_handle_errors_match_http(client, kind, payload):
    http = client.post(f"/solve/{kind}", json=payload)
    out = json.loads(handle(kind, json.dumps(payload)))
    assert out["status"] == http.status_code == 422
    assert out["body"] == http.json()


def test_handle_unknown_module():
    out = json.loads(handle("plate", "{}"))
    assert out["status"] == 404 and out["body"]["fix"]
