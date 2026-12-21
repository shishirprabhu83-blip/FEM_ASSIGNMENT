import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import * as THREE from 'three';
import { create } from 'zustand';

/*
 * Screen-space labels for the 3D viewport.
 *
 * <ScreenLabel> lives inside the <Canvas> and only places an empty anchor group in the scene.
 * <LabelLayer> lives in the normal DOM on top of the canvas and renders every label once.
 * <LabelProjector> projects each anchor to pixels every frame and writes the CSS transform
 * directly, so moving labels never re-render React.
 *
 * This replaces drei's <Html>, which mounts a separate React root per label; with React 19
 * those roots were unmounted during a render and threw "removeChild … not a child" errors
 * when the scene switched between the live model and the solved result.
 */

interface Entry {
  id: number;
  className: string;
  children: ReactNode;
  style?: CSSProperties;
  refCb?: (el: HTMLDivElement | null) => void;
  z: number;
}

const useLabelStore = create<{ items: Record<number, Entry> }>(() => ({ items: {} }));
const anchors = new Map<number, THREE.Object3D>();
const elements = new Map<number, HTMLDivElement>();
let seq = 0;

function upsert(e: Entry) {
  useLabelStore.setState((s) => ({ items: { ...s.items, [e.id]: e } }));
}
function drop(id: number) {
  useLabelStore.setState((s) => {
    if (!(id in s.items)) return s;
    const items = { ...s.items };
    delete items[id];
    return { items };
  });
}

export function ScreenLabel({ position, className, children, style, refCb, z = 20 }: {
  position: [number, number, number];
  className: string;
  children: ReactNode;
  style?: CSSProperties;
  refCb?: (el: HTMLDivElement | null) => void;
  z?: number;
}) {
  const id = useMemo(() => ++seq, []);
  const group = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    if (group.current) anchors.set(id, group.current);
    return () => {
      anchors.delete(id);
      drop(id);
    };
  }, [id]);
  useLayoutEffect(() => {
    upsert({ id, className, children, style, refCb, z });
  }, [id, className, children, style, refCb, z]);
  return <group ref={group} position={position} />;
}

/** DOM layer, place it as a sibling directly after the <Canvas>, inside the same positioned box. */
export function LabelLayer() {
  const items = useLabelStore((s) => s.items);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 1 }} aria-hidden>
      {Object.values(items).map((e) => (
        <div
          key={e.id}
          ref={(el) => {
            if (el) elements.set(e.id, el);
            else elements.delete(e.id);
          }}
          className="invisible absolute left-0 top-0 will-change-transform"
          style={{ zIndex: e.z }}
        >
          <div ref={e.refCb} className={e.className} style={e.style}>{e.children}</div>
        </div>
      ))}
    </div>
  );
}

function visibleInScene(o: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** Inside the <Canvas>: keeps every label glued to its anchor. */
export function LabelProjector() {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    for (const [id, el] of elements) {
      const o = anchors.get(id);
      if (!o || !visibleInScene(o)) {
        if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden';
        continue;
      }
      o.updateWorldMatrix(true, false);
      v.setFromMatrixPosition(o.matrixWorld).project(camera);
      if (v.z < -1 || v.z > 1) {
        el.style.visibility = 'hidden';
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * size.width;
      const y = (-v.y * 0.5 + 0.5) * size.height;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (el.style.visibility !== 'visible') el.style.visibility = 'visible';
    }
  });
  return null;
}
