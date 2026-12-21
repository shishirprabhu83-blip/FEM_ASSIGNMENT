import * as THREE from 'three';
import type { PartSpec, Ring } from '../lib/fields';

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  sc: number[] = [];
  disp: number[] = [];
  idx: number[] = [];
  vert(p: [number, number, number], n: [number, number, number], s: number, r: Ring) {
    this.pos.push(...p);
    this.nrm.push(...n);
    this.sc.push(s);
    this.disp.push(r.dx, r.dy, 0);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aScalar', new THREE.Float32BufferAttribute(this.sc, 1));
    g.setAttribute('aDisp', new THREE.Float32BufferAttribute(this.disp, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Round tube through the ring centres (straight elements). */
function tube(part: PartSpec, seg = 14): THREE.BufferGeometry {
  const b = new Builder();
  const R = part.rings;
  const r = part.radius ?? 0.1;
  const dx = R[R.length - 1].x - R[0].x, dy = R[R.length - 1].y - R[0].y;
  const L = Math.hypot(dx, dy) || 1;
  const d: [number, number] = [dx / L, dy / L];
  const u: [number, number, number] = [-d[1], d[0], 0];
  const rows: number[][] = [];
  for (const ring of R) {
    const row: number[] = [];
    for (let j = 0; j <= seg; j++) {
      const a = (2 * Math.PI * j) / seg;
      const c = Math.cos(a), s = Math.sin(a);
      const n: [number, number, number] = [u[0] * c, u[1] * c, s];
      row.push(b.vert([ring.x + r * n[0], ring.y + r * n[1], r * n[2]], n, ring.sTop, ring));
    }
    rows.push(row);
  }
  for (let k = 0; k < rows.length - 1; k++)
    for (let j = 0; j < seg; j++) b.quad(rows[k][j], rows[k + 1][j], rows[k + 1][j + 1], rows[k][j + 1]);
  // end caps
  for (const [ring, sign] of [[R[0], -1], [R[R.length - 1], 1]] as const) {
    const n: [number, number, number] = [d[0] * sign, d[1] * sign, 0];
    const c = b.vert([ring.x, ring.y, 0], n, ring.sTop, ring);
    const ids: number[] = [];
    for (let j = 0; j <= seg; j++) {
      const a = (2 * Math.PI * j) / seg;
      ids.push(b.vert([ring.x + r * u[0] * Math.cos(a), ring.y + r * u[1] * Math.cos(a), r * Math.sin(a)], n, ring.sTop, ring));
    }
    for (let j = 0; j < seg; j++) (sign > 0 ? b.idx.push(c, ids[j], ids[j + 1]) : b.idx.push(c, ids[j + 1], ids[j]));
  }
  return b.build();
}

/** Rectangular beam: top/bottom faces carry the top/bottom fibre values, sides interpolate through the depth. */
function box(part: PartSpec): THREE.BufferGeometry {
  const b = new Builder();
  const R = part.rings;
  const ht = part.halfTop ?? 0.25, hb = part.halfBot ?? 0.25, hw = part.halfWidth ?? 0.15;
  const strip = (pa: (r: Ring) => [number, number, number], pb: (r: Ring) => [number, number, number],
    n: [number, number, number], sa: (r: Ring) => number, sb: (r: Ring) => number) => {
    const ids = R.map((r) => [b.vert(pa(r), n, sa(r), r), b.vert(pb(r), n, sb(r), r)]);
    for (let k = 0; k < ids.length - 1; k++) b.quad(ids[k][0], ids[k + 1][0], ids[k + 1][1], ids[k][1]);
  };
  const top = (r: Ring) => r.sTop, bot = (r: Ring) => r.sBot;
  strip((r) => [r.x, r.y + ht, hw], (r) => [r.x, r.y + ht, -hw], [0, 1, 0], top, top);
  strip((r) => [r.x, r.y - hb, -hw], (r) => [r.x, r.y - hb, hw], [0, -1, 0], bot, bot);
  strip((r) => [r.x, r.y - hb, hw], (r) => [r.x, r.y + ht, hw], [0, 0, 1], bot, top);
  strip((r) => [r.x, r.y + ht, -hw], (r) => [r.x, r.y - hb, -hw], [0, 0, -1], top, bot);
  for (const [r, sign] of [[R[0], -1], [R[R.length - 1], 1]] as const) {
    const n: [number, number, number] = [sign, 0, 0];
    const a = b.vert([r.x, r.y + ht, hw], n, r.sTop, r);
    const c = b.vert([r.x, r.y + ht, -hw], n, r.sTop, r);
    const d = b.vert([r.x, r.y - hb, -hw], n, r.sBot, r);
    const e = b.vert([r.x, r.y - hb, hw], n, r.sBot, r);
    if (sign > 0) b.quad(a, e, d, c);
    else b.quad(a, c, d, e);
  }
  return b.build();
}

export function partGeometry(part: PartSpec): THREE.BufferGeometry {
  return part.shape === 'box' ? box(part) : tube(part);
}

export function partCentroid(part: PartSpec): [number, number] {
  const R = part.rings;
  return [(R[0].x + R[R.length - 1].x) / 2, (R[0].y + R[R.length - 1].y) / 2];
}
