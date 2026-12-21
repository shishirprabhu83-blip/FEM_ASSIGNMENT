import { Line } from '@react-three/drei';
import { LabelProjector, ScreenLabel } from './labels';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { anim } from '../lib/anim';
import { fmt } from '../lib/format';
import { beamDepth, toWorld, type FieldResult, type PartSpec, type Probe, type Xf } from '../lib/fields';
import type { SceneModel } from '../modules/types';
import type { ViewState } from '../store/studio';
import { partCentroid, partGeometry } from './geometry';
import { makeContourMaterial } from './material';
import { useTheme } from '../lib/theme';
import { Arrow, C_GHOST, C_LOAD, C_STEEL, Dimension, Label, MomentArrow, Support } from './Symbols';

export interface SceneProps {
  scene: SceneModel;
  xf: Xf;
  parts: PartSpec[];
  field: FieldResult | null;
  /** deformation scale for the result view */
  scale: number;
  view: ViewState;
  /** truss editing */
  onAddNode?: (x: number, y: number) => void;
  onAddMember?: (a: string, b: string) => void;
  snap?: number;
}

/* ----------------------------------------------------------------- parts */
function Parts({ parts, field, scale, view }: { parts: PartSpec[]; field: FieldResult | null; scale: number; view: ViewState }) {
  const mat = useMemo(() => makeContourMaterial(), []);
  const geos = useMemo(() => parts.map((p) => ({ g: partGeometry(p), c: partCentroid(p), id: p.id })), [parts]);
  const edges = useMemo(() => geos.map((x) => new THREE.EdgesGeometry(x.g, 30)), [geos]);
  const meshRefs = useRef<(THREE.Object3D | null)[]>([]);
  const xr = useMemo(() => {
    let a = Infinity, b = -Infinity;
    for (const p of parts) for (const r of p.rings) {
      a = Math.min(a, r.x);
      b = Math.max(b, r.x);
    }
    return [a, b];
  }, [parts]);
  useEffect(() => () => {
    geos.forEach((x) => x.g.dispose());
    edges.forEach((e) => e.dispose());
  }, [geos, edges]);
  useEffect(() => () => mat.dispose(), [mat]);

  useFrame(({ clock }) => {
    const u = mat.uniforms;
    if (field) {
      const span = field.max - field.min;
      const flat = !(Math.abs(span) > 1e-12 * Math.max(Math.abs(field.max), Math.abs(field.min), 1e-300));
      u.uMin.value = field.min;
      u.uMax.value = flat ? field.min : field.max; // constant field → middle band
      u.uBands.value = view.bands ? 9 : 0;
      u.uGray.value = 0;
      const play = view.playing ? 0.5 - 0.5 * Math.cos(clock.elapsedTime * 2.2) : 1;
      u.uDefScale.value = scale * anim.deform * play;
      u.uSweep.value = anim.sweep * 1.02;
    } else {
      u.uGray.value = 1;
      u.uDefScale.value = 0;
    }
    u.uXmin.value = xr[0];
    u.uXmax.value = xr[1];
    const ex = anim.explode;
    geos.forEach((g, i) => {
      const o = meshRefs.current[i];
      if (!o) return;
      const len = Math.hypot(g.c[0], g.c[1]) || 1;
      o.position.set((g.c[0] / len) * ex * 0.9, (g.c[1] / len) * ex * 0.9 + ex * 0.15, 0);
    });
  });

  return (
    <group>
      {geos.map((x, i) => (
        <group key={`${x.id}-${i}`} ref={(o) => { meshRefs.current[i] = o; }}>
          <mesh geometry={x.g} material={mat} />
          {field && view.showUndeformed && (
            <lineSegments geometry={edges[i]}>
              <lineBasicMaterial color={C_GHOST} transparent opacity={0.28} />
            </lineSegments>
          )}
        </group>
      ))}
    </group>
  );
}

/* ----------------------------------------------------------------- tags */
const TAG_UP = { transform: 'translateY(-18px)' };
const TAG_DOWN = { transform: 'translateY(18px)' };
function Tag({ probe, scale, field, kind, view }: { probe: Probe; scale: number; field: FieldResult; kind: 'max' | 'min'; view: ViewState }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const play = view.playing ? 0.5 - 0.5 * Math.cos(clock.elapsedTime * 2.2) : 1;
    const k = scale * anim.deform * play;
    ref.current?.position.set(probe.x + probe.dx * k, probe.y + probe.dy * k, 0.3);
    if (ref.current) ref.current.visible = anim.sweep > 0.98;
  });
  const unit = field.unit === '-' ? '' : ` ${field.unit}`;
  return (
    <group ref={ref}>
      <ScreenLabel position={[0, 0, 0]} z={30} className={kind === 'max' ? 'tag-max' : 'tag-min'}
        style={kind === 'max' ? TAG_UP : TAG_DOWN}>
        {kind === 'max' ? 'MAX' : 'MIN'} {fmt(kind === 'max' ? field.max : field.min)}{unit}
      </ScreenLabel>
    </group>
  );
}

/* ----------------------------------------------------------------- loads + supports */
function Loads({ scene, xf }: { scene: SceneModel; xf: Xf }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!ref.current) return;
    ref.current.position.y = anim.loadsLift * 2.2;
    ref.current.visible = anim.loadsLift < 0.999;
  });
  const W = (x: number, y: number) => toWorld(xf, x, y);
  const items: ReactNode[] = [];
  const beamTop = (i: number) => {
    const e = scene.elements.find((el) => el.i === i || el.j === i);
    return beamDepth(e?.yTop, e?.yBot, xf);
  };
  scene.pointLoads.forEach((p, k) => {
    const nd = scene.nodes[p.node];
    if (!nd) return;
    const [x, y] = W(nd.x, nd.y);
    if (scene.kind === 'beam') {
      const { ht, hb } = beamTop(p.node);
      const down = p.fy < 0;
      const head: [number, number] = down ? [x, y + ht + 0.04] : [x, y - hb - 0.04];
      const tail: [number, number] = down ? [x, head[1] + 1.4] : [x, head[1] - 1.4];
      items.push(<Arrow key={`p${k}`} from={tail} to={head} />, <Label key={`pl${k}`} at={[tail[0], tail[1] + (down ? 0.25 : -0.25)]} className="lbl-load">{p.label}</Label>);
    } else if (scene.kind === 'axial') {
      const isEnd = p.node === 0 || p.node === scene.nodes.length - 1;
      const outward = (p.node === 0 && p.fx < 0) || (p.node === scene.nodes.length - 1 && p.fx > 0);
      const d = Math.sign(p.fx);
      const yy = isEnd ? y : y + 0.75;
      const from: [number, number] = outward ? [x + d * 0.05, yy] : [x - d * 1.4, yy];
      const to: [number, number] = outward ? [x + d * 1.4, yy] : [x - d * 0.05, yy];
      items.push(<Arrow key={`p${k}`} from={from} to={to} />, <Label key={`pl${k}`} at={[(from[0] + to[0]) / 2, yy + 0.4]} className="lbl-load">{p.label}</Label>);
    } else {
      const L = Math.hypot(p.fx, p.fy) || 1;
      const d = [p.fx / L, p.fy / L];
      const head: [number, number] = [x - d[0] * 0.2, y - d[1] * 0.2];
      const tail: [number, number] = [head[0] - d[0] * 1.4, head[1] - d[1] * 1.4];
      items.push(<Arrow key={`p${k}`} from={tail} to={head} />, <Label key={`pl${k}`} at={[tail[0] - d[0] * 0.3, tail[1] - d[1] * 0.3]} className="lbl-load">{p.label}</Label>);
    }
  });
  scene.moments.forEach((m, k) => {
    const nd = scene.nodes[m.node];
    if (!nd) return;
    const [x, y] = W(nd.x, nd.y);
    items.push(<MomentArrow key={`m${k}`} at={[x, y]} ccw={m.m > 0} r={0.6} />, <Label key={`ml${k}`} at={[x, y + 0.95]} className="lbl-load">{m.label}</Label>);
  });
  const wMax = Math.max(...scene.distLoads.filter((d) => !d.axial).flatMap((d) => [Math.abs(d.w1), Math.abs(d.w2)]), 1e-30);
  scene.distLoads.forEach((d, k) => {
    const [x1] = W(d.x1, 0);
    const [x2] = W(d.x2, 0);
    const n = Math.max(2, Math.round((x2 - x1) / 0.45) + 1);
    if (d.axial) {
      const yy = 0.85 + k * 0.45;
      const dir = Math.sign(d.w1 || d.w2) || 1;
      const arr = [];
      for (let i = 0; i < n - 1; i++) {
        const xa = x1 + ((x2 - x1) * (i + 0.15)) / (n - 1);
        arr.push(<Arrow key={i} from={dir > 0 ? [xa, yy] : [xa + 0.3, yy]} to={dir > 0 ? [xa + 0.3, yy] : [xa, yy]} radius={0.02} />);
      }
      items.push(
        <group key={`d${k}`}>{arr}<Line points={[[x1, yy - 0.12, 0], [x2, yy - 0.12, 0]]} color={C_LOAD} lineWidth={1} /></group>,
        <Label key={`dl${k}`} at={[(x1 + x2) / 2, yy + 0.3]} className="lbl-load">{d.label}</Label>,
      );
      return;
    }
    const i0 = scene.nodes.findIndex((nd) => Math.abs(nd.x - d.x1) < 1e-9 * scene.span + 1e-12);
    const { ht, hb } = beamTop(Math.max(i0, 0));
    const tails: [number, number, number][] = [];
    const arr = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const w = d.w1 + (d.w2 - d.w1) * t;
      const x = x1 + (x2 - x1) * t;
      const len = 0.25 + (0.85 * Math.abs(w)) / wMax;
      const down = (d.w1 + d.w2) / 2 <= 0;
      const head: [number, number] = down ? [x, ht + 0.04] : [x, -hb - 0.04];
      const tail: [number, number] = down ? [x, head[1] + len] : [x, head[1] - len];
      tails.push([tail[0], tail[1], 0]);
      if (Math.abs(w) > 1e-12) arr.push(<Arrow key={i} from={tail} to={head} radius={0.022} />);
    }
    const top = tails.reduce((m, p) => (Math.abs(p[1]) > Math.abs(m) ? p[1] : m), 0);
    items.push(
      <group key={`d${k}`}>{arr}<Line points={tails} color={C_LOAD} lineWidth={2} /></group>,
      <Label key={`dl${k}`} at={[(x1 + x2) / 2, top + Math.sign(top || 1) * 0.3]} className="lbl-load">{d.label}</Label>,
    );
  });
  return <group ref={ref}>{items}</group>;
}

function Supports({ scene, xf }: { scene: SceneModel; xf: Xf }) {
  return (
    <group>
      {scene.supports.map((s, k) => {
        const nd = scene.nodes[s.node];
        if (!nd) return null;
        const [x, y] = toWorld(xf, nd.x, nd.y);
        if (scene.kind === 'beam') {
          const e = scene.elements.find((el) => el.i === s.node || el.j === s.node);
          const { hb } = beamDepth(e?.yTop, e?.yBot, xf);
          if (s.type === 'fixed') return <Support key={k} at={[x, y]} type="fixed" side={s.side || -1} label={s.label} />;
          return <Support key={k} at={[x, y - hb]} type={s.type} label={s.label} />;
        }
        if (scene.kind === 'axial') {
          if (s.type === 'gap') return <Support key={k} at={[x, y]} type="gap" gap={(s.gap ?? 0) * xf.s} side={s.side ?? 1} label={s.label} size={1.1} />;
          return <Support key={k} at={[x, y]} type="wall" side={s.side ?? -1} label={s.label} size={1.1} />;
        }
        return <Support key={k} at={[x, y - 0.14]} type={s.type} angle={s.angle ?? 0} label={s.label} />;
      })}
    </group>
  );
}

/* ----------------------------------------------------------------- labels */
function Labels({ scene, xf, view, parts }: { scene: SceneModel; xf: Xf; view: ViewState; parts: PartSpec[] }) {
  const els = useRef(new Set<HTMLDivElement>());
  useFrame(() => {
    const s = anim.labels;
    els.current.forEach((el) => {
      el.style.opacity = String(Math.min(1, s * 1.3));
      el.style.transform = `scale(${0.4 + 0.6 * Math.min(1, s)})`;
    });
  });
  const reg = (el: HTMLDivElement | null) => {
    if (el) els.current.add(el);
  };
  const dy = scene.kind === 'truss' ? 0.38 : scene.kind === 'axial' ? 0.75 : 0.7;
  return (
    <group>
      {view.showNodes && scene.nodes.map((n, i) => {
        const [x, y] = toWorld(xf, n.x, n.y);
        return <Label key={`n${i}`} at={[x + (scene.kind === 'truss' ? 0.3 : 0), y + dy]} className="lbl-node" refCb={reg}>{n.label}</Label>;
      })}
      {view.showElements && parts.map((p, i) => {
        const [cx, cy] = partCentroid(p);
        const off = scene.kind === 'truss' ? 0 : scene.kind === 'axial' ? -0.75 : -0.62;
        return <Label key={`e${i}`} at={[cx, cy + off]} className="lbl-elem" refCb={reg}>{p.id}</Label>;
      })}
    </group>
  );
}

function Dims({ scene, xf }: { scene: SceneModel; xf: Xf }) {
  const base = scene.kind === 'beam' ? 1.75 : scene.kind === 'axial' ? 1.45 : 1.6;
  return (
    <group>
      {scene.dims.map((d, i) => {
        const a = toWorld(xf, d.a[0], d.a[1]);
        const b = toWorld(xf, d.b[0], d.b[1]);
        return <Dimension key={i} a={a} b={b} off={d.offset * base} label={d.label} />;
      })}
    </group>
  );
}

/* ----------------------------------------------------------------- truss nodes + editing */
function TrussNodes({ scene, xf, field, scale, view, onAddNode, onAddMember, snap }: SceneProps) {
  const [drag, setDrag] = useState<{ from: number; to: [number, number] } | null>(null);
  const lastDragEnd = useRef(0);
  const endDrag = () => {
    if (drag) lastDragEnd.current = performance.now();
    setDrag(null);
  };
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const disp = useMemo(() => {
    if (!field) return null;
    // node displacement = ring displacement at the matching member end
    const map = new Map<string, [number, number]>();
    for (const p of field.parts) {
      const a = p.rings[0], b = p.rings[p.rings.length - 1];
      map.set(`${a.x.toFixed(5)},${a.y.toFixed(5)}`, [a.dx, a.dy]);
      map.set(`${b.x.toFixed(5)},${b.y.toFixed(5)}`, [b.dx, b.dy]);
    }
    return map;
  }, [field]);
  const pts = scene.nodes.map((n) => toWorld(xf, n.x, n.y));
  useFrame(({ clock }) => {
    const play = view.playing ? 0.5 - 0.5 * Math.cos(clock.elapsedTime * 2.2) : 1;
    const k = field ? scale * anim.deform * play : 0;
    pts.forEach((p, i) => {
      const m = refs.current[i];
      if (!m) return;
      const d = disp?.get(`${p[0].toFixed(5)},${p[1].toFixed(5)}`) ?? [0, 0];
      m.position.set(p[0] + d[0] * k, p[1] + d[1] * k, 0);
    });
  });
  const edit = view.editMode && !field;
  const toModel = (wx: number, wy: number): [number, number] => {
    const s = snap ?? 0;
    let x = wx / xf.s + xf.cx, y = wy / xf.s + xf.cy;
    if (s > 0) {
      x = Math.round(x / s) * s;
      y = Math.round(y / s) * s;
    }
    return [x, y];
  };
  return (
    <group>
      {pts.map((p, i) => (
        <mesh
          key={i}
          ref={(m) => { refs.current[i] = m; }}
          position={[p[0], p[1], 0]}
          onPointerDown={edit ? (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setDrag({ from: i, to: p }); } : undefined}
          onPointerUp={edit ? (e: ThreeEvent<PointerEvent>) => {
            e.stopPropagation();
            if (drag && drag.from !== i) onAddMember?.(scene.nodes[drag.from].label, scene.nodes[i].label);
            endDrag();
          } : undefined}
          onPointerOver={edit ? () => { document.body.style.cursor = 'crosshair'; } : undefined}
          onPointerOut={edit ? () => { document.body.style.cursor = ''; } : undefined}
        >
          <sphereGeometry args={[edit ? 0.2 : 0.13, 20, 16]} />
          <meshStandardMaterial color={edit ? C_LOAD : C_STEEL} metalness={0.3} roughness={0.4} />
        </mesh>
      ))}
      {edit && (
        <>
          <mesh
            position={[0, 0, -0.01]}
            onPointerMove={(e) => drag && setDrag({ ...drag, to: [e.point.x, e.point.y] })}
            onPointerUp={endDrag}
            onClick={(e) => {
              if (drag || e.delta > 6 || performance.now() - lastDragEnd.current < 350) return;
              const [x, y] = toModel(e.point.x, e.point.y);
              onAddNode?.(x, y);
            }}
          >
            <planeGeometry args={[400, 400]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          <EditGrid xf={xf} snap={snap ?? 1} />
          {drag && <Line points={[[pts[drag.from][0], pts[drag.from][1], 0.02], [drag.to[0], drag.to[1], 0.02]]} color={C_LOAD} lineWidth={3} dashed dashSize={0.15} gapSize={0.1} />}
        </>
      )}
    </group>
  );
}

function EditGrid({ xf, snap }: { xf: Xf; snap: number }) {
  const geo = useMemo(() => {
    const step = snap * xf.s;
    const pts: number[] = [];
    if (step > 0.05) {
      const n = Math.min(200, Math.ceil(16 / step));
      const ox = (-xf.cx * xf.s) % step, oy = (-xf.cy * xf.s) % step;
      for (let i = -n; i <= n; i++) {
        pts.push(ox + i * step, -16, -0.02, ox + i * step, 16, -0.02);
        pts.push(-16, oy + i * step, -0.02, 16, oy + i * step, -0.02);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [xf, snap]);
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial color="#4f8cff" transparent opacity={0.12} />
    </lineSegments>
  );
}

/* ----------------------------------------------------------------- root */
export function SceneContents(props: SceneProps) {
  const { scene, xf, parts, field, scale, view } = props;
  const showLoads = view.showLoads;
  const theme = useTheme((t) => t.theme); // remount on theme change so every symbol picks up the new colours
  return (
    <group key={theme}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[6, 10, 12]} intensity={1.4} />
      <Parts parts={parts} field={field} scale={scale} view={view} />
      {scene.kind === 'truss' && <TrussNodes {...props} />}
      <Supports scene={scene} xf={xf} />
      {showLoads && <Loads scene={scene} xf={xf} />}
      <Labels scene={scene} xf={xf} view={view} parts={parts} />
      <LabelProjector />
      {view.showDims && !field && <Dims scene={scene} xf={xf} />}
      {field?.maxProbe && <Tag probe={field.maxProbe} scale={scale} field={field} kind="max" view={view} />}
      {field?.minProbe && field.max !== field.min && <Tag probe={field.minProbe} scale={scale} field={field} kind="min" view={view} />}
    </group>
  );
}
