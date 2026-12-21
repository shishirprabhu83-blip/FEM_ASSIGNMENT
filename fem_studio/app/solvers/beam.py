"""Euler-Bernoulli beam: 2-node element, DOFs (v, θ) per node.

k = (EI/L³) [[12, 6L, −12, 6L], [6L, 4L², −6L, 2L²], [−12, −6L, 12, −6L], [6L, 2L², −6L, 4L²]]

Distributed loads (UDL and UVL, linear w from w_i to w_j over an element)
become consistent nodal loads
  f_eq = [L(7w_i + 3w_j)/20, L²(3w_i + 2w_j)/60, L(3w_i + 7w_j)/20, −L²(2w_i + 3w_j)/60].

End forces are {f} = [k]{q} − {f_eq}  (forces/moments the nodes exert on
the element). Inside the element, with s from the left node:
  V(s) = f1 + ∫w ds,   M(s) = −f2 + ∫V ds   (sagging positive),
  θ(s) = θ1 + ∫M/EI ds, v(s) = v1 + ∫θ ds.
These are exact polynomials, so shear, moment, slope and deflection between
nodes include the load acting inside the element.
"""

from __future__ import annotations

from typing import Dict, List

import numpy as np
from numpy.polynomial import Polynomial as Poly

from ..core.fem import (assemble, assemble_vector, equilibrium_entry, merge_points, node_at,
                        solve_system, to_json)
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table
from ..errors import FEMError
from ..schemas import BeamRequest
from ..units import Converter


def beam_k(EI: float, L: float) -> np.ndarray:
    return EI / L ** 3 * np.array([
        [12.0, 6 * L, -12.0, 6 * L],
        [6 * L, 4 * L ** 2, -6 * L, 2 * L ** 2],
        [-12.0, -6 * L, 12.0, -6 * L],
        [6 * L, 2 * L ** 2, -6 * L, 4 * L ** 2],
    ])


def beam_feq(wa: float, wb: float, L: float) -> np.ndarray:
    return np.array([
        L * (7 * wa + 3 * wb) / 20,
        L ** 2 * (3 * wa + 2 * wb) / 60,
        L * (3 * wa + 7 * wb) / 20,
        -L ** 2 * (2 * wa + 3 * wb) / 60,
    ])


def _extreme_points(p: Poly, L: float, s: np.ndarray) -> np.ndarray:
    """Sample points plus interior stationary points of p on [0, L]."""
    d = p.deriv()
    extra = []
    if d.degree() >= 1 or np.any(d.coef != 0):
        try:
            for r in d.roots():
                if abs(r.imag) < 1e-12 * max(L, 1.0) and 0.0 < r.real < L:
                    extra.append(r.real)
        except np.linalg.LinAlgError:
            pass
    return np.concatenate([s, np.array(extra, dtype=float)])


def solve(req: BeamRequest) -> dict:
    cv = Converter(req.units, req.output_units)
    warnings: List[str] = []
    steps = StepLog()
    opt = req.options
    Ltot = cv.length(req.length)
    tol = 1e-9 * Ltot

    def check_x(x: float, what: str) -> None:
        if x < -tol or x > Ltot + tol:
            raise FEMError(
                f"{what} at x = {fmt(cv.o_length(x))} {cv.u_length} lies outside the beam (0 to "
                f"{fmt(cv.o_length(Ltot))} {cv.u_length}).", "Give a position between 0 and the beam length.",
                "bad_position")

    # ------------------------------------------------------------ sections
    secs = []
    for k, s in enumerate(req.sections, 1):
        a = cv.length(s.x_start)
        b = cv.length(s.x_end) if s.x_end is not None else Ltot
        if b <= a + tol:
            raise FEMError(f"Section {k} has x_end ≤ x_start.", "Give each section a positive length.", "bad_section")
        E = cv.modulus(s.E) if s.E is not None else None
        I = cv.inertia(s.I) if s.I is not None else None
        if s.EI is not None:
            EI = cv.flexural_rigidity(s.EI)
            if E is not None and I is not None and abs(E * I - EI) > 1e-6 * EI:
                raise FEMError(f"Section {k}: E×I = {fmt(E * I)} N·m² does not match EI = {fmt(EI)} N·m².",
                               "Give either E and I, or EI, or make them consistent.", "inconsistent_EI")
        else:
            EI = E * I
        yt = cv.section(s.y_top) if s.y_top is not None else None
        yb = cv.section(s.y_bottom) if s.y_bottom is not None else yt
        secs.append(dict(id=k, a=a, b=b, E=E, I=I, EI=EI, yt=yt, yb=yb))
    secs.sort(key=lambda d: d["a"])
    if abs(secs[0]["a"]) > tol or abs(secs[-1]["b"] - Ltot) > tol or any(
            abs(secs[i]["b"] - secs[i + 1]["a"]) > tol for i in range(len(secs) - 1)):
        raise FEMError(
            "Beam sections must cover the beam from 0 to L with no gaps or overlaps.",
            "Make the first section start at 0, each section start where the previous one ends, "
            "and the last section end at the beam length.", "bad_section")
    stress_ok = all(s["I"] is not None and s["yt"] is not None for s in secs)
    if not stress_ok:
        warnings.append("Bending stress needs I and y_top (and y_bottom if unsymmetric) for every section; "
                        "it is not reported.")

    # ------------------------------------------------------------ loads
    pls = [(cv.length(p.x), cv.force(p.P)) for p in req.point_loads]
    pms = [(cv.length(m.x), cv.moment(m.M)) for m in req.point_moments]
    dls = [(cv.length(d.x_start), cv.length(d.x_end), cv.dist_load(d.w), cv.dist_load(d.w), "UDL") for d in req.udls]
    dls += [(cv.length(d.x_start), cv.length(d.x_end), cv.dist_load(d.w_start), cv.dist_load(d.w_end), "UVL")
            for d in req.uvls]
    for x, _ in pls:
        check_x(x, "A point load")
    for x, _ in pms:
        check_x(x, "A point moment")
    for a, b, _, _, kind in dls:
        check_x(a, f"A {kind} start")
        check_x(b, f"A {kind} end")
    sups = []
    for s in req.supports:
        x = cv.length(s.x)
        check_x(x, f"A '{s.type}' support")
        sups.append((x, s))

    # ------------------------------------------------------------ nodes and elements
    pts = [0.0, Ltot] + [s["a"] for s in secs] + [s["b"] for s in secs]
    pts += [x for x, _ in pls] + [x for x, _ in pms] + [x for x, _ in sups]
    for a, b, *_ in dls:
        pts += [a, b]
    xs = merge_points(pts, tol)
    nn, ne = len(xs), len(xs) - 1
    labels = []
    for i in range(nn):
        labels += [f"v{i + 1}", f"θ{i + 1}"]

    elems = []
    for e in range(ne):
        xa, xb = xs[e], xs[e + 1]
        L = xb - xa
        mid = 0.5 * (xa + xb)
        sec = next(s for s in secs if s["a"] - tol <= mid <= s["b"] + tol)
        wa = wb = 0.0
        for a, b, w1, w2, _ in dls:
            if a <= xa + tol and b >= xb - tol:
                wa += w1 + (w2 - w1) * (xa - a) / (b - a)
                wb += w1 + (w2 - w1) * (xb - a) / (b - a)
        ke = beam_k(sec["EI"], L)
        feq = beam_feq(wa, wb, L)
        elems.append(dict(id=e + 1, n=(e, e + 1), dofs=[2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3], xa=xa, xb=xb,
                          L=L, sec=sec, EI=sec["EI"], wa=wa, wb=wb, ke=ke, feq=feq))

    # ------------------------------------------------------------ assembly
    ndof = 2 * nn
    K = np.zeros((ndof, ndof))
    F_node = np.zeros(ndof)
    F_eq = np.zeros(ndof)
    for el in elems:
        assemble(K, el["ke"], el["dofs"])
        assemble_vector(F_eq, el["feq"], el["dofs"])
    for x, P in pls:
        F_node[2 * node_at(xs, x)] += P
    for x, M in pms:
        F_node[2 * node_at(xs, x) + 1] += M
    F = F_node + F_eq

    # ------------------------------------------------------------ supports
    presc: Dict[int, float] = {}
    springs = []
    sup_by_node = {}
    K_springs = np.zeros(ndof)
    for x, s in sups:
        i = node_at(xs, x)
        if i in sup_by_node:
            raise FEMError(f"Two supports are defined at node {i + 1} (x = {fmt(cv.o_length(xs[i]))} {cv.u_length}).",
                           "Keep one support per position.", "duplicate_support")
        sup_by_node[i] = s
        if s.type == "fixed":
            presc[2 * i] = cv.disp(s.settlement)
            presc[2 * i + 1] = s.rotation
        elif s.type in ("pinned", "roller", "settlement"):
            presc[2 * i] = cv.disp(s.settlement)
        else:
            kv = cv.spring_trans(s.k_v or 0.0)
            kt = cv.spring_rot(s.k_theta or 0.0)
            K_springs[2 * i] += kv
            K_springs[2 * i + 1] += kt
            springs.append(dict(node=i, kv=kv, kt=kt))
    K_total = K + np.diag(K_springs)
    if not presc:
        if not springs:
            raise FEMError("No supports were given.", "Add supports.", "unstable")
        # springs alone may hold the beam; solve_system needs at least one prescribed DOF, so solve directly.
    if presc:
        sol = solve_system(K_total, F, presc, labels, opt.bc_method, opt.penalty_factor, warnings)
    else:
        sol = _solve_springs_only(K_total, F, labels, warnings)
    u = sol.u

    # ------------------------------------------------------------ element recovery
    npts = opt.points_per_element
    P = {k: [] for k in ("x", "v", "theta", "V", "M", "st", "sb", "et", "eb")}
    strain_ok = stress_ok and all(s["E"] is not None for s in secs)
    contour_el = []
    el_out = []
    mismatch_v = mismatch_t = 0.0  # |v(L) − v_j|, |θ(L) − θ_j| from integrating M/EI along each element
    vmax_span = tmax_span = 0.0
    ext = {k: [] for k in ("v", "theta", "M", "V", "st", "sb")}  # (value, x) candidates
    for el in elems:
        L = el["L"]
        qv = u[el["dofs"]]
        f = el["ke"] @ qv - el["feq"]
        W = Poly([el["wa"], (el["wb"] - el["wa"]) / L])
        Vp = f[0] + W.integ(lbnd=0)
        Mp = -f[1] + Vp.integ(lbnd=0)
        Tp = qv[1] + Mp.integ(lbnd=0) / el["EI"]
        vp = qv[0] + Tp.integ(lbnd=0)
        mismatch_v = max(mismatch_v, abs(vp(L) - qv[2]))
        mismatch_t = max(mismatch_t, abs(Tp(L) - qv[3]))
        s = np.linspace(0.0, L, npts)
        x = el["xa"] + s
        vmax_span = max(vmax_span, float(np.max(np.abs(vp(s)))))
        tmax_span = max(tmax_span, float(np.max(np.abs(Tp(s)))))
        P["x"] += list(cv.o_length(x))
        P["v"] += list(cv.o_disp(vp(s)))
        P["theta"] += list(Tp(s))
        P["V"] += list(cv.o_force(Vp(s)))
        P["M"] += list(cv.o_moment(Mp(s)))
        sec = el["sec"]
        for key, poly in (("v", vp), ("theta", Tp), ("M", Mp), ("V", Vp)):
            ss = _extreme_points(poly, L, s)
            ext[key] += [(float(poly(t)), el["xa"] + t) for t in ss]
        res = dict(f=f, q=qv, V1=f[0], M1=-f[1], V2=-f[2], M2=f[3])
        if stress_ok:
            st = -Mp(s) * sec["yt"] / sec["I"]
            sb = Mp(s) * sec["yb"] / sec["I"]
            P["st"] += list(cv.o_stress(st))
            P["sb"] += list(cv.o_stress(sb))
            if strain_ok:
                P["et"] += list(st / sec["E"])
                P["eb"] += list(sb / sec["E"])
            ssm = _extreme_points(Mp, L, s)
            ext["st"] += [(float(-Mp(t) * sec["yt"] / sec["I"]), el["xa"] + t) for t in ssm]
            ext["sb"] += [(float(Mp(t) * sec["yb"] / sec["I"]), el["xa"] + t) for t in ssm]
            contour_el.append({"element": el["id"], "x": cv.o_length(x), "values": cv.o_stress(st),
                               "min": cv.o_stress(float(st.min())), "max": cv.o_stress(float(st.max()))})
        else:
            Ms = Mp(s)
            contour_el.append({"element": el["id"], "x": cv.o_length(x), "values": cv.o_moment(Ms),
                               "min": cv.o_moment(float(Ms.min())), "max": cv.o_moment(float(Ms.max()))})
        el["res"] = res
        item = {
            "id": el["id"], "nodes": [el["n"][0] + 1, el["n"][1] + 1], "section": sec["id"],
            "x_start": cv.o_length(el["xa"]), "x_end": cv.o_length(el["xb"]), "length": cv.o_length(L),
            "EI": cv.o_rigidity(el["EI"]), "EI_unit": f"{cv.u_force}·{cv.u_length}²",
            "w_start": cv.o_dist_load(el["wa"]), "w_end": cv.o_dist_load(el["wb"]),
            "w_unit": f"{cv.u_force}/{cv.u_length}",
            "end_forces": {"V_i": cv.o_force(f[0]), "M_i": cv.o_moment(f[1]),
                           "V_j": cv.o_force(f[2]), "M_j": cv.o_moment(f[3])},
            "shear_start": cv.o_force(res["V1"]), "shear_end": cv.o_force(res["V2"]),
            "moment_start": cv.o_moment(res["M1"]), "moment_end": cv.o_moment(res["M2"]),
        }
        if stress_ok:
            item["stress_top_start"] = cv.o_stress(-res["M1"] * sec["yt"] / sec["I"])
            item["stress_top_end"] = cv.o_stress(-res["M2"] * sec["yt"] / sec["I"])
            item["stress_bottom_start"] = cv.o_stress(res["M1"] * sec["yb"] / sec["I"])
            item["stress_bottom_end"] = cv.o_stress(res["M2"] * sec["yb"] / sec["I"])
        el_out.append(item)
    # relative to the largest deflection / slope anywhere on the span (nodal values can all be zero)
    compat = max(mismatch_v / vmax_span if vmax_span > 0 else 0.0,
                 mismatch_t / tmax_span if tmax_span > 0 else 0.0)
    if compat > 1e-6:
        warnings.append(f"Element end compatibility mismatch {compat:.2e} (relative); check the model.")

    # ------------------------------------------------------------ reactions
    reactions = []
    Ry_total = 0.0
    Mo_total = 0.0
    for i, s in sorted(sup_by_node.items()):
        if s.type == "spring":
            continue
        Rv = float(sol.R[2 * i])
        Ry_total += Rv
        Mo_total += Rv * xs[i]
        reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": s.type, "component": "Ry",
                          "value": cv.o_force(Rv), "unit": cv.u_force})
        if s.type == "fixed":
            Rm = float(sol.R[2 * i + 1])
            Mo_total += Rm
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": s.type, "component": "M",
                              "value": cv.o_moment(Rm), "unit": cv.u_moment})
    for sp in springs:
        i = sp["node"]
        if sp["kv"] > 0:
            Rv = -sp["kv"] * u[2 * i]
            Ry_total += Rv
            Mo_total += Rv * xs[i]
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": "spring", "component": "Ry",
                              "value": cv.o_force(Rv), "unit": cv.u_force})
        if sp["kt"] > 0:
            Rm = -sp["kt"] * u[2 * i + 1]
            Mo_total += Rm
            reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": "spring", "component": "M",
                              "value": cv.o_moment(Rm), "unit": cv.u_moment})

    # ------------------------------------------------------------ equilibrium (actual loads, not equivalents)
    Fy_app = sum(P_ for _, P_ in pls)
    Mo_app = sum(P_ * x for x, P_ in pls) + sum(M for _, M in pms)
    for a, b, w1, w2, _ in dls:
        span = b - a
        wl = Poly([w1, (w2 - w1) / span])  # w(t), t measured from the load start
        Fy_app += float(wl.integ(lbnd=0)(span))
        Mo_app += float((wl * Poly([a, 1.0])).integ(lbnd=0)(span))
    ref_F = sum(abs(P_) for _, P_ in pls) + sum(abs(w1 + w2) / 2 * (b - a) for a, b, w1, w2, _ in dls) \
        + sum(abs(float(sol.R[d])) for d in sol.fixed if d % 2 == 0) \
        + sum(abs(sp["kv"] * u[2 * sp["node"]]) for sp in springs)
    ref_M = ref_F * Ltot + sum(abs(M) for _, M in pms) + sum(abs(float(sol.R[d])) for d in sol.fixed if d % 2 == 1) \
        + sum(abs(sp["kt"] * u[2 * sp["node"] + 1]) for sp in springs)
    eq_f = equilibrium_entry("ΣFy = 0", Fy_app, Ry_total, cv.o_force, ref_F)
    eq_m = equilibrium_entry("ΣM about x = 0 (CCW +)", Mo_app, Mo_total, cv.o_moment, ref_M)
    max_rel = max(eq_f["relative_residual"], eq_m["relative_residual"])
    checks = {"equilibrium": [eq_f, eq_m], "max_relative_residual": max_rel,
              "free_dof_relative_residual": sol.free_residual,
              "element_compatibility_relative": compat, "passed": max_rel < 1e-6 and compat < 1e-6}
    if max_rel >= 1e-6:
        warnings.append(f"Equilibrium residual is large (relative {max_rel:.2e}).")

    # ------------------------------------------------------------ summary
    def pick(key, fn):
        val, x = fn(ext[key], key=lambda t: t[0]) if fn is not None else max(ext[key], key=lambda t: abs(t[0]))
        return val, x

    v_val, v_x = pick("v", None)
    t_val, t_x = pick("theta", None)
    Mp_val, Mp_x = pick("M", max)
    Mn_val, Mn_x = pick("M", min)
    V_val, V_x = pick("V", None)
    summary = {
        "max_deflection": {"value": cv.o_disp(v_val), "unit": cv.u_disp, "x": cv.o_length(v_x)},
        "max_slope": {"value": t_val, "unit": "rad", "x": cv.o_length(t_x)},
        "max_sagging_moment": {"value": cv.o_moment(max(Mp_val, 0.0)), "unit": cv.u_moment, "x": cv.o_length(Mp_x)},
        "max_hogging_moment": {"value": cv.o_moment(min(Mn_val, 0.0)), "unit": cv.u_moment, "x": cv.o_length(Mn_x)},
        "max_abs_moment": {"value": cv.o_moment(Mp_val if abs(Mp_val) >= abs(Mn_val) else Mn_val), "unit": cv.u_moment,
                           "x": cv.o_length(Mp_x if abs(Mp_val) >= abs(Mn_val) else Mn_x)},
        "max_shear": {"value": cv.o_force(V_val), "unit": cv.u_force, "x": cv.o_length(V_x)},
        "length": {"value": cv.o_length(Ltot), "unit": cv.u_length},
        "n_nodes": nn, "n_elements": ne,
    }
    if stress_ok:
        st_max = max(ext["st"] + ext["sb"], key=lambda t: t[0])
        st_min = min(ext["st"] + ext["sb"], key=lambda t: t[0])
        summary["max_tensile_bending_stress"] = {"value": cv.o_stress(max(st_max[0], 0.0)), "unit": cv.u_stress,
                                                 "x": cv.o_length(st_max[1])}
        summary["max_compressive_bending_stress"] = {"value": cv.o_stress(min(st_min[0], 0.0)), "unit": cv.u_stress,
                                                     "x": cv.o_length(st_min[1])}

    nodes_out = [{"id": i + 1, "x": cv.o_length(xs[i]), "v": cv.o_disp(u[2 * i]), "theta": u[2 * i + 1],
                  "restrained_v": (2 * i) in presc, "restrained_theta": (2 * i + 1) in presc} for i in range(nn)]

    plots = {
        "deflection": {"x": P["x"], "y": P["v"], "x_label": "x", "x_unit": cv.u_length,
                       "y_label": "Deflection v", "y_unit": cv.u_disp},
        "slope": {"x": P["x"], "y": P["theta"], "x_label": "x", "x_unit": cv.u_length,
                  "y_label": "Slope θ", "y_unit": "rad"},
        "shear_force": {"x": P["x"], "y": P["V"], "x_label": "x", "x_unit": cv.u_length,
                        "y_label": "Shear force V", "y_unit": cv.u_force},
        "bending_moment": {"x": P["x"], "y": P["M"], "x_label": "x", "x_unit": cv.u_length,
                           "y_label": "Bending moment M (sagging +)", "y_unit": cv.u_moment},
    }
    if stress_ok:
        plots["bending_stress_top"] = {"x": P["x"], "y": P["st"], "x_label": "x", "x_unit": cv.u_length,
                                       "y_label": "Bending stress, top fibre", "y_unit": cv.u_stress}
        plots["bending_stress_bottom"] = {"x": P["x"], "y": P["sb"], "x_label": "x", "x_unit": cv.u_length,
                                          "y_label": "Bending stress, bottom fibre", "y_unit": cv.u_stress}
        if strain_ok:
            plots["bending_strain_top"] = {"x": P["x"], "y": P["et"], "x_label": "x", "x_unit": cv.u_length,
                                           "y_label": "Bending strain, top fibre", "y_unit": "-"}
            plots["bending_strain_bottom"] = {"x": P["x"], "y": P["eb"], "x_label": "x", "x_unit": cv.u_length,
                                              "y_label": "Bending strain, bottom fibre", "y_unit": "-"}
        allv = P["st"] + P["sb"]
        contour = {"quantity": "bending stress, top fibre (σ = −M·y/I)", "unit": cv.u_stress, "elements": contour_el,
                   "min": min(P["st"]), "max": max(P["st"]), "overall_min": min(allv), "overall_max": max(allv)}
    else:
        contour = {"quantity": "bending moment", "unit": cv.u_moment, "elements": contour_el,
                   "min": min(P["M"]), "max": max(P["M"])}

    _beam_steps(steps, cv, secs, xs, elems, pls, pms, dls, K, K_springs, F, F_node, F_eq, sol, labels,
                sup_by_node, springs, reactions, eq_f, eq_m, Ltot, stress_ok)

    return to_json({
        "problem": "beam", "units": cv.labels(), "summary": summary, "nodes": nodes_out, "elements": el_out,
        "reactions": reactions, "steps": steps.items, "plots": plots, "contour": contour, "checks": checks,
        "warnings": warnings,
    })


def _solve_springs_only(K, F, labels, warnings):
    """Beam held only by springs: no prescribed DOFs, solve the full system."""
    from ..core.fem import LinearSolution, check_stability
    check_stability(K, labels, warnings)
    try:
        u = np.linalg.solve(K, F)
    except np.linalg.LinAlgError as exc:
        raise FEMError("The stiffness matrix is singular.", "Add supports.", "singular") from exc
    return LinearSolution(u=u, R=np.zeros_like(F), free=list(range(len(F))), fixed=[], method="none",
                          reduced_K=K, reduced_F=F, reduced_labels=list(labels))


def _beam_steps(steps, cv, secs, xs, elems, pls, pms, dls, K, K_springs, F, F_node, F_eq, sol, labels,
                sup_by_node, springs, reactions, eq_f, eq_m, Ltot, stress_ok):
    nn = len(xs)
    sec_rows = [[s["id"], fmt(s["a"]), fmt(s["b"]), fmt(s["E"]) if s["E"] else "-", fmt(s["I"]) if s["I"] else "-",
                 fmt(s["EI"]), fmt(s["yt"]) if s["yt"] else "-", fmt(s["yb"]) if s["yb"] else "-"] for s in secs]
    load_rows = [["point load", fmt(x), f"{fmt(P)} N"] for x, P in pls]
    load_rows += [["point moment", fmt(x), f"{fmt(M)} N·m"] for x, M in pms]
    load_rows += [[kind, f"{fmt(a)} → {fmt(b)}", f"{fmt(w1)} → {fmt(w2)} N/m"] for a, b, w1, w2, kind in dls]
    sup_rows = []
    for i, s in sorted(sup_by_node.items()):
        if s.type == "fixed":
            cond = f"v = {fmt(cv.disp(s.settlement))} m, θ = {fmt(s.rotation)} rad"
        elif s.type == "spring":
            cond = f"k_v = {fmt(cv.spring_trans(s.k_v or 0))} N/m, k_θ = {fmt(cv.spring_rot(s.k_theta or 0))} N·m/rad"
        else:
            cond = f"v = {fmt(cv.disp(s.settlement))} m"
        sup_rows.append([i + 1, fmt(xs[i]), s.type, cond])
    steps.add(STEP_TITLES[0], text=[
        "All calculations are in SI units: N, m, Pa. Upward forces/deflections and counter-clockwise moments/rotations are positive.",
        f"Beam length L = {fmt(Ltot)} m, discretised into {len(elems)} element(s) and {nn} node(s).",
        "A node is created automatically at each support, point load, point moment, section change and distributed-load start/end.",
        "Pinned and roller supports both restrain only v here (the beam element has no axial DOF).",
    ], tables=[
        table("Sections", ["Section", "x start (m)", "x end (m)", "E (Pa)", "I (m⁴)", "EI (N·m²)", "y top (m)", "y bottom (m)"], sec_rows),
        table("Nodes", ["Node", "x (m)"], [[i + 1, fmt(x)] for i, x in enumerate(xs)]),
        table("Loads", ["Type", "Position (m)", "Value"], load_rows),
        table("Supports", ["Node", "x (m)", "Type", "Condition"], sup_rows),
    ])
    steps.add(STEP_TITLES[1], tables=[table(
        "Connectivity", ["Element", "Node i", "Node j", "DOFs", "L (m)", "EI (N·m²)", "w start (N/m)", "w end (N/m)"],
        [[el["id"], el["n"][0] + 1, el["n"][1] + 1, ", ".join(labels[d] for d in el["dofs"]), fmt(el["L"]),
          fmt(el["EI"]), fmt(el["wa"]), fmt(el["wb"])] for el in elems])])
    eqs, mats = [], []
    for el in elems:
        L, EI = el["L"], el["EI"]
        lab = [labels[d] for d in el["dofs"]]
        eqs.append(f"Element {el['id']}: L = {fmt(L)} m, EI/L³ = {fmt(EI)} / {fmt(L)}³ = {fmt(EI / L ** 3)} N/m; "
                   f"6L = {fmt(6 * L)}, 4L² = {fmt(4 * L ** 2)}, 2L² = {fmt(2 * L ** 2)}")
        mats.append(matrix_block(f"k{el['id']}", el["ke"], lab, lab, "N/m, N/rad, N·m/rad"))
        if el["wa"] != 0 or el["wb"] != 0:
            fe = el["feq"]
            eqs.append(f"Element {el['id']} distributed load w = {fmt(el['wa'])} → {fmt(el['wb'])} N/m: "
                       f"f_eq = [L(7wi+3wj)/20, L²(3wi+2wj)/60, L(3wi+7wj)/20, −L²(2wi+3wj)/60] = "
                       f"[{fmt(fe[0])} N, {fmt(fe[1])} N·m, {fmt(fe[2])} N, {fmt(fe[3])} N·m]")
    steps.add(STEP_TITLES[2], text=["k = (EI/L³)[[12, 6L, −12, 6L], [6L, 4L², −6L, 2L²], [−12, −6L, 12, −6L], [6L, 2L², −6L, 4L²]]"],
              equations=eqs, matrices=mats)
    txt = ["Element matrices are added at their DOFs. {F} = nodal loads + consistent nodal loads of UDL/UVL."]
    mats = [matrix_block("K", K, labels, labels, "N/m, N/rad, N·m/rad")]
    if np.any(K_springs):
        txt.append("Spring stiffnesses are added to the diagonal: " + ", ".join(
            f"{labels[d]} += {fmt(K_springs[d])}" for d in np.nonzero(K_springs)[0]))
        mats.append(matrix_block("K_with_springs", K + np.diag(K_springs), labels, labels, "N/m, N/rad, N·m/rad"))
    mats += [matrix_block("F_nodal", F_node, labels, unit="N, N·m", vector=True),
             matrix_block("F_equivalent", F_eq, labels, unit="N, N·m", vector=True),
             matrix_block("F", F, labels, unit="N, N·m", vector=True)]
    steps.add(STEP_TITLES[3], text=txt, matrices=mats)
    bc = [f"{labels[d]} = {fmt(_presc(d, sup_by_node, cv))}" for d in sol.fixed]
    steps.add(STEP_TITLES[4], text=(bc_method_text(sol.method, sol.penalty_C) if sol.method != "none"
                                    else ["Supported by springs only; no DOF is prescribed."]) + bc)
    if sol.reduced_K.size:
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels),
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, vector=True)])
    else:
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])
    steps.add(STEP_TITLES[6], tables=[table(
        "Nodal displacements", ["Node", "x (m)", "v (m)", f"v ({cv.u_disp})", "θ (rad)"],
        [[i + 1, fmt(xs[i]), fmt(sol.u[2 * i]), fmt(cv.o_disp(sol.u[2 * i])), fmt(sol.u[2 * i + 1])] for i in range(nn)])])
    eqs, rows = [], []
    for el in elems:
        r = el["res"]
        f, q, feq = r["f"], r["q"], el["feq"]
        kq = el["ke"] @ q
        eqs.append(f"Element {el['id']}: {{f}} = [k]{{q}} − {{f_eq}} = [{', '.join(fmt(v) for v in kq)}] − "
                   f"[{', '.join(fmt(v) for v in feq)}] = [{', '.join(fmt(v) for v in f)}]  (N, N·m)")
        eqs.append(f"  Shear V(start) = f1 = {fmt(r['V1'])} N, V(end) = −f3 = {fmt(r['V2'])} N; "
                   f"moment M(start) = −f2 = {fmt(r['M1'])} N·m, M(end) = f4 = {fmt(r['M2'])} N·m")
        row = [el["id"], fmt(cv.o_force(r["V1"])), fmt(cv.o_force(r["V2"])), fmt(cv.o_moment(r["M1"])), fmt(cv.o_moment(r["M2"]))]
        if stress_ok:
            sec = el["sec"]
            eqs.append(f"  σ = −M·y/I: top fibre (y = {fmt(sec['yt'])} m) at start {fmt(-r['M1'] * sec['yt'] / sec['I'])} Pa, "
                       f"at end {fmt(-r['M2'] * sec['yt'] / sec['I'])} Pa")
        rows.append(row)
    steps.add(STEP_TITLES[7], text=[
        "Inside each element: V(s) = f1 + ∫w ds, M(s) = −f2 + ∫V ds (sagging +), θ(s) = θi + ∫M/EI ds, v(s) = vi + ∫θ ds.",
        "These include the distributed load acting inside the element, so diagrams between nodes are exact.",
    ], equations=eqs, tables=[table("Element end actions", ["Element", f"V start ({cv.u_force})", f"V end ({cv.u_force})",
                                                             f"M start ({cv.u_moment})", f"M end ({cv.u_moment})"], rows)])
    eqs = []
    for r in reactions:
        eqs.append(f"Node {r['node']} ({r['support']}): {r['component']} = {fmt(r['value'])} {r['unit']}")
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at restrained DOFs; spring reaction = −k × displacement."],
              equations=eqs)
    steps.add(STEP_TITLES[9], equations=[
        f"ΣFy: applied {fmt(eq_f['applied'])} + reactions {fmt(eq_f['reactions'])} = {fmt(eq_f['residual'])} {cv.u_force}",
        f"ΣM about x = 0: applied {fmt(eq_m['applied'])} + reactions {fmt(eq_m['reactions'])} = {fmt(eq_m['residual'])} {cv.u_moment}",
        f"Relative residuals: {eq_f['relative_residual']:.3e}, {eq_m['relative_residual']:.3e}",
    ])


def _presc(d, sup_by_node, cv):
    s = sup_by_node[d // 2]
    if d % 2 == 0:
        return cv.disp(s.settlement)
    return s.rotation
