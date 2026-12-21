"""Request and response models.

Sign conventions
  Axial bar : x along the bar from the left end; forces, displacements
              positive in +x. Tension positive.
  Beam      : x from the left end; v, forces and distributed loads positive
              upward (+y); slopes and moments counter-clockwise positive
              when applied as loads. Internal bending moment is
              sagging-positive, shear follows dM/dx = V.
  Truss     : global x to the right, y upward. Tension positive.
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .units import InputUnits, OutputUnits


class Strict(BaseModel):
    # extra="forbid" catches misspelt fields; allow_inf_nan=False rejects NaN/inf.
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Options(Strict):
    bc_method: Literal["elimination", "penalty"] = "elimination"
    penalty_factor: float = Field(1e6, gt=1.0, le=1e12, description="C = penalty_factor × max|K_ij|")
    points_per_element: int = Field(51, ge=50, le=2000, description="Sample points per element for plots")


class Common(Strict):
    units: InputUnits = InputUnits()
    output_units: OutputUnits = OutputUnits()
    options: Options = Options()


# ---------------------------------------------------------------- axial bar
class AxialSegment(Strict):
    length: float = Field(..., gt=0, description="Segment length")
    E: float = Field(..., gt=0, description="Young's modulus")
    A: Optional[float] = Field(None, gt=0, description="Area of a uniform segment")
    A_start: Optional[float] = Field(None, gt=0, description="Area at segment start (tapered)")
    A_end: Optional[float] = Field(None, gt=0, description="Area at segment end (tapered)")
    n_elements: int = Field(1, ge=1, le=1000, description="Number of equal elements in the segment")
    alpha: float = Field(0.0, description="Coefficient of thermal expansion, 1/°C")
    delta_T: float = Field(0.0, description="Temperature change, °C")
    density: float = Field(0.0, ge=0, description="Mass density, kg/m³ (used for self-weight)")


    @model_validator(mode="after")
    def _area(self):
        tapered = self.A_start is not None or self.A_end is not None
        if self.A is not None and tapered:
            raise ValueError("give either A (uniform) or A_start and A_end (tapered), not both")
        if self.A is None and not (self.A_start is not None and self.A_end is not None):
            raise ValueError("area missing: give A for a uniform segment, or both A_start and A_end for a tapered one")
        return self


class AxialPointLoad(Strict):
    x: float = Field(..., ge=0)
    P: float = Field(..., description="Force, positive in +x")


class AxialDistributedLoad(Strict):
    x_start: float = Field(..., ge=0)
    x_end: float = Field(..., gt=0)
    q_start: float = Field(..., description="Intensity at x_start, force/length, positive in +x")
    q_end: Optional[float] = Field(None, description="Intensity at x_end; defaults to q_start (uniform)")

    @model_validator(mode="after")
    def _order(self):
        if self.x_end <= self.x_start:
            raise ValueError("x_end must be greater than x_start")
        return self


class SelfWeight(Strict):
    enabled: bool = True
    direction: Literal["+x", "-x"] = Field("+x", description="Direction of gravity along the bar axis")
    g: float = Field(9.81, gt=0, description="m/s²")


class AxialSupport(Strict):
    x: float = Field(..., ge=0)
    type: Literal["fixed", "displacement", "gap"]
    value: float = Field(0.0, description="Prescribed displacement (type 'displacement'), displacement units")
    gap: float = Field(0.0, ge=0, description="Clearance to the rigid wall (type 'gap'), displacement units")
    direction: Literal["+x", "-x"] = Field("+x", description="Side of the node on which the wall stands (type 'gap')")


class AxialRequest(Common):
    segments: List[AxialSegment] = Field(..., min_length=1)
    point_loads: List[AxialPointLoad] = []
    distributed_loads: List[AxialDistributedLoad] = []
    self_weight: Optional[SelfWeight] = None
    supports: List[AxialSupport] = Field(..., min_length=1)


# ---------------------------------------------------------------- beam
class BeamSection(Strict):
    x_start: float = Field(0.0, ge=0)
    x_end: Optional[float] = Field(None, gt=0, description="Defaults to the beam length")
    E: Optional[float] = Field(None, gt=0)
    I: Optional[float] = Field(None, gt=0)
    EI: Optional[float] = Field(None, gt=0, description="Flexural rigidity, force·length²")
    y_top: Optional[float] = Field(None, gt=0, description="Distance from neutral axis to top fibre")
    y_bottom: Optional[float] = Field(None, gt=0, description="Distance from neutral axis to bottom fibre")

    @model_validator(mode="after")
    def _rigidity(self):
        if self.EI is None and (self.E is None or self.I is None):
            raise ValueError("flexural rigidity missing: give E and I, or EI")
        if self.y_bottom is not None and self.y_top is None:
            raise ValueError("y_bottom given without y_top")
        return self


class BeamPointLoad(Strict):
    x: float = Field(..., ge=0)
    P: float = Field(..., description="Force, positive upward")


class BeamPointMoment(Strict):
    x: float = Field(..., ge=0)
    M: float = Field(..., description="Moment, counter-clockwise positive")


class BeamUDL(Strict):
    x_start: float = Field(..., ge=0)
    x_end: float = Field(..., gt=0)
    w: float = Field(..., description="Intensity, force/length, positive upward")

    @model_validator(mode="after")
    def _order(self):
        if self.x_end <= self.x_start:
            raise ValueError("x_end must be greater than x_start")
        return self


class BeamUVL(Strict):
    x_start: float = Field(..., ge=0)
    x_end: float = Field(..., gt=0)
    w_start: float = Field(..., description="Intensity at x_start, positive upward")
    w_end: float = Field(..., description="Intensity at x_end, positive upward")

    @model_validator(mode="after")
    def _order(self):
        if self.x_end <= self.x_start:
            raise ValueError("x_end must be greater than x_start")
        return self


class BeamSupport(Strict):
    x: float = Field(..., ge=0)
    type: Literal["fixed", "pinned", "roller", "settlement", "spring"]
    settlement: float = Field(0.0, description="Prescribed vertical displacement, positive upward, displacement units")
    rotation: float = Field(0.0, description="Prescribed rotation at a fixed support, rad")
    k_v: Optional[float] = Field(None, ge=0, description="Spring: translational stiffness, force/length")
    k_theta: Optional[float] = Field(None, ge=0, description="Spring: rotational stiffness, force·length/rad")

    @model_validator(mode="after")
    def _spring(self):
        if self.type == "spring" and not ((self.k_v or 0) > 0 or (self.k_theta or 0) > 0):
            raise ValueError("a spring support needs k_v > 0 and/or k_theta > 0")
        if self.type != "spring" and (self.k_v is not None or self.k_theta is not None):
            raise ValueError("k_v / k_theta are only used with type 'spring'")
        if self.type != "fixed" and self.rotation != 0.0:
            raise ValueError("a prescribed rotation needs type 'fixed'")
        return self


class BeamRequest(Common):
    length: float = Field(..., gt=0)
    sections: List[BeamSection] = Field(..., min_length=1)
    point_loads: List[BeamPointLoad] = []
    point_moments: List[BeamPointMoment] = []
    udls: List[BeamUDL] = []
    uvls: List[BeamUVL] = []
    supports: List[BeamSupport] = Field(..., min_length=1)


# ---------------------------------------------------------------- truss
class TrussNode(Strict):
    id: int
    x: float
    y: float


class TrussMember(Strict):
    id: Optional[int] = None
    start: int
    end: int
    E: float = Field(..., gt=0)
    A: float = Field(..., gt=0)
    alpha: float = 0.0
    delta_T: float = 0.0


class TrussLoad(Strict):
    node: int
    Fx: float = 0.0
    Fy: float = 0.0


class TrussSupport(Strict):
    node: int
    type: Literal["pin", "roller_x", "roller_y", "inclined_roller", "displacement"] = Field(
        ...,
        description="pin: ux=uy=0. roller_x: rolls along x (uy restrained). roller_y: rolls along y "
        "(ux restrained). inclined_roller: rolls along a surface at angle_deg from +x (normal "
        "displacement restrained). displacement: prescribes the given ux and/or uy.",
    )
    angle_deg: Optional[float] = Field(None, description="Rolling surface angle from +x, degrees (inclined_roller)")
    ux: Optional[float] = Field(None, description="Prescribed ux, displacement units")
    uy: Optional[float] = Field(None, description="Prescribed uy, displacement units")

    @model_validator(mode="after")
    def _check(self):
        if self.type == "inclined_roller":
            if self.angle_deg is None:
                raise ValueError("inclined_roller needs angle_deg (rolling surface angle from +x)")
            if self.ux is not None or self.uy is not None:
                raise ValueError("an inclined roller takes no ux/uy")
        elif self.angle_deg is not None:
            raise ValueError("angle_deg is only used with type 'inclined_roller'")
        if self.type == "displacement" and self.ux is None and self.uy is None:
            raise ValueError("type 'displacement' needs ux and/or uy")
        if self.type == "roller_x" and self.ux is not None:
            raise ValueError("roller_x restrains only uy; ux is free")
        if self.type == "roller_y" and self.uy is not None:
            raise ValueError("roller_y restrains only ux; uy is free")
        return self


class TrussRequest(Common):
    nodes: List[TrussNode] = Field(..., min_length=2)
    members: List[TrussMember] = Field(..., min_length=1)
    loads: List[TrussLoad] = []
    supports: List[TrussSupport] = Field(..., min_length=1)


# ---------------------------------------------------------------- response
class SolveResponse(BaseModel):
    problem: str
    units: Dict[str, str]
    summary: Dict[str, Any]
    nodes: List[Dict[str, Any]]
    elements: List[Dict[str, Any]]
    reactions: List[Dict[str, Any]]
    steps: List[Dict[str, Any]]
    plots: Dict[str, Any]
    contour: Dict[str, Any]
    checks: Dict[str, Any]
    warnings: List[str]
