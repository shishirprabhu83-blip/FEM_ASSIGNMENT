import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion } from '../lib/anim';
import { useTheme } from '../lib/theme';

/*
 * Landing-page hero: an illustrative 3D Pratt-truss bridge that assembles
 * member by member, then gets its supports and loads. It is a picture of a
 * structure, not a solved result, and the page labels it as such.
 */

const PANELS = 6;
const L = 9; // span
const H = 1.7; // depth
const Z = 0.95; // half width between the two truss planes

type V3 = [number, number, number];

function buildBridge() {
  const nodes: V3[] = [];
  const idx: Record<string, number> = {};
  const add = (key: string, p: V3) => {
    idx[key] = nodes.length;
    nodes.push(p);
  };
  for (const z of [Z, -Z]) {
    for (let i = 0; i <= PANELS; i++) add(`b${i}${z}`, [-L / 2 + (i * L) / PANELS, -H / 2, z]);
    for (let i = 1; i < PANELS; i++) add(`t${i}${z}`, [-L / 2 + (i * L) / PANELS, H / 2, z]);
  }
  const members: { a: number; b: number; plane: boolean; order: number }[] = [];
  const m = (a: string, b: string, order: number, plane = true) => members.push({ a: idx[a], b: idx[b], plane, order });
  for (const z of [Z, -Z]) {
    for (let i = 0; i < PANELS; i++) m(`b${i}${z}`, `b${i + 1}${z}`, i);
    m(`b0${z}`, `t1${z}`, 6);
    m(`t${PANELS - 1}${z}`, `b${PANELS}${z}`, 6);
    for (let i = 1; i < PANELS - 1; i++) m(`t${i}${z}`, `t${i + 1}${z}`, 7 + i);
    for (let i = 1; i < PANELS; i++) m(`t${i}${z}`, `b${i}${z}`, 12 + i * 0.5);
    for (let i = 1; i < PANELS / 2; i++) m(`t${i}${z}`, `b${i + 1}${z}`, 15 + i * 0.5);
    for (let i = PANELS / 2 + 1; i < PANELS; i++) m(`t${i}${z}`, `b${i - 1}${z}`, 15 + i * 0.5);
  }
  // cross members linking the two planes
  for (let i = 0; i <= PANELS; i++) m(`b${i}${Z}`, `b${i}${-Z}`, 19 + i * 0.4, false);
  for (let i = 1; i < PANELS; i++) m(`t${i}${Z}`, `t${i}${-Z}`, 21 + i * 0.4, false);
  const front = Array.from({ length: 2 * PANELS }, (_, i) => i); // node indices of the front plane
  return { nodes, members, idx, front };
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), dir = new THREE.Vector3();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => 1 - (1 - v) ** 3;

function Bridge({ labels, reduce }: { labels: React.RefObject<(HTMLDivElement | null)[]>; reduce: boolean }) {
  const { nodes, members, idx, front } = useMemo(buildBridge, []);
  const memRefs = useRef<(THREE.Mesh | null)[]>([]);
  const nodeRefs = useRef<(THREE.Mesh | null)[]>([]);
  const sup = useRef<THREE.Group>(null);
  const loads = useRef<THREE.Group>(null);
  const group = useRef<THREE.Group>(null);
  const { camera, size, pointer } = useThree();
  const theme = useTheme((s) => s.theme);
  const steel = theme === 'dark' ? '#c9d2df' : '#56637a';
  const accent = theme === 'dark' ? '#4f8cff' : '#2456d6';
  const cyan = theme === 'dark' ? '#3fd5f2' : '#0a8fb0';
  const t0 = useRef<number | null>(null);
  const proj = new THREE.Vector3();

  const loadAt = [2, 3, 4].map((i) => idx[`t${i}${Z}`]);

  useFrame((state) => {
    if (t0.current === null) t0.current = state.clock.elapsedTime;
    const t = reduce ? 99 : state.clock.elapsedTime - t0.current;
    const k = 0.11; // seconds per assembly "order" unit
    // breathing sag after assembly (illustrative only)
    const sag = reduce ? 0 : 0.07 * clamp01((t - 4.2) / 0.8) * (0.6 + 0.4 * Math.sin(t * 1.4));
    const pos = nodes.map(([x, y, z]) => [x, y - sag * Math.sin((Math.PI * (x + L / 2)) / L), z] as V3);

    members.forEach((mb, i) => {
      const mesh = memRefs.current[i];
      if (!mesh) return;
      const p = ease(clamp01((t - 0.3 - mb.order * k) / 0.45));
      tmpA.set(...pos[mb.a]);
      tmpB.set(...pos[mb.b]);
      dir.subVectors(tmpB, tmpA);
      const len = dir.length();
      mesh.visible = p > 0.001;
      mesh.scale.set(1, Math.max(p, 1e-4) * len, 1);
      mesh.position.copy(tmpA).addScaledVector(dir, p * 0.5);
      mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    });
    nodes.forEach((_, i) => {
      const n = nodeRefs.current[i];
      if (!n) return;
      const first = Math.min(...members.filter((m) => m.a === i || m.b === i).map((m) => m.order));
      const s = ease(clamp01((t - 0.3 - first * k) / 0.3));
      n.scale.setScalar(s);
      n.position.set(...pos[i]);
    });
    const sp = ease(clamp01((t - 3.3) / 0.6));
    sup.current?.scale.set(1, Math.max(sp, 1e-4), 1);
    if (loads.current) {
      const lp = clamp01((t - 3.8) / 0.7);
      loads.current.children.forEach((c, j) => {
        const [x, y, z] = pos[loadAt[j]];
        const drop = (1 - ease(lp)) * 2.4 + (reduce ? 0 : 0.05 * Math.sin(t * 2 + j));
        c.position.set(x, y + 0.18 + drop, z);
        c.visible = lp > 0;
      });
    }
    // parallax toward the pointer + slow camera drift
    if (group.current && !reduce) {
      group.current.rotation.y += ((pointer.x * 0.35 - 0.35 + 0.12 * Math.sin(t * 0.25)) - group.current.rotation.y) * 0.04;
      group.current.rotation.x += ((-pointer.y * 0.12 + 0.18) - group.current.rotation.x) * 0.04;
    }
    // screen-space labels (front plane numbering)
    const lab = labels.current;
    if (lab && group.current) {
      const show = clamp01((t - 4.4) / 0.6);
      front.forEach((ni, j) => {
        const el = lab[j];
        if (!el) return;
        proj.set(...pos[ni]).applyMatrix4(group.current!.matrixWorld).project(camera);
        el.style.transform = `translate(-50%,-50%) translate(${((proj.x + 1) / 2) * size.width}px, ${((1 - proj.y) / 2) * size.height - 16}px)`;
        el.style.opacity = String(show);
      });
    }
  });

  return (
    <group ref={group} rotation={[0.18, -0.35, 0]}>
      {members.map((mb, i) => (
        <mesh key={i} ref={(el) => { memRefs.current[i] = el; }}>
          <cylinderGeometry args={[mb.plane ? 0.045 : 0.03, mb.plane ? 0.045 : 0.03, 1, 10]} />
          <meshStandardMaterial color={mb.plane ? steel : accent} metalness={0.75} roughness={0.32} emissive={mb.plane ? '#000' : accent} emissiveIntensity={mb.plane ? 0 : 0.35} />
        </mesh>
      ))}
      {nodes.map((_, i) => (
        <mesh key={i} ref={(el) => { nodeRefs.current[i] = el; }}>
          <sphereGeometry args={[0.085, 16, 12]} />
          <meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={0.6} />
        </mesh>
      ))}
      {/* supports: pins at the left end, rollers at the right */}
      <group ref={sup} position={[0, -H / 2, 0]}>
        {[Z, -Z].map((z) => (
          <group key={z}>
            <mesh position={[-L / 2, -0.22, z]}><coneGeometry args={[0.22, 0.4, 4]} /><meshStandardMaterial color={steel} metalness={0.5} roughness={0.5} /></mesh>
            <mesh position={[L / 2, -0.2, z]}><coneGeometry args={[0.2, 0.32, 4]} /><meshStandardMaterial color={steel} metalness={0.5} roughness={0.5} /></mesh>
            <mesh position={[L / 2, -0.45, z]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.08, 0.08, 0.36, 16]} /><meshStandardMaterial color={steel} /></mesh>
          </group>
        ))}
        <mesh position={[-L / 2, -0.44, 0]}><boxGeometry args={[0.7, 0.05, 2 * Z + 0.6]} /><meshStandardMaterial color={steel} /></mesh>
        <mesh position={[L / 2, -0.55, 0]}><boxGeometry args={[0.7, 0.05, 2 * Z + 0.6]} /><meshStandardMaterial color={steel} /></mesh>
      </group>
      {/* applied loads */}
      <group ref={loads}>
        {loadAt.map((n) => (
          <group key={n}>
            <mesh position={[0, 0.55, 0]}><cylinderGeometry args={[0.035, 0.035, 0.8, 10]} /><meshStandardMaterial color={cyan} emissive={cyan} emissiveIntensity={0.7} /></mesh>
            <mesh position={[0, 0.1, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.11, 0.24, 16]} /><meshStandardMaterial color={cyan} emissive={cyan} emissiveIntensity={0.7} /></mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

export default function HeroScene() {
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const reduce = prefersReducedMotion();
  // render only while the hero is on screen
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver((es) => setVisible(es.some((e) => e.isIntersecting)));
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={box} className="relative h-full w-full" data-testid="hero-scene">
      <Canvas frameloop={visible ? 'always' : 'never'} camera={{ position: [0, 1.2, 12.8], fov: 40 }} dpr={[1, 1.75]} gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}>
        <ambientLight intensity={0.55} />
        <directionalLight position={[5, 8, 6]} intensity={1.6} />
        <pointLight position={[-6, 2, 4]} intensity={18} color="#4f8cff" />
        <Bridge labels={labels} reduce={reduce} />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {Array.from({ length: 2 * PANELS }, (_, j) => (
          <div key={j} ref={(el) => { labels.current[j] = el; }} className="num absolute left-0 top-0 rounded-full border border-accent/50 bg-ink-950/70 px-1.5 text-[10px] text-ink-200" style={{ opacity: 0 }}>
            {j + 1}
          </div>
        ))}
      </div>
    </div>
  );
}
