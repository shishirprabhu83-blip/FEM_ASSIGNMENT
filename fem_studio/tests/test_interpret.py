"""The optional AI interpreter endpoint: off without a credential, never computes results."""
from fastapi.testclient import TestClient

from app import interpret as ai
from app.main import app

client = TestClient(app)


def test_status_off_without_credentials(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    monkeypatch.delenv("FEM_STUDIO_AI", raising=False)
    r = client.get("/interpret/status")
    assert r.status_code == 200
    assert r.json()["ai"] is False


def test_interpret_reports_not_configured(monkeypatch):
    monkeypatch.setenv("FEM_STUDIO_AI", "0")
    r = client.post("/interpret", json={"text": "A simply supported beam of span 4 m carries 10 kN/m."})
    assert r.status_code == 503
    assert r.json()["code"] == "not_configured"
    assert "fix" in r.json()


def test_rejects_empty_and_long_text(monkeypatch):
    monkeypatch.setenv("FEM_STUDIO_AI", "0")
    assert client.post("/interpret", json={"text": "  "}).json()["code"] == "empty"
    assert client.post("/interpret", json={"text": "x" * (ai.MAX_TEXT + 1)}).json()["code"] == "too_long"


def test_schema_is_closed():
    def walk(s):
        if isinstance(s, dict):
            if s.get("type") == "object":
                assert s["additionalProperties"] is False
                assert set(s["required"]) == set(s["properties"])
            for v in s.values():
                walk(v)
        elif isinstance(s, list):
            for v in s:
                walk(v)
    walk(ai.SCHEMA)


def test_clean_drops_absent_markers():
    assert ai._clean({"x": {"frac": None, "si": 2.0, "text": "2 m"}, "E": None}) == {"x": {"si": 2.0, "text": "2 m"}, "E": None}
