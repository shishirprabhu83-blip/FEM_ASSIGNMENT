import json
import math

import pytest
from fastapi.testclient import TestClient

from app.main import app


def _no_nan(_):
    raise AssertionError("response contains NaN or Infinity")


@pytest.fixture(scope="session")
def client():
    return TestClient(app)


@pytest.fixture
def solve(client):
    """POST a problem, assert HTTP 200 and that the JSON has no NaN/inf."""

    def _solve(kind, payload, status=200):
        r = client.post(f"/solve/{kind}", json=payload)
        assert r.status_code == status, r.text
        return json.loads(r.text, parse_constant=_no_nan)

    return _solve


def approx(a, b, rel=1e-6, abs_=1e-9):
    return math.isclose(a, b, rel_tol=rel, abs_tol=abs_)
