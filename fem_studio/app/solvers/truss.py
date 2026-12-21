"""2D truss: 2-node bar element, DOFs (ux, uy) per node.

l = (x2 − x1)/L, m = (y2 − y1)/L
k = (AE/L) [[l², lm, −l², −lm], [lm, m², −lm, −m²], [−l², −lm, l², lm], [−lm, −m², lm, m²]]
Thermal load  f_T = E A α ΔT [−l, −m, l, m]
Member force  N = (AE/L)[−l, −m, l, m]{d} − E A α ΔT   (tension +)

Inclined roller at a node: the node's DOFs are rotated to (t, n), along and
normal to the rolling surface, with [T] = [[c, s], [−s, c]]. The system
[T][K][T]ᵀ{u'} = [T]{F} is solved with u'_n = 0, then {u} = [T]ᵀ{u'}.
"""

from __future__ import annotations

import math
from typing import Dict, List

import numpy as np

from ..core.fem import assemble, assemble_vector, equilibrium_entry, solve_system, to_json
from ..core.report import STEP_TITLES, StepLog, bc_method_text, fmt, matrix_block, table
from ..errors import FEMError
from ..schemas import TrussRequest
from ..units import AREA, AREA_LABEL, Converter


def truss_k(E: float, A: float, L: float, l: float, m: float) -> np.ndarray:
    return E * A / L * np.array([
        [l * l, l * m, -l * l, -l * m],
        [l * m, m * m, -l * m, -m * m],
        [-l * l, -l * m, l * l, l * m],
        [-l * m, -m * m, l * m, m * m],
    ])


def solve(req: TrussRequest) -> dict:
    cv = Converter(req.units, req.output_units)
    warnings: List[str] = []
    steps = StepLog()
    opt = req.options

    # ------------------------------------------------------------ nodes
    idx: Dict[int, int] = {}
    coords = []
    for n in req.nodes:
        if n.id in idx:
            raise FEMError(f"Node id {n.id} is used twice.", "Give every node a unique id.", "duplicate_node")
        idx[n.id] = len(coords)
        coords.append((cv.length(n.x), cv.length(n.y)))
    coords = np.array(coords)
    ids = [n.id for n in req.nodes]
    nn = len(ids)
    span = float(np.max(np.ptp(coords, axis=0))) if nn > 1 else 0.0
    if span == 0.0:
        raise FEMError("All nodes are at the same point.", "Give the nodes distinct coordinates.", "zero_length")
    for a in range(nn):
        for b in range(a + 1, nn):
            if np.hypot(*(coords[a] - coords[b])) <= 1e-9 * span:
                raise FEMError(f"Nodes {ids[a]} and {ids[b]} have the same coordinates.",
                               "Merge them into one node or correct the coordinates.", "duplicate_node")
    labels = []
    for nid in ids:
        labels += [f"u{nid}x", f"u{nid}y"]

    def node_index(nid: int, what: str) -> int:
        if nid not in idx:
            raise FEMError(f"{what} refers to node {nid}, which does not exist.",
                           "Use one of the defined node ids: " + ", ".join(map(str, ids)) + ".", "unknown_node")
        return idx[nid]

    # ------------------------------------------------------------ members
    mems = []
    used_ids = set()
    pairs = set()
    for k, mb in enumerate(req.members, 1):
        mid = mb.id if mb.id is not None else k
        if mid in used_ids:
            raise FEMError(f"Member id {mid} is used twice.", "Give every member a unique id.", "duplicate_member")
        used_ids.add(mid)
        i = node_index(mb.start, f"Member {mid}")
        j = node_index(mb.end, f"Member {mid}")
        if i == j:
            raise FEMError(f"Member {mid} starts and ends at node {mb.start} (zero length).",
                           "Connect the member to two different nodes.", "zero_length")
        dx, dy = coords[j] - coords[i]
        L = float(np.hypot(dx, dy))
        if L <= 1e-9 * span:
            raise FEMError(f"Member {mid} has zero length.", "Check its node coordinates.", "zero_length")
        key = (min(i, j), max(i, j))
        if key in pairs:
            warnings.append(f"Member {mid} duplicates another member between nodes {mb.start} and {mb.end}; both are included.")
        pairs.add(key)
        l, m = dx / L, dy / L
        E, A = cv.modulus(mb.E), cv.area(mb.A)
        ke = truss_k(E, A, L, l, m)
        th = E * A * mb.alpha * mb.delta_T
        fT = th * np.array([-l, -m, l, m])
        mems.append(dict(id=mid, i=i, j=j, L=L, l=l, m=m, E=E, A=A, alpha=mb.alpha, dT=mb.delta_T,
                         ke=ke, fT=fT, dofs=[2 * i, 2 * i + 1, 2 * j, 2 * j + 1]))

    # ------------------------------------------------------------ supports
    presc: Dict[int, float] = {}
    sup_by_node = {}
    incl = {}
    for s in req.supports:
        i = node_index(s.node, "A support")
        if i in sup_by_node:
            raise FEMError(f"Two supports are defined at node {s.node}.", "Keep one support per node.", "duplicate_support")
        sup_by_node[i] = s
        if s.type == "pin":
            presc[2 * i] = cv.disp(s.ux or 0.0)
            presc[2 * i + 1] = cv.disp(s.uy or 0.0)
        elif s.type == "roller_x":
            presc[2 * i + 1] = cv.disp(s.uy or 0.0)
        elif s.type == "roller_y":
            presc[2 * i] = cv.disp(s.ux or 0.0)
        elif s.type == "displacement":
            if s.ux is not None:
                presc[2 * i] = cv.disp(s.ux)
            if s.uy is not None:
                presc[2 * i + 1] = cv.disp(s.uy)
        else:
            th = math.radians(s.angle_deg)
            incl[i] = (math.cos(th), math.sin(th), s.angle_deg)
            presc[2 * i + 1] = 0.0  # local normal DOF

    connected = set()
    for mb in mems:
        connected.update((mb["i"], mb["j"]))
    for i in range(nn):
        if i not in connected:
            s = sup_by_node.get(i)
            if s is not None and (2 * i in presc and 2 * i + 1 in presc) and i not in incl:
                warnings.append(f"Node {ids[i]} is not connected to any member.")
            else:
                raise FEMError(f"Node {ids[i]} is not connected to any member, so nothing holds it.",
                               "Connect it with a member or delete the node.", "unconnected_node")

    # ------------------------------------------------------------ assembly
    ndof = 2 * nn
    K = np.zeros((ndof, ndof))
    F_node = np.zeros(ndof)
    F_T = np.zeros(ndof)
    for mb in mems:
        assemble(K, mb["ke"], mb["dofs"])
        assemble_vector(F_T, mb["fT"], mb["dofs"])
    for ld in req.loads:
        i = node_index(ld.node, "A load")
        F_node[2 * i] += cv.force(ld.Fx)
        F_node[2 * i + 1] += cv.force(ld.Fy)
    F = F_node + F_T

    # ------------------------------------------------------------ transformation for inclined rollers
    T = np.eye(ndof)
    lab_solve = list(labels)
    for i, (c, s, _) in incl.items():
        T[2 * i:2 * i + 2, 2 * i:2 * i + 2] = [[c, s], [-s, c]]
        lab_solve[2 * i] = f"u{ids[i]}t"
        lab_solve[2 * i + 1] = f"u{ids[i]}n"
    Ks = T @ K @ T.T
    Fs = T @ F

    sol = solve_system(Ks, Fs, presc, lab_solve, opt.bc_method, opt.penalty_factor, warnings)
    u = T.T @ sol.u
    R_glob = T.T @ sol.R  # reactions in global x, y

    # ------------------------------------------------------------ member results
    Fref = max(float(np.max(np.abs(F_node))), 1e-30)
    res = []
    for mb in mems:
        d = u[mb["dofs"]]
        f = mb["ke"] @ d - mb["fT"]
        N = f[2] * mb["l"] + f[3] * mb["m"]
        elong = mb["l"] * (d[2] - d[0]) + mb["m"] * (d[3] - d[1])
        res.append(dict(N=N, f=f, d=d, elong=elong, strain=elong / mb["L"]))
    Nmax = max(abs(r["N"]) for r in res)
    ztol = 1e-9 * max(Nmax, Fref, 1.0)
    el_out = []
    contour_el = []
    for mb, r in zip(mems, res):
        N = 0.0 if abs(r["N"]) < ztol else r["N"]
        r["N"] = N
        sig = N / mb["A"]
        label = "zero-force" if N == 0.0 else ("tension" if N > 0 else "compression")
        r["label"] = label
        xi, yi = coords[mb["i"]]
        xj, yj = coords[mb["j"]]
        el_out.append({
            "id": mb["id"], "nodes": [ids[mb["i"]], ids[mb["j"]]], "length": cv.o_length(mb["L"]),
            "l": mb["l"], "m": mb["m"], "angle_deg": math.degrees(math.atan2(mb["m"], mb["l"])),
            "E": cv.o_stress(mb["E"]), "area": mb["A"] / AREA[req.units.area], "area_unit": AREA_LABEL[req.units.area], "alpha": mb["alpha"], "delta_T": mb["dT"],
            "force": cv.o_force(N), "stress": cv.o_stress(sig), "strain": r["strain"],
            "mechanical_strain": sig / mb["E"], "thermal_strain": mb["alpha"] * mb["dT"],
            "elongation": cv.o_disp(r["elong"]), "label": label,
        })
        contour_el.append({"element": mb["id"], "x": [cv.o_length(xi), cv.o_length(xj)],
                           "y": [cv.o_length(yi), cv.o_length(yj)],
                           "values": [cv.o_stress(sig), cv.o_stress(sig)],
                           "min": cv.o_stress(sig), "max": cv.o_stress(sig)})

    # ------------------------------------------------------------ reactions
    reactions = []
    Rx_t = Ry_t = Mo_t = 0.0
    for i, s in sorted(sup_by_node.items()):
        Rx, Ry = float(R_glob[2 * i]), float(R_glob[2 * i + 1])
        Rx_t += Rx
        Ry_t += Ry
        Mo_t += coords[i][0] * Ry - coords[i][1] * Rx
        item = {"node": ids[i], "support": s.type, "Rx": cv.o_force(Rx), "Ry": cv.o_force(Ry),
                "resultant": cv.o_force(math.hypot(Rx, Ry)), "unit": cv.u_force}
        if i in incl:
            item["Rn"] = cv.o_force(float(sol.R[2 * i + 1]))
            item["surface_angle_deg"] = incl[i][2]
        reactions.append(item)

    # ------------------------------------------------------------ equilibrium
    Fx_a = float(F_node[0::2].sum())
    Fy_a = float(F_node[1::2].sum())
    Mo_a = float(np.sum(coords[:, 0] * F_node[1::2] - coords[:, 1] * F_node[0::2]))
    ref_F = float(np.sum(np.abs(F_node)) + np.sum(np.abs(R_glob)))
    ref_M = ref_F * max(span, float(np.max(np.abs(coords))))
    eqs = [equilibrium_entry("ΣFx = 0", Fx_a, Rx_t, cv.o_force, ref_F),
           equilibrium_entry("ΣFy = 0", Fy_a, Ry_t, cv.o_force, ref_F),
           equilibrium_entry("ΣM about origin = 0 (CCW +)", Mo_a, Mo_t, cv.o_moment, ref_M)]
    # joint equilibrium of every node with member forces
    joint = 0.0
    for i in range(nn):
        sx = F_node[2 * i] + R_glob[2 * i]
        sy = F_node[2 * i + 1] + R_glob[2 * i + 1]
        for mb, r in zip(mems, res):
            if mb["i"] == i:
                sx += r["N"] * mb["l"]
                sy += r["N"] * mb["m"]
            elif mb["j"] == i:
                sx -= r["N"] * mb["l"]
                sy -= r["N"] * mb["m"]
        joint = max(joint, math.hypot(sx, sy))
    ref = max(Fref, Nmax, float(np.max(np.abs(R_glob))), 1e-30)
    max_rel = max(e["relative_residual"] for e in eqs)
    checks = {"equilibrium": eqs, "max_relative_residual": max_rel,
              "joint_equilibrium_relative": joint / ref, "free_dof_relative_residual": sol.free_residual,
              "passed": max_rel < 1e-6 and joint / ref < 1e-6}
    if not checks["passed"]:
        warnings.append(f"Equilibrium residual is large (global {max_rel:.2e}, joints {joint / ref:.2e}).")

    # ------------------------------------------------------------ summary
    disp_mag = np.hypot(u[0::2], u[1::2])
    imax = int(np.argmax(disp_mag))
    tens = [(r["N"], mb) for mb, r in zip(mems, res) if r["N"] > 0]
    comp = [(r["N"], mb) for mb, r in zip(mems, res) if r["N"] < 0]
    sig_all = [(r["N"] / mb["A"], mb) for mb, r in zip(mems, res)]
    smax = max(sig_all, key=lambda t: abs(t[0]))
    summary = {
        "max_displacement": {"value": cv.o_disp(disp_mag[imax]), "unit": cv.u_disp, "node": ids[imax],
                             "ux": cv.o_disp(u[2 * imax]), "uy": cv.o_disp(u[2 * imax + 1])},
        "max_tension": ({"value": cv.o_force(max(tens, key=lambda t: t[0])[0]), "unit": cv.u_force,
                         "member": max(tens, key=lambda t: t[0])[1]["id"]} if tens else None),
        "max_compression": ({"value": cv.o_force(min(comp, key=lambda t: t[0])[0]), "unit": cv.u_force,
                             "member": min(comp, key=lambda t: t[0])[1]["id"]} if comp else None),
        "max_abs_stress": {"value": cv.o_stress(smax[0]), "unit": cv.u_stress, "member": smax[1]["id"]},
        "zero_force_members": [mb["id"] for mb, r in zip(mems, res) if r["label"] == "zero-force"],
        "n_nodes": nn, "n_members": len(mems),
        "determinacy": _determinacy(len(mems), len(presc), nn),
    }

    nodes_out = [{"id": ids[i], "x": cv.o_length(coords[i][0]), "y": cv.o_length(coords[i][1]),
                  "ux": cv.o_disp(u[2 * i]), "uy": cv.o_disp(u[2 * i + 1]),
                  "Fx": cv.o_force(F_node[2 * i]), "Fy": cv.o_force(F_node[2 * i + 1])} for i in range(nn)]

    umax = float(disp_mag.max())
    scale = 0.1 * span / umax if umax > 0 else 1.0
    und, dfm = [], []
    for mb in mems:
        i, j = mb["i"], mb["j"]
        und.append({"member": mb["id"], "x": [cv.o_length(coords[i][0]), cv.o_length(coords[j][0])],
                    "y": [cv.o_length(coords[i][1]), cv.o_length(coords[j][1])]})
        dfm.append({"member": mb["id"],
                    "x": [cv.o_length(coords[i][0] + scale * u[2 * i]), cv.o_length(coords[j][0] + scale * u[2 * j])],
                    "y": [cv.o_length(coords[i][1] + scale * u[2 * i + 1]), cv.o_length(coords[j][1] + scale * u[2 * j + 1])]})
    plots = {
        "undeformed": {"members": und, "x_unit": cv.u_length, "y_unit": cv.u_length},
        "deformed": {"members": dfm, "scale_factor": scale, "x_unit": cv.u_length, "y_unit": cv.u_length},
        "member_forces": {"x": [mb["id"] for mb in mems], "y": [cv.o_force(r["N"]) for r in res],
                          "x_label": "Member", "y_label": "Axial force (tension +)", "y_unit": cv.u_force},
        "member_stress": {"x": [mb["id"] for mb in mems], "y": [cv.o_stress(r["N"] / mb["A"]) for mb, r in zip(mems, res)],
                          "x_label": "Member", "y_label": "Axial stress", "y_unit": cv.u_stress},
    }
    svals = [cv.o_stress(r["N"] / mb["A"]) for mb, r in zip(mems, res)]
    contour = {"quantity": "member axial stress", "unit": cv.u_stress, "elements": contour_el,
               "min": min(svals), "max": max(svals)}

    _truss_steps(steps, cv, ids, coords, mems, res, K, F, F_node, F_T, T, Ks, Fs, incl, sol, labels, lab_solve,
                 sup_by_node, reactions, eqs, u)

    return to_json({
        "problem": "truss", "units": cv.labels(), "summary": summary, "nodes": nodes_out, "elements": el_out,
        "reactions": reactions, "steps": steps.items, "plots": plots, "contour": contour, "checks": checks,
        "warnings": warnings,
    })


def _determinacy(m: int, r: int, j: int) -> str:
    d = m + r - 2 * j
    if d < 0:
        return f"m + r − 2j = {d} < 0: unstable"
    if d == 0:
        return "m + r − 2j = 0: statically determinate (if geometrically stable)"
    return f"m + r − 2j = {d}: statically indeterminate to degree {d}"


def _truss_steps(steps, cv, ids, coords, mems, res, K, F, F_node, F_T, T, Ks, Fs, incl, sol, labels, lab_solve,
                 sup_by_node, reactions, eqs, u):
    nn = len(ids)
    sup_rows = []
    for i, s in sorted(sup_by_node.items()):
        if s.type == "inclined_roller":
            cond = f"rolls on a surface at {fmt(s.angle_deg)}° from +x; normal displacement = 0"
        elif s.type == "pin":
            cond = f"ux = {fmt(cv.disp(s.ux or 0))} m, uy = {fmt(cv.disp(s.uy or 0))} m"
        elif s.type == "roller_x":
            cond = f"uy = {fmt(cv.disp(s.uy or 0))} m (free in x)"
        elif s.type == "roller_y":
            cond = f"ux = {fmt(cv.disp(s.ux or 0))} m (free in y)"
        else:
            cond = ", ".join(c for c in [f"ux = {fmt(cv.disp(s.ux))} m" if s.ux is not None else "",
                                         f"uy = {fmt(cv.disp(s.uy))} m" if s.uy is not None else ""] if c)
        sup_rows.append([ids[i], s.type, cond])
    load_rows = [[ids[i], fmt(F_node[2 * i]), fmt(F_node[2 * i + 1])] for i in range(nn)
                 if F_node[2 * i] != 0 or F_node[2 * i + 1] != 0]
    steps.add(STEP_TITLES[0], text=[
        "All calculations are in SI units: N, m, Pa. x to the right, y upward, tension positive.",
        f"{nn} nodes, {len(mems)} members, {2 * nn} DOFs (ux, uy per node).",
    ], tables=[
        table("Nodes", ["Node", "x (m)", "y (m)"], [[ids[i], fmt(coords[i][0]), fmt(coords[i][1])] for i in range(nn)]),
        table("Nodal loads", ["Node", "Fx (N)", "Fy (N)"], load_rows),
        table("Supports", ["Node", "Type", "Condition"], sup_rows),
    ])
    steps.add(STEP_TITLES[1], tables=[table(
        "Connectivity", ["Member", "Node i", "Node j", "L (m)", "l = cosθ", "m = sinθ", "A (m²)", "E (Pa)", "AE/L (N/m)", "α ΔT"],
        [[mb["id"], ids[mb["i"]], ids[mb["j"]], fmt(mb["L"]), fmt(mb["l"]), fmt(mb["m"]), fmt(mb["A"]), fmt(mb["E"]),
          fmt(mb["E"] * mb["A"] / mb["L"]), fmt(mb["alpha"] * mb["dT"])] for mb in mems])])
    eqs_t, mats = [], []
    for mb in mems:
        xi, yi = coords[mb["i"]]
        xj, yj = coords[mb["j"]]
        lab = [labels[d] for d in mb["dofs"]]
        eqs_t.append(f"Member {mb['id']}: L = √(({fmt(xj)} − {fmt(xi)})² + ({fmt(yj)} − {fmt(yi)})²) = {fmt(mb['L'])} m, "
                     f"l = {fmt(mb['l'])}, m = {fmt(mb['m'])}, l² = {fmt(mb['l'] ** 2)}, lm = {fmt(mb['l'] * mb['m'])}, "
                     f"m² = {fmt(mb['m'] ** 2)}, AE/L = {fmt(mb['A'])} × {fmt(mb['E'])} / {fmt(mb['L'])} = "
                     f"{fmt(mb['E'] * mb['A'] / mb['L'])} N/m")
        mats.append(matrix_block(f"k{mb['id']}", mb["ke"], lab, lab, "N/m"))
        if np.any(mb["fT"] != 0):
            eqs_t.append(f"Member {mb['id']} thermal load: E A α ΔT = {fmt(mb['E'] * mb['A'] * mb['alpha'] * mb['dT'])} N, "
                         f"f_T = [{', '.join(fmt(v) for v in mb['fT'])}] N")
    steps.add(STEP_TITLES[2], text=["k = (AE/L)[[l², lm, −l², −lm], [lm, m², −lm, −m²], [−l², −lm, l², lm], [−lm, −m², lm, m²]]"],
              equations=eqs_t, matrices=mats)
    steps.add(STEP_TITLES[3], matrices=[matrix_block("K", K, labels, labels, "N/m"),
                                        matrix_block("F_nodal", F_node, labels, unit="N", vector=True),
                                        matrix_block("F_thermal", F_T, labels, unit="N", vector=True),
                                        matrix_block("F", F, labels, unit="N", vector=True)])
    txt = bc_method_text(sol.method, sol.penalty_C)
    mats = []
    if incl:
        for i, (c, s, ang) in incl.items():
            txt.append(f"Inclined roller at node {ids[i]} (surface at {fmt(ang)}°): DOFs rotated to (t, n) with "
                       f"[T] = [[{fmt(c)}, {fmt(s)}], [{fmt(-s)}, {fmt(c)}]]; u{ids[i]}n = 0.")
        txt.append("Transformed system: [K'] = [T][K][T]ᵀ, {F'} = [T]{F}.")
        mats = [matrix_block("K_transformed", Ks, lab_solve, lab_solve, "N/m"),
                matrix_block("F_transformed", Fs, lab_solve, unit="N", vector=True)]
    txt += [f"{lab_solve[d]} = {fmt(_presc(d, sup_by_node, cv))} m" for d in sol.fixed]
    steps.add(STEP_TITLES[4], text=txt, matrices=mats)
    if sol.reduced_K.size:
        steps.add(STEP_TITLES[5], text=["Reduced system to solve:"], matrices=[
            matrix_block("K_reduced", sol.reduced_K, sol.reduced_labels, sol.reduced_labels, "N/m"),
            matrix_block("F_reduced", sol.reduced_F, sol.reduced_labels, unit="N", vector=True)])
    else:
        steps.add(STEP_TITLES[5], text=["Every DOF is prescribed; there is nothing to solve."])
    steps.add(STEP_TITLES[6], text=["Global displacements {u} = [T]ᵀ{u'}." if incl else ""], tables=[table(
        "Nodal displacements", ["Node", "ux (m)", "uy (m)", f"ux ({cv.u_disp})", f"uy ({cv.u_disp})"],
        [[ids[i], fmt(u[2 * i]), fmt(u[2 * i + 1]), fmt(cv.o_disp(u[2 * i])), fmt(cv.o_disp(u[2 * i + 1]))] for i in range(nn)])])
    eqs_s, rows = [], []
    for mb, r in zip(mems, res):
        d = r["d"]
        th = f" − E A α ΔT ({fmt(mb['E'] * mb['A'] * mb['alpha'] * mb['dT'])})" if mb["alpha"] * mb["dT"] != 0 else ""
        eqs_s.append(f"Member {mb['id']}: N = (AE/L)[−l, −m, l, m]{{d}}{th} = {fmt(mb['E'] * mb['A'] / mb['L'])} × "
                     f"(−{fmt(mb['l'])}×{fmt(d[0])} − {fmt(mb['m'])}×{fmt(d[1])} + {fmt(mb['l'])}×{fmt(d[2])} + "
                     f"{fmt(mb['m'])}×{fmt(d[3])}) = {fmt(r['N'])} N ({r['label']})")
        eqs_s.append(f"  σ = N/A = {fmt(r['N'])} / {fmt(mb['A'])} = {fmt(r['N'] / mb['A'])} Pa; "
                     f"ε = ΔL/L = {fmt(r['elong'])} / {fmt(mb['L'])} = {fmt(r['strain'])}")
        rows.append([mb["id"], fmt(cv.o_force(r["N"])), fmt(cv.o_stress(r["N"] / mb["A"])), fmt(r["strain"]), r["label"]])
    steps.add(STEP_TITLES[7], equations=eqs_s, tables=[table(
        "Member results", ["Member", f"Force ({cv.u_force})", f"Stress ({cv.u_stress})", "Strain", "State"], rows)])
    eqs_r = []
    for r in reactions:
        line = f"Node {r['node']} ({r['support']}): Rx = {fmt(r['Rx'])} {r['unit']}, Ry = {fmt(r['Ry'])} {r['unit']}"
        if "Rn" in r:
            line += f", normal reaction Rn = {fmt(r['Rn'])} {r['unit']}"
        eqs_r.append(line)
    steps.add(STEP_TITLES[8], text=["{R} = [K]{u} − {F} at restrained DOFs (rotated back to x, y for inclined rollers)."],
              equations=eqs_r)
    steps.add(STEP_TITLES[9], equations=[
        f"{e['equation']}: applied {fmt(e['applied'])} + reactions {fmt(e['reactions'])} = {fmt(e['residual'])}"
        for e in eqs] + ["Relative residuals: " + ", ".join(f"{e['relative_residual']:.3e}" for e in eqs)])


def _presc(d, sup_by_node, cv):
    s = sup_by_node[d // 2]
    if s.type == "inclined_roller":
        return 0.0
    v = s.ux if d % 2 == 0 else s.uy
    return cv.disp(v or 0.0)
