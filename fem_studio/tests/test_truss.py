import math

import pytest

from conftest import approx


def truss_D(method="elimination", support3=None):
    p = {"units": {"force": "kN", "modulus": "GPa", "area": "mm2"}, "options": {"bc_method": method},
         "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 0, "y": 3}, {"id": 3, "x": 4, "y": 0}],
         "members": [{"start": 1, "end": 3, "E": 200, "A": 500}, {"start": 2, "end": 3, "E": 200, "A": 500}],
         "loads": [{"node": 3, "Fy": -30}],
         "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "pin"}]}
    if support3:
        p["supports"].append(support3)
    return p


@pytest.mark.parametrize("method", ["elimination", "penalty"])
def test_D_two_bar_truss(solve, method):
    d = solve("truss", truss_D(method))
    m13, m23 = d["elements"]
    assert approx(m13["force"], -40.0, rel=1e-5) and m13["label"] == "compression"
    assert approx(m23["force"], 50.0, rel=1e-5) and m23["label"] == "tension"
    n3 = d["nodes"][2]
    assert approx(n3["ux"], -1.6, rel=1e-5) and approx(n3["uy"], -6.3, rel=1e-5)
    assert approx(m23["stress"], 100.0, rel=1e-5) and approx(m13["stress"], -80.0, rel=1e-5)
    assert d["checks"]["passed"]
    assert [s["number"] for s in d["steps"]] == list(range(1, 11))


def simple_triangle(support2):
    return {"nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 4, "y": 1}, {"id": 3, "x": 2, "y": 3}],
            "members": [{"start": 1, "end": 2, "E": 200e9, "A": 1e-3}, {"start": 1, "end": 3, "E": 200e9, "A": 1e-3},
                        {"start": 2, "end": 3, "E": 200e9, "A": 1e-3}],
            "loads": [{"node": 3, "Fx": 5e3, "Fy": -20e3}],
            "supports": [{"node": 1, "type": "pin"}, support2]}


@pytest.mark.parametrize("equiv,incl", [({"node": 2, "type": "roller_x"}, 0.0),
                                        ({"node": 2, "type": "roller_y"}, 90.0)])
def test_inclined_roller_matches_axis_rollers(solve, equiv, incl):
    a = solve("truss", simple_triangle(equiv))
    b = solve("truss", simple_triangle({"node": 2, "type": "inclined_roller", "angle_deg": incl}))
    for ea, eb in zip(a["elements"], b["elements"]):
        assert approx(ea["force"], eb["force"], rel=1e-9, abs_=1e-9)


def test_inclined_roller_30deg(solve):
    d = solve("truss", simple_triangle({"node": 2, "type": "inclined_roller", "angle_deg": 30}))
    n2 = d["nodes"][1]
    th = math.radians(30)
    # no displacement normal to the surface
    assert abs(-math.sin(th) * n2["ux"] + math.cos(th) * n2["uy"]) < 1e-9
    r2 = next(r for r in d["reactions"] if r["node"] == 2)
    # reaction acts along the surface normal (−sin, cos)
    assert approx(r2["Rx"], -math.sin(th) * r2["Rn"], rel=1e-9)
    assert approx(r2["Ry"], math.cos(th) * r2["Rn"], rel=1e-9)
    assert d["checks"]["passed"]


def test_zero_force_members(solve):
    d = solve("truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 4, "y": 0}, {"id": 3, "x": 4, "y": 3}],
        "members": [{"id": 1, "start": 1, "end": 2, "E": 200e9, "A": 1e-3},
                    {"id": 2, "start": 2, "end": 3, "E": 200e9, "A": 1e-3},
                    {"id": 3, "start": 1, "end": 3, "E": 200e9, "A": 1e-3}],
        "loads": [{"node": 2, "Fx": 10e3}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "roller_x"}]})
    labels = {e["id"]: e["label"] for e in d["elements"]}
    assert labels == {1: "tension", 2: "zero-force", 3: "zero-force"}
    assert d["summary"]["zero_force_members"] == [2, 3]
    assert approx(d["elements"][0]["force"], 10.0)


def test_member_temperature_between_pins(solve):
    E, A, a, dT = 200e9, 1e-3, 12e-6, 40.0
    d = solve("truss", {
        "nodes": [{"id": 1, "x": 0, "y": 0}, {"id": 2, "x": 3, "y": 4}],
        "members": [{"start": 1, "end": 2, "E": E, "A": A, "alpha": a, "delta_T": dT}],
        "supports": [{"node": 1, "type": "pin"}, {"node": 2, "type": "pin"}],
        "output_units": {"force": "N"}})
    assert approx(d["elements"][0]["force"], -E * A * a * dT, rel=1e-9)
    assert d["elements"][0]["label"] == "compression"


def test_thermal_in_determinate_truss_gives_no_force(solve):
    p = simple_triangle({"node": 2, "type": "roller_x"})
    p["loads"] = []
    p["members"][0].update({"alpha": 12e-6, "delta_T": 30})
    d = solve("truss", p)
    assert all(e["label"] == "zero-force" for e in d["elements"])
    L12 = math.hypot(4, 1)  # member 1-2 elongates freely; node 2 slides along x
    assert approx(d["nodes"][1]["ux"], 12e-6 * 30 * L12 ** 2 / 4 * 1e3, rel=1e-9)  # mm


def test_prescribed_support_displacement(solve):
    p = truss_D(support3={"node": 3, "type": "displacement", "uy": -2.0})
    p["units"]["displacement"] = "mm"
    p["loads"] = []
    d = solve("truss", p)
    assert approx(d["nodes"][2]["uy"], -2.0, rel=1e-12)
    assert d["checks"]["passed"]
