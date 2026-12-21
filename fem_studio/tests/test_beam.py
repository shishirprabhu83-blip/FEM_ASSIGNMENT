import math

import pytest

from conftest import approx

KN = {"force": "kN"}


def R(d, node, comp="Ry"):
    return next(r["value"] for r in d["reactions"] if r["node"] == node and r["component"] == comp)


def test_B_cantilever(solve):
    d = solve("beam", {"units": KN, "length": 2, "sections": [{"EI": 800}],
                       "point_loads": [{"x": 2, "P": -10}], "supports": [{"x": 0, "type": "fixed"}]})
    tip = d["nodes"][-1]
    assert approx(tip["v"], -100 / 3, rel=1e-9)  # mm, downward
    assert approx(abs(tip["theta"]), 0.025, rel=1e-9)
    assert approx(abs(R(d, 1, "M")), 20.0, rel=1e-9)
    assert approx(R(d, 1), 10.0, rel=1e-9)
    assert approx(d["summary"]["max_deflection"]["value"], -100 / 3, rel=1e-9)
    assert approx(d["summary"]["max_hogging_moment"]["value"], -20.0, rel=1e-9)
    assert d["checks"]["passed"]


@pytest.mark.parametrize("method", ["elimination", "penalty"])
def test_C_simply_supported_udl(solve, method):
    d = solve("beam", {"units": KN, "options": {"bc_method": method}, "length": 4, "sections": [{"EI": 800}],
                       "udls": [{"x_start": 0, "x_end": 4, "w": -12}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": 4, "type": "roller"}]})
    # one element only: mid-span values come from the within-element recovery
    assert d["summary"]["n_elements"] == 1
    md = d["summary"]["max_deflection"]
    assert approx(md["value"], -50.0, rel=1e-5) and approx(md["x"], 2.0, rel=1e-6)
    mm = d["summary"]["max_sagging_moment"]
    assert approx(mm["value"], 24.0, rel=1e-5) and approx(mm["x"], 2.0, rel=1e-6)
    assert approx(R(d, 1), 24.0, rel=1e-5) and approx(R(d, 2), 24.0, rel=1e-5)
    el = d["elements"][0]
    # {f} = [k]{q} − {f_eq}: end moments of a simply supported span are zero.
    # Skipping −{f_eq} would give ±wL²/12 = ±16 kN·m here.
    assert abs(el["moment_start"]) < 1e-6 and abs(el["moment_end"]) < 1e-6
    assert approx(el["shear_start"], 24.0, rel=1e-5) and approx(el["shear_end"], -24.0, rel=1e-5)
    xs = d["plots"]["bending_moment"]["x"]
    assert len(xs) >= 50
    M_mid = d["plots"]["bending_moment"]["y"][xs.index(2.0)]
    v_mid = d["plots"]["deflection"]["y"][xs.index(2.0)]
    assert approx(M_mid, 24.0, rel=1e-5) and approx(v_mid, -50.0, rel=1e-5)


def test_fixed_fixed_udl(solve):
    w, L, EI = 10e3, 6.0, 5e6
    d = solve("beam", {"length": L, "sections": [{"EI": EI}], "udls": [{"x_start": 0, "x_end": L, "w": -w}],
                       "supports": [{"x": 0, "type": "fixed"}, {"x": L, "type": "fixed"}],
                       "output_units": {"force": "N", "displacement": "m"}})
    assert approx(d["summary"]["max_deflection"]["value"], -w * L ** 4 / (384 * EI), rel=1e-9)
    assert approx(d["summary"]["max_hogging_moment"]["value"], -w * L ** 2 / 12, rel=1e-9)
    assert approx(d["summary"]["max_sagging_moment"]["value"], w * L ** 2 / 24, rel=1e-9)


def test_propped_cantilever(solve):
    w, L = 10.0, 5.0
    d = solve("beam", {"units": KN, "length": L, "sections": [{"EI": 1e4}], "udls": [{"x_start": 0, "x_end": L, "w": -w}],
                       "supports": [{"x": 0, "type": "fixed"}, {"x": L, "type": "roller"}]})
    assert approx(R(d, 2), 3 * w * L / 8, rel=1e-9)
    assert approx(R(d, 1, "M"), w * L ** 2 / 8, rel=1e-9)
    mx = d["summary"]["max_sagging_moment"]
    assert approx(mx["value"], 9 * w * L ** 2 / 128, rel=1e-9) and approx(mx["x"], 5 * L / 8, rel=1e-9)


def test_two_span_continuous(solve):
    w, L = 10.0, 4.0
    d = solve("beam", {"units": KN, "length": 2 * L, "sections": [{"EI": 1e4}],
                       "udls": [{"x_start": 0, "x_end": 2 * L, "w": -w}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": L, "type": "roller"}, {"x": 2 * L, "type": "roller"}]})
    assert approx(R(d, 2), 1.25 * w * L, rel=1e-9)
    assert approx(R(d, 1), 3 * w * L / 8, rel=1e-9)
    assert approx(d["summary"]["max_hogging_moment"]["value"], -w * L ** 2 / 8, rel=1e-9)


def test_overhang_point_load(solve):
    P, EI = 10.0, 1e4
    d = solve("beam", {"units": KN, "length": 6, "sections": [{"EI": EI}], "point_loads": [{"x": 6, "P": -P}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": 4, "type": "roller"}],
                       "output_units": {"displacement": "m"}})
    assert approx(R(d, 1), -0.5 * P, rel=1e-9) and approx(R(d, 2), 1.5 * P, rel=1e-9)
    assert approx(d["nodes"][-1]["v"], -P * 1e3 * 2 ** 2 * (4 + 2) / (3 * EI * 1e3), rel=1e-9)


def test_uvl_triangular(solve):
    w, L = 9.0, 6.0
    d = solve("beam", {"units": KN, "length": L, "sections": [{"EI": 1e4}],
                       "uvls": [{"x_start": 0, "x_end": L, "w_start": 0, "w_end": -w}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": L, "type": "roller"}]})
    assert approx(R(d, 1), w * L / 6, rel=1e-9) and approx(R(d, 2), w * L / 3, rel=1e-9)
    mx = d["summary"]["max_sagging_moment"]
    assert approx(mx["value"], w * L ** 2 / (9 * math.sqrt(3)), rel=1e-9)
    assert approx(mx["x"], L / math.sqrt(3), rel=1e-9)


def test_partial_udl_and_point_moment_create_nodes(solve):
    d = solve("beam", {"units": KN, "length": 10, "sections": [{"EI": 1e4}],
                       "udls": [{"x_start": 2, "x_end": 5, "w": -4}], "point_moments": [{"x": 7, "M": 12}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": 10, "type": "roller"}]})
    assert [n["x"] for n in d["nodes"]] == [0, 2, 5, 7, 10]
    # statics: ΣM about 0: R2·10 − 12·3.5 + 12 = 0 → R2 = 3; R1 = 12 − 3 = 9
    assert approx(R(d, 5), 3.0, rel=1e-9) and approx(R(d, 1), 9.0, rel=1e-9)
    # moment jumps by −12 kN·m across the applied CCW moment at x = 7
    e3, e4 = d["elements"][2], d["elements"][3]
    assert approx(e4["moment_start"] - e3["moment_end"], -12.0, rel=1e-9)


def test_spring_support(solve):
    P, L, EI, k = 10e3, 3.0, 2e6, 1e6
    d = solve("beam", {"length": L, "sections": [{"EI": EI}], "point_loads": [{"x": L, "P": -P}],
                       "supports": [{"x": 0, "type": "fixed"}, {"x": L, "type": "spring", "k_v": k}],
                       "output_units": {"displacement": "m", "force": "N"}})
    assert approx(d["nodes"][-1]["v"], -P / (k + 3 * EI / L ** 3), rel=1e-9)
    assert approx(R(d, 2), k * P / (k + 3 * EI / L ** 3), rel=1e-9)
    assert d["checks"]["passed"]


def test_settlement(solve):
    EI, L, D = 1e7, 5.0, 0.01
    d = solve("beam", {"length": L, "sections": [{"EI": EI}],
                       "supports": [{"x": 0, "type": "fixed"}, {"x": L, "type": "fixed", "settlement": -D}],
                       "output_units": {"force": "N"}})
    assert approx(abs(R(d, 1, "M")), 6 * EI * D / L ** 2, rel=1e-9)
    assert approx(abs(R(d, 1)), 12 * EI * D / L ** 3, rel=1e-9)


def test_bending_stress(solve):
    d = solve("beam", {"units": {"force": "kN", "modulus": "GPa", "inertia": "mm4", "section": "mm"},
                       "length": 4, "sections": [{"E": 200, "I": 4e6, "y_top": 100}],
                       "udls": [{"x_start": 0, "x_end": 4, "w": -12}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": 4, "type": "roller"}]})
    # σ = −M·y/I = −24e3 × 0.1 / 4e-6 = −600 MPa at the top fibre, +600 MPa at the bottom
    assert approx(d["summary"]["max_compressive_bending_stress"]["value"], -600.0, rel=1e-9)
    assert approx(d["summary"]["max_tensile_bending_stress"]["value"], 600.0, rel=1e-9)
    assert d["contour"]["min"] == pytest.approx(-600.0)


def test_bending_strain_plots(solve):
    d = solve("beam", {"units": {"force": "kN", "modulus": "GPa", "inertia": "mm4", "section": "mm"},
                       "length": 4, "sections": [{"E": 200, "I": 4e6, "y_top": 100}],
                       "udls": [{"x_start": 0, "x_end": 4, "w": -12}],
                       "supports": [{"x": 0, "type": "pinned"}, {"x": 4, "type": "roller"}]})
    xs = d["plots"]["bending_strain_top"]["x"]
    i = xs.index(2.0)
    assert approx(d["plots"]["bending_strain_top"]["y"][i], -600e6 / 200e9, rel=1e-9)
    assert approx(d["plots"]["bending_strain_bottom"]["y"][i], 600e6 / 200e9, rel=1e-9)


def test_checks_pass_when_all_nodal_deflections_are_zero(solve):
    # propped cantilever as one element: v1 = v2 = 0, so the compatibility check must be
    # normalised by the in-span deflection, not by the nodal values
    d = solve("beam", {"units": {"force": "kN"}, "length": 6, "sections": [{"EI": 1.2e4}],
                       "uvls": [{"x_start": 0, "x_end": 6, "w_start": 0, "w_end": -20}],
                       "supports": [{"x": 0, "type": "fixed"}, {"x": 6, "type": "roller"}]})
    assert d["checks"]["passed"]
    assert d["checks"]["element_compatibility_relative"] < 1e-9
    assert not [w for w in d["warnings"] if "ompatib" in w]
