"""Unit conversion.

All solver arithmetic is done in SI (N, m, Pa, rad). Values are converted
from the request's input units on the way in, and to the request's output
units on the way out. Nothing else in the code base converts units.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict

LengthUnit = Literal["m", "cm", "mm"]
ForceUnit = Literal["N", "kN", "MN"]
StressUnit = Literal["Pa", "kPa", "MPa", "GPa"]
AreaUnit = Literal["m2", "cm2", "mm2"]
InertiaUnit = Literal["m4", "cm4", "mm4"]

LENGTH = {"m": 1.0, "cm": 1e-2, "mm": 1e-3}
FORCE = {"N": 1.0, "kN": 1e3, "MN": 1e6}
STRESS = {"Pa": 1.0, "kPa": 1e3, "MPa": 1e6, "GPa": 1e9}
AREA = {"m2": 1.0, "cm2": 1e-4, "mm2": 1e-6}
INERTIA = {"m4": 1.0, "cm4": 1e-8, "mm4": 1e-12}

AREA_LABEL = {"m2": "m²", "cm2": "cm²", "mm2": "mm²"}


class InputUnits(BaseModel):
    """Units in which the request is written.

    Derived quantities use the base units: distributed load = force/length,
    moment = force*length, EI = force*length², translational spring =
    force/length, rotational spring = force*length/rad. Temperatures are
    in °C (or K, a change is the same), alpha in 1/°C, density in kg/m³,
    rotations in rad.
    """

    model_config = ConfigDict(extra="forbid")

    length: LengthUnit = "m"
    force: ForceUnit = "N"
    modulus: StressUnit = "Pa"
    area: AreaUnit = "m2"
    inertia: InertiaUnit = "m4"
    displacement: Optional[LengthUnit] = None  # prescribed displacements, settlements, gaps; default = length
    section: Optional[LengthUnit] = None  # extreme fibre distances y_top / y_bottom; default = length


class OutputUnits(BaseModel):
    """Units used in the response (summary, nodes, elements, reactions, plots)."""

    model_config = ConfigDict(extra="forbid")

    length: LengthUnit = "m"
    displacement: LengthUnit = "mm"
    force: ForceUnit = "kN"
    stress: StressUnit = "MPa"


class Converter:
    """Converts input values to SI and SI values to output units."""

    def __init__(self, inp: InputUnits, out: OutputUnits):
        self.inp = inp
        self.out = out
        self._L = LENGTH[inp.length]
        self._F = FORCE[inp.force]
        self._E = STRESS[inp.modulus]
        self._A = AREA[inp.area]
        self._I = INERTIA[inp.inertia]
        self._D = LENGTH[inp.displacement or inp.length]
        self._Y = LENGTH[inp.section or inp.length]
        self._oL = LENGTH[out.length]
        self._oD = LENGTH[out.displacement]
        self._oF = FORCE[out.force]
        self._oS = STRESS[out.stress]

    # ---- input -> SI -------------------------------------------------
    def length(self, v):
        return v * self._L

    def force(self, v):
        return v * self._F

    def modulus(self, v):
        return v * self._E

    def area(self, v):
        return v * self._A

    def inertia(self, v):
        return v * self._I

    def disp(self, v):
        return v * self._D

    def section(self, v):
        return v * self._Y

    def dist_load(self, v):
        return v * self._F / self._L

    def moment(self, v):
        return v * self._F * self._L

    def flexural_rigidity(self, v):
        return v * self._F * self._L ** 2

    def spring_trans(self, v):
        return v * self._F / self._L

    def spring_rot(self, v):
        return v * self._F * self._L

    # ---- SI -> output ------------------------------------------------
    def o_length(self, v):
        return v / self._oL

    def o_disp(self, v):
        return v / self._oD

    def o_force(self, v):
        return v / self._oF

    def o_stress(self, v):
        return v / self._oS

    def o_moment(self, v):
        return v / (self._oF * self._oL)

    def o_rigidity(self, v):
        return v / (self._oF * self._oL ** 2)

    def o_dist_load(self, v):
        return v * self._oL / self._oF

    # ---- labels ------------------------------------------------------
    @property
    def u_length(self) -> str:
        return self.out.length

    @property
    def u_disp(self) -> str:
        return self.out.displacement

    @property
    def u_force(self) -> str:
        return self.out.force

    @property
    def u_stress(self) -> str:
        return self.out.stress

    @property
    def u_moment(self) -> str:
        return f"{self.out.force}·{self.out.length}"

    def labels(self) -> dict:
        return {
            "length": self.u_length,
            "displacement": self.u_disp,
            "force": self.u_force,
            "stress": self.u_stress,
            "moment": self.u_moment,
            "rotation": "rad",
            "strain": "-",
        }
