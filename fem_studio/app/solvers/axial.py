"""Axially loaded bar: 2-node element, 1 DOF (u) per node.

Element stiffness  k = (AE/L) [[1, -1], [-1, 1]]
Equivalent loads   linear q (from q_i to q_j):  L/6 [2q_i + q_j, q_i + 2q_j]
                   temperature:                 E A α ΔT [-1, 1]
End forces         {f} = [k]{q} − {f_eq}
A tapered segment is modelled as stepped elements, each with the mean of
its end areas (its self-weight uses the true linear area).
"""

from __future__ import annotations

from typing import Dict, List

import numpy as np

from ..core.fem import (assemble, assemble_vector, equilibrium_entry, merge_points, node_at,
                        solve_system, to_json)
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table
from ..errors import FEMError
from ..schemas import AxialRequest
from ..units import AREA, AREA_LABEL, Converter


def solve(req: AxialRequest) -> dict:
    cv = Converter(req.units, req.output_units)
    warnings: List[str] = []
    steps = StepLog()
    opt = req.options

    # ------------------------------------------------------------ segments
    segs = []
    x0 = 0.0
    for k, s in enumerate(req.segments, 1):
        L = cv.length(s.length)
        if s.A is not None:
            A1 = A2 = cv.area(s.A)
        else:
            A1, A2 = cv.area(s.A_start), cv.area(s.A_end)
        segs.append(dict(id=k, x0=x0, x1=x0 + L, L=L, E=cv.modulus(s.E), A1=A1, A2=A2,
                         alpha=s.alpha, dT=s.delta_T, rho=s.density, n=s.n_elements))
        if A1 != A2 and s.n_elements < 4:
            warnings.append(
                f"Segment {k} is tapered and modelled with {s.n_elements} stepped element(s) using mean areas; "
                "use more elements (n_elements) for a closer answer.")
        x0 += L
    Ltot = x0
    tol = 1e-9 * Ltot

    def check_x(x: float, what: str) -> None:
        if x < -tol or x > Ltot + tol:
            raise FEMError(
                f"{what} at x = {fmt(cv.o_length(x))} {cv.u_length} lies outside the bar "
                f"(0 to {fmt(cv.o_length(Ltot))} {cv.u_length}).",
                "Give a position between 0 and the total bar length.", "bad_position")

    def area_at(seg, x):
        return seg["A1"] + (seg["A2"] - seg["A1"]) * (x - seg["x0"]) / seg["L"]

    # ------------------------------------------------------------ loads / supports to SI
    pls = [(cv.length(p.x), cv.force(p.P)) for p in req.point_loads]
    dls = []
    for d in req.distributed_loads:
        qs = cv.dist_load(d.q_start)
        qe = cv.dist_load(d.q_end if d.q_end is not None else d.q_start)
        dls.append((cv.length(d.x_start), cv.length(d.x_end), qs, qe))
    sw = req.self_weight if (req.self_weight and req.self_weight.enabled) else None
    if sw and all(s["rho"] == 0 for s in segs):
        warnings.append("Self-weight is enabled but every segment has density 0, so it adds no load.")
    sw_sign = (1.0 if sw.direction == "+x" else -1.0) if sw else 0.0

    for x, _ in pls:
        check_x(x, "A point load")
    for a, b, _, _ in dls:
        check_x(a, "A distributed load start")
        check_x(b, "A distributed load end")
    sups = []
    for s in req.supports:
        x = cv.length(s.x)
        check_x(x, f"A '{s.type}' support")
        sups.append((x, s))

    # ------------------------------------------------------------ discretization
    pts = [0.0, Ltot]
    for s in segs:
        pts += [s["x0"] + s["L"] * i / s["n"] for i in range(s["n"] + 1)]
    pts += [x for x, _ in pls] + [x for x, _ in sups]
    for a, b, _, _ in dls:
        pts += [a, b]
    xs = merge_points(pts, tol)
    nn = len(xs)
    ne = nn - 1
    labels = [f"u{i + 1}" for i in range(nn)]

    elems = []
    for e in range(ne):
        xa, xb = xs[e], xs[e + 1]
        mid = 0.5 * (xa + xb)
        seg = next(s for s in segs if s["x0"] - tol <= mid <= s["x1"] + tol)
        Aa, Ab = area_at(seg, xa), area_at(seg, xb)
        A = 0.5 * (Aa + Ab)
        L = xb - xa
        if L <= tol:
            raise FEMError(f"Element {e + 1} has zero length.", "Remove duplicate node positions.", "zero_length")
        E = seg["E"]
        # distributed intensity at element ends (each load covers the element fully or not at all)
        qa = qb = 0.0
        for a, b, q1, q2 in dls:
            if a <= xa + tol and b >= xb - tol:
                qa += q1 + (q2 - q1) * (xa - a) / (b - a)
                qb += q1 + (q2 - q1) * (xb - a) / (b - a)
        swa = swb = 0.0
        if sw:
            swa = sw_sign * seg["rho"] * sw.g * Aa
            swb = sw_sign * seg["rho"] * sw.g * Ab
        k = A * E / L
        ke = k * np.array([[1.0, -1.0], [-1.0, 1.0]])
        f_q = L / 6.0 * np.array([2 * qa + qb, qa + 2 * qb])
        f_sw = L / 6.0 * np.array([2 * swa + swb, swa + 2 * swb])
        thermal = E * A * seg["alpha"] * seg["dT"]
        f_T = thermal * np.array([-1.0, 1.0])
        elems.append(dict(id=e + 1, n=(e, e + 1), xa=xa, xb=xb, L=L, A=A, Aa=Aa, Ab=Ab, E=E,
                          alpha=seg["alpha"], dT=seg["dT"], seg=seg["id"], k=k, ke=ke,
                          q=(qa + swa, qb + swb), f_q=f_q, f_sw=f_sw, f_T=f_T, f_eq=f_q + f_sw + f_T))

    # ------------------------------------------------------------ assembly
    K = np.zeros((nn, nn))
    F_point = np.zeros(nn)
    F_eq = np.zeros(nn)
    for el in elems:
        assemble(K, el["ke"], el["n"])
        assemble_vector(F_eq, el["f_eq"], el["n"])
    for x, P in pls:
        F_point[node_at(xs, x)] += P
    F = F_point + F_eq

    # ------------------------------------------------------------ supports
    base: Dict[int, float] = {}
    gaps = []
    sup_by_node: Dict[int, object] = {}
    for x, s in sups:
        i = node_at(xs, x)
        if i in sup_by_node:
            raise FEMError(f"Two supports are defined at node {i + 1} (x = {fmt(cv.o_length(xs[i]))} {cv.u_length}).",
                           "Keep one support per position.", "duplicate_support")
        sup_by_node[i] = s
        if s.type == "fixed":
            base[i] = 0.0
        elif s.type == "displacement":
            base[i] = cv.disp(s.value)
        else:
            gaps.append(dict(node=i, gap=cv.disp(s.gap), dir=1.0 if s.direction == "+x" else -1.0))

    # ------------------------------------------------------------ solve with gap check
    contact: Dict[int, dict] = {}
    gap_log: List[str] = []
    utol = 1e-12 * Ltot + 1e-15
    sol = None
    first_pass_u = None
    for _ in range(2 * len(gaps) + 2):
        presc = dict(base)
        for i, g in contact.items():
            presc[i] = g["dir"] * g["gap"]
        try:
            sol = solve_system(K, F, presc, labels, opt.bc_method, opt.penalty_factor, warnings)
        except FEMError as err:
            if gaps and not contact:
                err.fix += " A gap to a wall is not a support until it closes, so the bar must be stable without it."
            raise
        if first_pass_u is None:
            first_pass_u = sol.u.copy()
        changed = False
        for g in gaps:
            i = g["node"]
            if i in contact:
                if g["dir"] * sol.R[i] > 1e-9 * max(1.0, float(np.max(np.abs(F)))):
                    del contact[i]
                    changed = True
                    gap_log.append(f"Node {i + 1}: the wall would have to pull the bar, so contact is released.")
            else:
                d = g["dir"] * sol.u[i]
                if d > g["gap"] + utol:
                    contact[i] = g
                    changed = True
                    gap_log.append(
                        f"Node {i + 1}: displacement towards the wall {fmt(d)} m exceeds the gap {fmt(g['gap'])} m, "
                        f"so the gap closes. Re-solve with u{i + 1} = {fmt(g['dir'] * g['gap'])} m.")
                else:
                    gap_log.append(
                        f"Node {i + 1}: displacement towards the wall {fmt(d)} m ≤ gap {fmt(g['gap'])} m, "
                        "so the gap stays open (no wall reaction).")
        if not changed:
            break
    u = sol.u

    # ------------------------------------------------------------ element results
    npts = opt.points_per_element
    plot_x, plot_u, plot_N, plot_s, plot_eps = [], [], [], [], []
    contour_el = []
    el_out = []
    for el in elems:
        i, j = el["n"]
        qv = u[[i, j]]
        f = el["ke"] @ qv - el["f_eq"]
        N1, N2 = -f[0], f[1]
        eps = (qv[1] - qv[0]) / el["L"]
        sig = el["E"] * (eps - el["alpha"] * el["dT"])
        N_fe = sig * el["A"]
        qa, qb = el["q"]
        L = el["L"]
        s = np.linspace(0.0, L, npts)
        N_s = N1 - qa * s - (qb - qa) * s ** 2 / (2 * L)
        sig_s = N_s / el["A"]
        eps_s = N_s / (el["E"] * el["A"]) + el["alpha"] * el["dT"]
        u_s = qv[0] + (N1 * s - qa * s ** 2 / 2 - (qb - qa) * s ** 3 / (6 * L)) / (el["E"] * el["A"]) \
            + el["alpha"] * el["dT"] * s
        el["res"] = dict(q=qv, f=f, N1=N1, N2=N2, eps=eps, sig=sig, N=N_fe, sig_s=sig_s, N_s=N_s, x_s=el["xa"] + s)
        plot_x += list(cv.o_length(el["xa"] + s))
        plot_u += list(cv.o_disp(u_s))
        plot_N += list(cv.o_force(N_s))
        plot_s += list(cv.o_stress(sig_s))
        plot_eps += list(eps_s)
        contour_el.append({"element": el["id"], "x": cv.o_length(el["xa"] + s), "values": cv.o_stress(sig_s),
                           "min": cv.o_stress(float(sig_s.min())), "max": cv.o_stress(float(sig_s.max()))})
        ztol = 1e-9 * max(1.0, float(np.max(np.abs(F))) if F.size else 1.0)
        state = "zero" if abs(N_fe) < ztol and abs(N1) < ztol and abs(N2) < ztol else ("tension" if N_fe > 0 else "compression")
        el_out.append({
            "id": el["id"], "nodes": [i + 1, j + 1], "segment": el["seg"],
            "x_start": cv.o_length(el["xa"]), "x_end": cv.o_length(el["xb"]),
            "length": cv.o_length(L), "area": el["A"] / AREA[req.units.area],
            "area_unit": AREA_LABEL[req.units.area],
            "E": cv.o_stress(el["E"]), "alpha": el["alpha"], "delta_T": el["dT"],
            "strain": eps, "mechanical_strain": sig / el["E"], "thermal_strain": el["alpha"] * el["dT"],
            "stress": cv.o_stress(sig), "axial_force": cv.o_force(N_fe),
            "force_start": cv.o_force(N1), "force_end": cv.o_force(N2),
            "stress_start": cv.o_stress(N1 / el["A"]), "stress_end": cv.o_stress(N2 / el["A"]),
            "end_forces": cv.o_force(f), "state": state,
        })

    # ------------------------------------------------------------ reactions
    reactions = []
    R_total = 0.0
    for i, s in sorted(sup_by_node.items()):
        if s.type == "gap" and i not in contact:
            continue
        Ri = float(sol.R[i])
        R_total += Ri
        kind = "wall contact (gap closed)" if s.type == "gap" else s.type
        reactions.append({"node": i + 1, "x": cv.o_length(xs[i]), "support": kind, "component": "Rx",
                          "value": cv.o_force(Ri), "unit": cv.u_force})

    # ------------------------------------------------------------ equilibrium
    applied = float(F.sum())
    ref = float(np.sum(np.abs(F))) + sum(abs(float(sol.R[i])) for i in sol.fixed)
    eq = equilibrium_entry("ΣFx = 0", applied, R_total, cv.o_force, ref)
    checks = {
        "equilibrium": [eq],
        "max_relative_residual": eq["relative_residual"],
        "free_dof_relative_residual": sol.free_residual,
        "passed": eq["relative_residual"] < 1e-6,
        "unit": cv.u_force,
    }
    if not checks["passed"]:
        warnings.append(f"Equilibrium residual is large (relative {eq['relative_residual']:.2e}).")

    # ------------------------------------------------------------ summary
    all_s = np.concatenate([el["res"]["sig_s"] for el in elems])
    all_x = np.concatenate([el["res"]["x_s"] for el in elems])
    all_N = np.concatenate([el["res"]["N_s"] for el in elems])
    iu = int(np.argmax(np.abs(u)))
    isg = int(np.argmax(np.abs(all_s)))
    iN = int(np.argmax(np.abs(all_N)))
    summary = {
        "max_displacement": {"value": cv.o_disp(u[iu]), "unit": cv.u_disp, "node": iu + 1, "x": cv.o_length(xs[iu])},
        "max_stress": {"value": cv.o_stress(all_s[isg]), "unit": cv.u_stress, "x": cv.o_length(all_x[isg])},
        "max_tensile_stress": {"value": cv.o_stress(max(0.0, float(all_s.max()))), "unit": cv.u_stress,
                               "x": cv.o_length(all_x[int(np.argmax(all_s))])},
        "max_compressive_stress": {"value": cv.o_stress(min(0.0, float(all_s.min()))), "unit": cv.u_stress,
                                   "x": cv.o_length(all_x[int(np.argmin(all_s))])},
        "max_axial_force": {"value": cv.o_force(all_N[iN]), "unit": cv.u_force, "x": cv.o_length(all_x[iN])},
        "total_length": {"value": cv.o_length(Ltot), "unit": cv.u_length},
        "n_nodes": nn, "n_elements": ne,
        "gaps": [{"node": g["node"] + 1, "gap": cv.o_disp(g["gap"]), "closed": g["node"] in contact} for g in gaps],
    }

    nodes_out = [{"id": i + 1, "x": cv.o_length(xs[i]), "u": cv.o_disp(u[i]),
                  "load": cv.o_force(F[i]), "restrained": i in sol.fixed} for i in range(nn)]

    # ------------------------------------------------------------ steps
    _axial_steps(steps, req, cv, segs, xs, elems, pls, dls, sw, K, F, F_point, F_eq, sol, labels,
                 sup_by_node, gaps, contact, gap_log, first_pass_u, reactions, eq, Ltot)

    plots = {
        "displacement": {"x": plot_x, "y": plot_u, "x_label": "x", "x_unit": cv.u_length,
                         "y_label": "Axial displacement u", "y_unit": cv.u_disp},
        "axial_force": {"x": plot_x, "y": plot_N, "x_label": "x", "x_unit": cv.u_length,
                        "y_label": "Axial force N", "y_unit": cv.u_force},
        "stress": {"x": plot_x, "y": plot_s, "x_label": "x", "x_unit": cv.u_length,
                   "y_label": "Axial stress σ", "y_unit": cv.u_stress},
        "strain": {"x": plot_x, "y": plot_eps, "x_label": "x", "x_unit": cv.u_length,
                   "y_label": "Total strain ε", "y_unit": "-"},
    }
    contour = {"quantity": "axial stress", "unit": cv.u_stress, "elements": contour_el,
               "min": cv.o_stress(float(all_s.min())), "max": cv.o_stress(float(all_s.max()))}

    return to_json({
        "problem": "axial_bar", "units": cv.labels(), "summary": summary, "nodes": nodes_out,
        "elements": el_out, "reactions": reactions, "steps": steps.items, "plots": plots,
        "contour": contour, "checks": checks, "warnings": warnings,
    })


def _axial_steps(steps, req, cv, segs, xs, elems, pls, dls, sw, K, F, F_point, F_eq, sol, labels,
                 sup_by_node, gaps, contact, gap_log, first_pass_u, reactions, eq, Ltot):
    nn = len(xs)
    # 1
    seg_rows = [[s["id"], fmt(s["L"]), fmt(s["E"]), fmt(s["A1"]), fmt(s["A2"]), s["n"], fmt(s["alpha"]),
                 fmt(s["dT"]), fmt(s["rho"])] for s in segs]
    load_rows = [["point", fmt(x), fmt(P), ""] for x, P in pls]
    load_rows += [["distributed", f"{fmt(a)} → {fmt(b)}", f"{fmt(q1)} → {fmt(q2)} N/m", ""] for a, b, q1, q2 in dls]
    if sw:
        load_rows.append(["self-weight", "whole bar", f"ρ g A, g = {fmt(sw.g)} m/s²", f"gravity {sw.direction}"])
    sup_rows = []
    for i, s in sorted(sup_by_node.items()):
        if s.type == "fixed":
            sup_rows.append([i + 1, fmt(xs[i]), "fixed", "u = 0"])
        elif s.type == "displacement":
            sup_rows.append([i + 1, fmt(xs[i]), "prescribed", f"u = {fmt(cv.disp(s.value))} m"])
        else:
            sup_rows.append([i + 1, fmt(xs[i]), "gap to rigid wall", f"gap = {fmt(cv.disp(s.gap))} m on the {s.direction} side"])
    steps.add(STEP_TITLES[0], text=[
        "All calculations are in SI units: N, m, Pa. Results tables also give the requested output units.",
        f"Total length L = {fmt(Ltot)} m, discretised into {len(elems)} two-node element(s) and {nn} node(s).",
        "Nodes are placed at segment ends, at each subdivision, at every point load, support, and distributed-load start/end.",
        "Tapered segments are modelled as stepped elements whose area is the mean of the element end areas.",
    ], tables=[
        table("Segments", ["Segment", "L (m)", "E (Pa)", "A start (m²)", "A end (m²)", "Elements", "α (1/°C)", "ΔT (°C)", "ρ (kg/m³)"], seg_rows),
        table("Nodes", ["Node", "x (m)"], [[i + 1, fmt(x)] for i, x in enumerate(xs)]),
        table("Loads", ["Type", "Position (m)", "Value (N)", "Note"], load_rows),
        table("Supports", ["Node", "x (m)", "Type", "Condition"], sup_rows),
    ])
    # 2
    steps.add(STEP_TITLES[1], tables=[table(
        "Connectivity", ["Element", "Node i", "Node j", "L (m)", "A (m²)", "E (Pa)", "AE/L (N/m)"],
        [[el["id"], el["n"][0] + 1, el["n"][1] + 1, fmt(el["L"]), fmt(el["A"]), fmt(el["E"]), fmt(el["k"])] for el in elems])])
    # 3
    text, eqs, mats = ["k(e) = (AE/L) [[1, −1], [−1, 1]]"], [], []
    for el in elems:
        i, j = el["n"]
        eqs.append(f"Element {el['id']}: AE/L = ({fmt(el['A'])} × {fmt(el['E'])}) / {fmt(el['L'])} = {fmt(el['k'])} N/m")
        mats.append(matrix_block(f"k{el['id']}", el["ke"], [labels[i], labels[j]], [labels[i], labels[j]], "N/m"))
        if np.any(el["f_q"] != 0) or np.any(el["f_sw"] != 0):
            qa, qb = el["q"]
            eqs.append(f"Element {el['id']} distributed load q = {fmt(qa)} → {fmt(qb)} N/m: "
                       f"f = L/6 [2qi + qj, qi + 2qj] = [{fmt(el['f_q'][0] + el['f_sw'][0])}, {fmt(el['f_q'][1] + el['f_sw'][1])}] N")
        if np.any(el["f_T"] != 0):
            eqs.append(f"Element {el['id']} thermal load: E A α ΔT = {fmt(el['E'])} × {fmt(el['A'])} × {fmt(el['alpha'])} × "
                       f"{fmt(el['dT'])} = {fmt(el['f_T'][1])} N → f_T = [{fmt(el['f_T'][0])}, {fmt(el['f_T'][1])}] N")
    steps.add(STEP_TITLES[2], text=text, equations=eqs, matrices=mats)
    # 4
    steps.add(STEP_TITLES[3], text=[
        "Each element matrix is added at the rows/columns of its two nodes.",
        "{F} = nodal point loads + equivalent nodal loads of distributed load, self-weight and temperature.",
    ], matrices=[matrix_block("K", K, labels, labels, "N/m"),
                 matrix_block("F_point", F_point, labels, unit="N", vector=True),
                 matrix_block("F_equivalent", F_eq, labels, unit="N", vector=True),
                 matrix_block("F", F, labels, unit="N", vector=True)])
    # 5
    bc_text = []
    for i in sol.fixed:
        bc_text.append(f"{labels[i]} = {fmt(_presc_value(i, sup_by_node, contact, cv))} m")
    for g in gaps:
        state = "closed → treated as prescribed" if g["node"] in contact else "open → no restraint"
        bc_text.append(f"Gap at node {g['node'] + 1}: {fmt(g['gap'])} m, {state}")
    steps.add(STEP_TITLES[4], text=bc_method_text(sol.method, sol.penalty_C) + bc_text)
    # 6
    if sol.reduced_K.size:
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, "N/m"),
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, unit="N", vector=True)])
    else:
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])
    # 7
    txt = []
    if gaps:
        txt.append("Gap check (first solve ignores the wall):")
        txt += [f"  first-pass {labels[g['node']]} = {fmt(first_pass_u[g['node']])} m" for g in gaps]
        txt += gap_log
    steps.add(STEP_TITLES[6], text=txt, tables=[table(
        "Nodal displacements", ["DOF", "x (m)", "u (m)", f"u ({cv.u_disp})"],
        [[labels[i], fmt(xs[i]), fmt(sol.u[i]), fmt(cv.o_disp(sol.u[i]))] for i in range(nn)])])
    # 8
    eqs, rows = [], []
    for el in elems:
        r = el["res"]
        i, j = el["n"]
        eqs.append(f"Element {el['id']}: ε = (u{j + 1} − u{i + 1}) / L = ({fmt(r['q'][1])} − {fmt(r['q'][0])}) / {fmt(el['L'])} = {fmt(r['eps'])}")
        th = f" − {fmt(el['alpha'])}×{fmt(el['dT'])}" if el["alpha"] * el["dT"] != 0 else ""
        eqs.append(f"  σ = E(ε{' − αΔT' if th else ''}) = {fmt(el['E'])} × ({fmt(r['eps'])}{th}) = {fmt(r['sig'])} Pa = "
                   f"{fmt(cv.o_stress(r['sig']))} {cv.u_stress}")
        eqs.append(f"  {{f}} = [k]{{q}} − {{f_eq}} = [{fmt(r['f'][0])}, {fmt(r['f'][1])}] N → "
                   f"N(start) = {fmt(r['N1'])} N, N(end) = {fmt(r['N2'])} N")
        rows.append([el["id"], fmt(r["eps"]), fmt(cv.o_stress(r["sig"])), fmt(cv.o_force(r["N"])),
                     fmt(cv.o_force(r["N1"])), fmt(cv.o_force(r["N2"]))])
    steps.add(STEP_TITLES[7], text=["Within an element with distributed load: N(s) = N(start) − ∫q ds, σ(s) = N(s)/A."],
              equations=eqs, tables=[table("Element results", ["Element", "Strain", f"Stress ({cv.u_stress})",
                                                                f"N ({cv.u_force})", f"N start ({cv.u_force})", f"N end ({cv.u_force})"], rows)])
    # 9
    eqs = [f"R{r['node']} = (K u − F) at {labels[r['node'] - 1]} = {fmt(sol.R[r['node'] - 1])} N ({r['support']})" for r in reactions]
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at the restrained DOFs."], equations=eqs)
    # 10
    steps.add(STEP_TITLES[9], equations=[
        f"ΣFx = Σ applied + Σ reactions = {fmt(eq['applied'])} + ({fmt(eq['reactions'])}) = {fmt(eq['residual'])} {cv.u_force}",
        f"Relative residual = {eq['relative_residual']:.3e}"])


def _presc_value(i, sup_by_node, contact, cv):
    s = sup_by_node[i]
    if s.type == "fixed":
        return 0.0
    if s.type == "displacement":
        return cv.disp(s.value)
    g = contact[i]
    return g["dir"] * g["gap"]
