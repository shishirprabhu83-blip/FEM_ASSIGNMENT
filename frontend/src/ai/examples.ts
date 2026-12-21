/** Example problems for the AI simulation workspace. Each one parses completely and solves with the existing solvers. */
import type { Kind } from './problem';

export interface TextExample {
  kind: Kind;
  title: string;
  text: string;
}

export const TEXT_EXAMPLES: TextExample[] = [
  {
    kind: 'axial', title: 'Uniform axial bar',
    text: 'A steel bar 2 m long with a cross-sectional area of 500 mm² is fixed at its left end. A tensile axial load of 50 kN acts at the free end. Take E = 200 GPa. Find the stress, the elongation and the support reaction.',
  },
  {
    kind: 'axial', title: 'Stepped bar under tension',
    text: 'A stepped bar is fixed at the left end. Portion AB is 300 mm long with an area of 600 mm² and portion BC is 400 mm long with an area of 300 mm². A tensile load of 40 kN is applied at the right end. E = 200 GPa. Determine the stress in each portion and the total elongation.',
  },
  {
    kind: 'axial', title: 'Bar with multiple axial loads',
    text: 'A stepped steel bar fixed at the left end A has three segments: AB 0.5 m long with area 800 mm², BC 0.5 m long with area 600 mm² and CD 0.4 m long with area 400 mm². A load of 60 kN acts to the right at B, 20 kN acts to the left at C and 30 kN acts to the right at D. E = 200 GPa. Find the displacements, stresses and reactions.',
  },
  {
    kind: 'axial', title: 'Thermal expansion between walls',
    text: 'A steel bar 1.5 m long with an area of 400 mm² is fixed at both ends between rigid walls. Its temperature is raised by 40 °C. E = 200 GPa and α = 12 × 10^-6 /°C. Find the thermal stress and the support reactions.',
  },
  {
    kind: 'beam', title: 'Simply supported beam, point load',
    text: 'A simply supported beam of span 6 m carries a point load of 30 kN at midspan. E = 200 GPa and I = 4 × 10^7 mm⁴. Find the reactions, the maximum bending moment and the maximum deflection.',
  },
  {
    kind: 'beam', title: 'Simply supported beam, UDL',
    text: 'A steel simply supported beam with a span of 5 metres carries a uniformly distributed load of 12 kN/m. Calculate the reactions, maximum bending moment and maximum deflection. E = 200 GPa and I = 8 × 10^6 mm4.',
  },
  {
    kind: 'beam', title: 'Cantilever with point load',
    text: 'A cantilever beam 3 m long carries a point load of 10 kN at its free end. EI = 2000 kN·m². Find the deflection and slope at the free end and the reaction at the fixed end.',
  },
  {
    kind: 'beam', title: 'Cantilever with UDL',
    text: 'A cantilever of length 2.5 m carries a uniformly distributed load of 8 kN/m over its entire length. Take E = 210 GPa and I = 6 × 10^6 mm⁴. Find the maximum deflection, the maximum bending moment and the reaction at the fixed end.',
  },
  {
    kind: 'beam', title: 'Beam with multiple loads',
    text: 'A simply supported beam of span 8 m carries a point load of 20 kN at 2 m from the left support, a point load of 15 kN at 6 m from the left support and a uniformly distributed load of 5 kN/m over the whole span. E = 200 GPa, I = 1.2 × 10^8 mm⁴. Find the reactions, shear force, bending moment and deflection.',
  },
  {
    kind: 'truss', title: 'Simple triangular truss',
    text: 'A triangular pin-jointed truss has a base of 4 m and a height of 3 m. It is pinned at the left support and has a roller at the right support. A vertical load of 20 kN acts downward at the apex. All members have A = 500 mm² and E = 200 GPa. Find the member forces and the reactions.',
  },
  {
    kind: 'truss', title: 'Warren truss',
    text: 'A Warren truss has 4 panels of 3 m each and a height of 2.5 m. It is simply supported with a pin at the left end and a roller at the right end. Loads of 10 kN act downward at each bottom joint. E = 200 GPa and A = 1000 mm². Find the forces in all members.',
  },
  {
    kind: 'truss', title: 'Multiple-node truss',
    text: 'A pin-jointed truss has nodes 1 (0, 0), 2 (4, 0), 3 (8, 0), 4 (2, 3) and 5 (6, 3), coordinates in m. Members: 1-2, 2-3, 1-4, 4-2, 2-5, 5-3, 4-5. Node 1 is pinned and node 3 is on a roller. A load of 15 kN acts downward at node 4 and a load of 15 kN acts downward at node 5. A = 800 mm², E = 200 GPa. Find all member forces and the joint displacements.',
  },
  {
    kind: 'truss', title: 'Truss with inclined members and load',
    text: 'A roof truss has joints A (0, 0), B (6, 0) and C (3, 2) in metres, with members AB, BC and CA. A is pinned and B rests on a roller. A load of 12 kN acts at C at 30° to the horizontal, downward and to the right. E = 200 GPa and A = 600 mm². Find the member forces and reactions.',
  },
];
