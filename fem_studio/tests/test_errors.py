"""Bad models must give HTTP 422 with a clear message and a fix, never NaN or made-up numbers."""


def post(client, kind, payload):
    r = client.post(f"/solve/{kind}", json=payload)
    assert r.status_code == 422, r.text
    body = r.json()
    assert body["error"] and body["fix"]
    return body


def test_beam_unstable_single_roller(client):
    b = post(client, "beam", {"length": 4, "sections": [{"EI": 1e6}], "point_loads": [{"x": 2, "P": -1}],
                              "supports": [{"x": 0, "type": "roller"}]})
    assert b["code"] == "unstable" and "mechanism" in b["error"].lower()


def test_truss_mechanism_square_without_diagonal(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 1, "y": 0}, {"id": 3, "x": 1, "y": 1}, {"id": 4, "x": 0, "y": 1}],
        "members": [{"start": 1, "end": 2, "E": 1e9, "A": 1e-3}, {"start": 2, "end": 3, "E": 1e9, "A": 1e-3},
                    {"start": 3, "end": 4, "E": 1e9, "A": 1e-3}, {"start": 4, "end": 1, "E": 1e9, "A": 1e-3}],
        "loads": [{"node": 3, "Fx": 1000}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "roller_x"}]})
    assert b["code"] == "unstable"


def test_truss_collinear_mechanism(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 1, "y": 0}, {"id": 3, "x": 2, "y": 0}],
        "members": [{"start": 1, "end": 2, "E": 1e9, "A": 1e-3}, {"start": 2, "end": 3, "E": 1e9, "A": 1e-3}],
        "loads": [{"node": 2, "Fy": -1000}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 3, "type": "pin"}]})
    assert b["code"] == "unstable" and "u2y" in b["error"]


def test_zero_length_member(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 1, "y": 0}],
        "members": [{"start": 1, "end": 1, "E": 1e9, "A": 1e-3}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "pin"}]})
    assert b["code"] == "zero_length"


def test_coincident_nodes(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 0, "y": 0}, {"id": 3, "x": 1, "y": 0}],
        "members": [{"start": 1, "end": 2, "E": 1e9, "A": 1e-3}, {"start": 2, "end": 3, "E": 1e9, "A": 1e-3}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 3, "type": "pin"}]})
    assert b["code"] == "duplicate_node"


def test_negative_modulus(client):
    b = post(client, "axial", {"segments": [{"length": 1, "E": -200e9, "A": 1e-4}], "supports": [{"x": 0, "type": "fixed"}]})
    assert b["code"] == "invalid_input"
    assert b["issues"][0]["field"] == "segments.0.E"
    assert "greater than 0" in b["issues"][0]["message"]


def test_missing_area(client):
    b = post(client, "axial", {"segments": [{"length": 1, "E": 200e9}], "supports": [{"x": 0, "type": "fixed"}]})
    assert "area missing" in b["error"]


def test_missing_flexural_rigidity(client):
    b = post(client, "beam", {"length": 2, "sections": [{"E": 200e9}], "supports": [{"x": 0, "type": "fixed"}]})
    assert "flexural rigidity missing" in b["error"]


def test_zero_length_segment(client):
    b = post(client, "axial", {"segments": [{"length": 0, "E": 200e9, "A": 1e-4}], "supports": [{"x": 0, "type": "fixed"}]})
    assert b["issues"][0]["field"] == "segments.0.length"


def test_load_outside_beam(client):
    b = post(client, "beam", {"length": 2, "sections": [{"EI": 1e6}], "point_loads": [{"x": 3, "P": -1}],
                              "supports": [{"x": 0, "type": "fixed"}]})
    assert b["code"] == "bad_position"


def test_bar_with_only_a_gap_is_unstable(client):
    b = post(client, "axial", {"segments": [{"length": 1, "E": 200e9, "A": 1e-4}],
                               "point_loads": [{"x": 0, "P": 100}],
                               "supports": [{"x": 1, "type": "gap", "gap": 0.001}]})
    assert b["code"] == "unstable" and "gap" in b["fix"]


def test_unconnected_truss_node(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 1, "y": 0}, {"id": 3, "x": 5, "y": 5}],
        "members": [{"start": 1, "end": 2, "E": 1e9, "A": 1e-3}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "pin"}]})
    assert b["code"] == "unconnected_node"


def test_unknown_node_reference(client):
    b = post(client, "truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 1, "y": 0}],
        "members": [{"start": 1, "end": 9, "E": 1e9, "A": 1e-3}],
        "supports": [{"node": 1, "type": "pin"}]})
    assert b["code"] == "unknown_node"


def test_sections_must_cover_beam(client):
    b = post(client, "beam", {"length": 4, "sections": [{"x_start": 0, "x_end": 3, "EI": 1e6}],
                              "supports": [{"x": 0, "type": "fixed"}]})
    assert b["code"] == "bad_section"


def test_misspelt_field_is_rejected(client):
    b = post(client, "beam", {"length": 4, "sections": [{"EI": 1e6}], "suports": [],
                              "supports": [{"x": 0, "type": "fixed"}]})
    assert b["code"] == "invalid_input"
