/*
 * ANSYS-style rainbow: blue (minimum) → cyan → green → yellow → red (maximum).
 * Hue runs from 240° to 0°. With 9 bands each band takes one hue step of 30°.
 * The same mapping is used by the GLSL shader and the HTML legend.
 */

export const BANDS = 9;

export function hsvToRgb(h: number, s = 1, v = 1): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

/** Normalised position t (0..1) of a value in [min, max]; a constant field maps to 0.5. */
export function normalise(v: number, min: number, max: number): number {
  const span = max - min;
  if (!(Math.abs(span) > 1e-300) || Math.abs(span) <= 1e-12 * Math.max(Math.abs(max), Math.abs(min))) return 0.5;
  return Math.min(1, Math.max(0, (v - min) / span));
}

export function rainbow(t: number, bands: number): [number, number, number] {
  let tt = Math.min(1, Math.max(0, t));
  if (bands > 0) {
    const k = Math.min(Math.floor(tt * bands), bands - 1);
    tt = bands > 1 ? k / (bands - 1) : 0.5;
  }
  return hsvToRgb(240 * (1 - tt));
}

export const rgbCss = ([r, g, b]: [number, number, number]) =>
  `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

/** Band edges from min to max (bands + 1 values). */
export function bandEdges(min: number, max: number, bands = BANDS): number[] {
  return Array.from({ length: bands + 1 }, (_, i) => min + ((max - min) * i) / bands);
}

export const GLSL_COLORMAP = /* glsl */ `
vec3 hsv2rgb(float h) {
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + h / 60.0, 6.0);
  return 1.0 - clamp(min(k, 4.0 - k), 0.0, 1.0);
}
vec3 rainbow(float t, float bands) {
  t = clamp(t, 0.0, 1.0);
  if (bands > 0.5) {
    float k = min(floor(t * bands), bands - 1.0);
    t = bands > 1.5 ? k / (bands - 1.0) : 0.5;
  }
  return hsv2rgb(240.0 * (1.0 - t));
}
`;
