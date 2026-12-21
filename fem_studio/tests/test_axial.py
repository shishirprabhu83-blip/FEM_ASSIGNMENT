import pytest

from conftest import approx

SI_KN = {"length": "mm", "force": "kN", "modulus": "GPa", "area": "mm2"}


def stepped_bar(method="elimination"):
    return {
        "units": SI_KN,
        "options": {"bc_method": method},
        "segments": [{"length": 500, "E": 200, "A": 400}, {"length": 500, "E": 200, "A": 200}],
        "point_loads": [{"x": 1000, "P": 20}],
        "supports": [{"x": 0, "type": "fixed"}],
    }


@pytest.mark.parametrize("method", ["elimination", "penalty"])
def test_A_stepped_bar(solve, method):
    d = solve("axial", stepped_bar(method))
    u = [n["u"] for n in d["nodes"]]
    assert approx(u[1], 0.125, rel=1e-5)  # mm
    assert approx(u[2], 0.375, rel=1e-5)
    assert approx(d["elements"][0]["stress"], 50.0, rel=1e-5)  # MPa
    assert approx(d["elements"][1]["stress"], 100.0, rel=1e-5)
    assert len(d["reactions"]) == 1
    assert approx(d["reactions"][0]["value"], -20.0, rel=1e-5)  # kN, opposite to P
    assert d["checks"]["passed"]
    assert [s["number"] for s in d["steps"]] == list(range(1, 11))
    assert approx(d["summary"]["max_stress"]["value"], 100.0, rel=1e-5)


def test_steps_show_substituted_values(solve):
    d = solve("axial", stepped_bar())
    k_step = d["steps"][2]
    assert "Element stiffness" in k_step["title"]
    assert any("1.6e8 N/m" in e for e in k_step["equations"])  # AE/L of element 1
    assert k_step["matrices"][0]["values"] == [[1.6e8, -1.6e8], [-1.6e8, 1.6e8]]
    K = d["steps"][3]["matrices"][0]["values"]
    assert K == [[1.6e8, -1.6e8, 0.0], [-1.6e8, 2.4e8, -8e7], [0.0, -8e7, 8e7]]


def base_bar(**kw):
    p = {"segments": [{"length": 1.0, "E": 200e9, "A": 1e-4}], "supports": [{"x": 0, "type": "fixed"}]}
    p.update(kw)
    return p


def test_gap_closes_and_resolves(solve):
    # P at mid-span, 1 mm gap at the right end; free solution 1.25 mm > 1 mm
    p = base_bar(point_loads=[{"x": 0.5, "P": 50e3}],
                 supports=[{"x": 0, "type": "fixed"}, {"x": 1.0, "type": "gap", "gap": 1.0, "direction": "+x"}])
    p["units"] = {"displacement": "mm"}
    d = solve("axial", p)
    u = [n["u"] for n in d["nodes"]]
    assert approx(u[2], 1.0, rel=1e-9)
    assert approx(u[1], 1.125, rel=1e-9)
    R = {r["node"]: r["value"] for r in d["reactions"]}
    assert approx(R[1], -45.0, rel=1e-9) and approx(R[3], -5.0, rel=1e-9)
    assert d["summary"]["gaps"][0]["closed"] is True
    assert any("gap closes" in t for t in d["steps"][6]["text"])


def penalty_gap_bar(P_kN, gap_mm=0.12):
    """Bar fixed at the left, P at the midpoint, gap at the right: A = 250 mm², E = 200 GPa, 2 × 150 mm."""
    return {"units": {"length": "mm", "force": "kN", "modulus": "GPa", "area": "mm2", "displacement": "mm"},
            "options": {"bc_method": "penalty", "penalty_factor": 1e4},
            "segments": [{"length": 300, "E": 200, "A": 250}],
            "point_loads": [{"x": 150, "P": P_kN}],
            "supports": [{"x": 0, "type": "fixed"}, {"x": 300, "type": "gap", "gap": gap_mm, "direction": "+x"}]}


def test_penalty_gap_closed_shows_hand_working(solve):
    # free u3 = 60e3 / 333333 = 0.18 mm > 0.12 mm, so the wall is reached
    d = solve("axial", penalty_gap_bar(60))
    u = [n["u"] for n in d["nodes"]]
    assert approx(u[1], 0.15, rel=1e-4) and approx(u[2], 0.12, rel=1e-4)
    R = {r["node"]: r["value"] for r in d["reactions"]}
    assert approx(R[1], -50.0, rel=1e-3) and approx(R[3], -10.0, rel=1e-3)
    bc = d["steps"][4]["text"]
    assert any(t.startswith("C = 10000 × max|K_ij| = 10000 × 6.6667e8 = 6.6667e12") for t in bc)
    assert any(t.startswith("Add C to K11") for t in bc) and any(t.startswith("Add C to K33") for t in bc)
    assert [m["name"] for m in d["steps"][5]["matrices"]] == ["K_modified", "F_modified"]
    reac = d["steps"][8]["equations"]
    assert any(e.startswith("R(u1) = −C (u1 − a)") for e in reac) and any(e.startswith("R(u3) = −C (u3 − a)") for e in reac)


def test_penalty_gap_open(solve):
    # P = 16 kN: free u3 = 0.048 mm < 0.12 mm, the wall takes nothing
    d = solve("axial", penalty_gap_bar(16))
    assert d["summary"]["gaps"][0]["closed"] is False
    assert len(d["reactions"]) == 1 and approx(d["reactions"][0]["value"], -16.0, rel=1e-3)
    assert approx(d["nodes"][2]["u"], 0.048, rel=1e-3)


def test_gap_stays_open(solve):
    p = base_bar(point_loads=[{"x": 0.5, "P": 50e3}],
                 supports=[{"x": 0, "type": "fixed"}, {"x": 1.0, "type": "gap", "gap": 2.0}])
    p["units"] = {"displacement": "mm"}
    d = solve("axial", p)
    assert d["summary"]["gaps"][0]["closed"] is False
    assert len(d["reactions"]) == 1 and approx(d["reactions"][0]["value"], -50.0)
    assert approx(d["nodes"][2]["u"], 1.25)


def test_thermal_fixed_fixed(solve):
    p = {"segments": [{"length": 2.0, "E": 200e9, "A": 1e-3, "alpha": 12e-6, "delta_T": 50, "n_elements": 3}],
         "supports": [{"x": 0, "type": "fixed"}, {"x": 2.0, "type": "fixed"}]}
    d = solve("axial", p)
    for e in d["elements"]:
        assert approx(e["stress"], -120.0, rel=1e-9)
        assert e["state"] == "compression"
    assert approx(d["reactions"][0]["value"], 120.0, rel=1e-9)  # kN, wall pushes +x on the left end


def test_self_weight_hanging_bar(solve):
    rho, g, L, E = 7850.0, 9.81, 10.0, 200e9
    p = {"segments": [{"length": L, "E": E, "A": 1e-3, "density": rho}],
         "self_weight": {"direction": "+x", "g": g}, "supports": [{"x": 0, "type": "fixed"}],
         "output_units": {"displacement": "m", "stress": "Pa", "force": "N"}}
    d = solve("axial", p)
    assert approx(d["nodes"][-1]["u"], rho * g * L ** 2 / (2 * E), rel=1e-9)
    # stress varies inside the single element: ρgL at the support, 0 at the free end
    assert approx(d["elements"][0]["stress_start"], rho * g * L, rel=1e-9)
    assert approx(d["elements"][0]["stress_end"], 0.0, abs_=1e-6)
    xs, us = d["plots"]["displacement"]["x"], d["plots"]["displacement"]["y"]
    mid = xs.index(5.0)
    assert approx(us[mid], rho * g * (L * 5 - 12.5) / E, rel=1e-9)  # exact quadratic inside element
    assert approx(d["reactions"][0]["value"], -rho * g * L * 1e-3, rel=1e-9)


def test_uniform_distributed_axial_load(solve):
    q, L, EA = 2e3, 2.0, 200e9 * 1e-4
    p = {"segments": [{"length": L, "E": 200e9, "A": 1e-4}], "distributed_loads": [{"x_start": 0, "x_end": L, "q_start": q}],
         "supports": [{"x": 0, "type": "fixed"}], "output_units": {"displacement": "m", "force": "N"}}
    d = solve("axial", p)
    assert approx(d["nodes"][-1]["u"], q * L ** 2 / (2 * EA), rel=1e-9)
    assert approx(d["reactions"][0]["value"], -q * L, rel=1e-9)
    assert approx(d["elements"][0]["force_start"], q * L, rel=1e-9)
    assert len(d["plots"]["axial_force"]["x"]) >= 50


def test_tapered_bar_converges(solve):
    import math
    A1, A2, E, L, P = 2e-4, 1e-4, 200e9, 1.0, 10e3
    p = {"segments": [{"length": L, "E": E, "A_start": A1, "A_end": A2, "n_elements": 60}],
         "point_loads": [{"x": L, "P": P}], "supports": [{"x": 0, "type": "fixed"}],
         "output_units": {"displacement": "m"}}
    d = solve("axial", p)
    exact = P * L * math.log(A1 / A2) / (E * (A1 - A2))
    assert approx(d["nodes"][-1]["u"], exact, rel=2e-4)


def test_prescribed_displacement(solve):
    p = {"units": {"displacement": "mm"}, "segments": [{"length": 1.0, "E": 200e9, "A": 1e-4, "n_elements": 2}],
         "supports": [{"x": 0, "type": "fixed"}, {"x": 1.0, "type": "displacement", "value": 0.5}]}
    d = solve("axial", p)
    assert approx(d["elements"][0]["stress"], 100.0)  # E δ / L = 200e9 × 0.5e-3 / 1 Pa = 100 MPa
    assert approx(d["nodes"][1]["u"], 0.25)
