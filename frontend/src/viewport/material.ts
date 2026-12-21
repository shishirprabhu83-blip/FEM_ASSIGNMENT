import * as THREE from 'three';
import { GLSL_COLORMAP } from '../lib/colormap';

/**
 * Contour material. Colour is computed per fragment from the interpolated
 * backend value (aScalar), so band edges fall exactly where the value
 * crosses a legend boundary. Geometry is displaced on the GPU:
 * position + aDisp × uDefScale.
 */
export function makeContourMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMin: { value: 0 },
      uMax: { value: 1 },
      uBands: { value: 9 },
      uDefScale: { value: 0 },
      uSweep: { value: 1 },
      uXmin: { value: -5 },
      uXmax: { value: 5 },
      uGray: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aScalar;
      attribute vec3 aDisp;
      uniform float uDefScale;
      varying float vS;
      varying vec3 vN;
      varying float vX;
      void main() {
        vS = aScalar;
        vX = position.x;
        vN = normalize(normalMatrix * normal);
        vec3 p = position + aDisp * uDefScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uMin, uMax, uBands, uSweep, uXmin, uXmax, uGray;
      varying float vS;
      varying vec3 vN;
      varying float vX;
      ${GLSL_COLORMAP}
      void main() {
        float span = uMax - uMin;
        float t = abs(span) > 0.0 ? (vS - uMin) / span : 0.5;
        vec3 c = rainbow(t, uBands);
        float sw = (vX - uXmin) / max(uXmax - uXmin, 1e-6);
        if (uGray > 0.5 || sw > uSweep) c = vec3(0.60, 0.64, 0.70);
        vec3 L1 = normalize(vec3(0.35, 0.6, 0.75));
        vec3 L2 = normalize(vec3(-0.5, -0.2, 0.4));
        vec3 n = normalize(vN);
        float shade = 0.58 + 0.34 * max(dot(n, L1), 0.0) + 0.12 * max(dot(n, L2), 0.0);
        gl_FragColor = vec4(c * shade, 1.0);
      }
    `,
  });
}
