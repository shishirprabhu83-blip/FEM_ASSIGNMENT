import { GizmoHelper, GizmoViewport, OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAnimUI } from '../lib/anim';
import { autoScale, buildField, fieldOptions, makeXf, modelParts, resolveField, type Xf } from '../lib/fields';
import { fmt } from '../lib/format';
import { MODULES } from '../modules';
import { useActive, useStudio } from '../store/studio';
import { KMatrixOverlay, kLayout } from './KMatrixOverlay';
import { LabelLayer } from './labels';
import { Legend } from './Legend';
import { SceneContents } from './Scene';
import { useSolveTimeline } from './useSolveTimeline';

type Controls = { target: { set: (x: number, y: number, z: number) => void }; update: () => void };

function CameraRig({ signal, edit }: { signal: string; edit: boolean }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    if (edit) camera.position.set(0, 0, 22);
    else camera.position.set(2.6, 2.4, 21);
    camera.lookAt(0, 0, 0);
    const c = controls as unknown as Controls | null;
    if (c) {
      c.target.set(0, 0, 0);
      c.update();
    }
  }, [signal, edit, camera, controls]);
  return null;
}

const niceStep = (span: number) => {
  const raw = span / 20;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= raw) ?? p;
};

export function Viewport() {
  const { kind, st } = useActive();
  const view = useStudio((s) => s.view);
  const setView = useStudio((s) => s.setView);
  const solveSeq = useStudio((s) => s.solveSeq);
  const quick = useStudio((s) => s.quick);
  const addNode = useStudio((s) => s.addTrussNode);
  const addMember = useStudio((s) => s.addTrussMember);
  const running = useAnimUI((s) => s.running);
  const [resetN, setResetN] = useState(0);
  const def = MODULES[kind!];
  const m = st!;

  const showResult = !!m.result && !m.stale && !!m.solvedModel && !view.editMode;
  const liveScene = useMemo(() => def.scene(m.model), [def, m.model]);
  const scene = useMemo(() => (showResult ? def.scene(m.solvedModel!) : liveScene), [showResult, def, m.solvedModel, liveScene]);

  const frozen = useRef<Xf | null>(null);
  const xfLive = useMemo(() => makeXf(scene), [scene]);
  if (!view.editMode) frozen.current = null;
  else if (!frozen.current) frozen.current = xfLive;
  const xf = view.editMode && frozen.current ? frozen.current : xfLive;

  const fieldKey = resolveField(kind!, m.result, view.field);
  const field = useMemo(
    () => (showResult ? buildField(kind!, fieldKey, m.result!, scene, m.solvedModel!.units, xf) : null),
    [showResult, kind, fieldKey, m.result, scene, m.solvedModel, xf],
  );
  const parts = useMemo(() => (field ? field.parts : modelParts(scene, xf)), [field, scene, xf]);
  const auto = field ? autoScale(field.maxDisp) : 1;
  const scale = view.scale ?? auto;
  const k = useMemo(() => (showResult && m.result ? kLayout(m.result) : null), [showResult, m.result]);
  const overlayRef = useRef<HTMLDivElement>(null);
  const tl = useSolveTimeline(solveSeq, showResult, overlayRef, quick);
  const [snap, setSnap] = useState<number>(() => niceStep(liveScene.span));

  const opts = fieldOptions(kind!, m.result);
  const maxS = Math.max(auto * 5, 10);
  const sliderVal = Math.round((Math.log10(Math.max(scale, 1)) / Math.log10(maxS)) * 1000);
  const toggle = (key: 'showNodes' | 'showElements' | 'showDims' | 'showLoads' | 'showUndeformed', label: string) => (
    <button className="btn btn-sm" aria-pressed={view[key]} style={view[key] ? { borderColor: 'var(--color-accent)', color: 'var(--color-accent)' } : undefined}
      onClick={() => setView({ [key]: !view[key] })}>{label}</button>
  );

  return (
    <div id="fem-viewport" className="bg-grid relative h-full w-full overflow-hidden">
      <Canvas
        camera={{ position: [2.6, 2.4, 21], fov: 38, near: 0.1, far: 500 }}
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
        onPointerMissed={() => undefined}
      >
        <SceneContents
          scene={scene} xf={xf} parts={parts} field={field} scale={scale} view={view}
          onAddNode={(x, y) => addNode(x, y)} onAddMember={addMember} snap={snap}
        />
        <OrbitControls makeDefault enableDamping dampingFactor={0.12} enableRotate={!view.editMode} />
        <CameraRig signal={`${kind}-${resetN}`} edit={view.editMode} />
        <GizmoHelper alignment="bottom-right" margin={[62, 62]}>
          <GizmoViewport axisColors={['#ff5a5a', '#53d86a', '#4f8bff']} labelColor="#0d0f12" />
        </GizmoHelper>
      </Canvas>
      <LabelLayer />

      {/* result title block */}
      <div className="pointer-events-none absolute left-3 top-3 max-w-[46%] rounded-md bg-ink-950/75 px-3 py-2 text-[13px] leading-5 backdrop-blur" data-testid="result-title">
        {field ? (
          <>
            <div className="font-semibold text-ink-100">{def.title}: {field.title}</div>
            <div className="text-ink-300">Type: {field.type}</div>
            <div className="text-ink-300">Unit: {field.unit === '-' ? 'mm/mm (dimensionless)' : field.unit}</div>
            <div className="text-ink-300">Deformation scale factor: <span className="num text-ink-100">{fmt(scale, 3)}</span>{view.scale === null ? ' (Auto)' : view.scale === 1 ? ' (True scale)' : ''}</div>
          </>
        ) : (
          <>
            <div className="font-semibold text-ink-100">{def.title}: model {view.editMode ? '(edit mode)' : '(live preview)'}</div>
            <div className="text-ink-300">{scene.nodes.length} nodes · {parts.length} elements · units {m.model.units.length}, {m.model.units.force}</div>
            {m.stale && m.result && <div className="text-amber-300/90">Inputs changed: press Solve to update the results</div>}
          </>
        )}
      </div>

      {field && (
        <div className="absolute left-3 top-1/2 -translate-y-1/2" style={{ marginTop: 28 }}>
          <Legend min={field.min} max={field.max} unit={field.unit} bands={view.bands} />
        </div>
      )}

      {/* toolbar */}
      <div className="vp-toolbar absolute right-3 top-3 flex max-w-[60%] flex-wrap items-center justify-end gap-1.5">
        {field && (
          <>
            <select className="btn btn-sm" value={fieldKey} onChange={(e) => setView({ field: e.target.value })} aria-label="Result" data-testid="field-select">
              {opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
            <div className="flex overflow-hidden rounded-md border border-ink-600">
              {[['9 bands', true], ['Smooth', false]].map(([l, b]) => (
                <button key={String(l)} className="px-2 py-1 text-xs" style={view.bands === b ? { background: 'var(--color-accent)', color: '#fff' } : { background: 'var(--color-ink-800)' }}
                  onClick={() => setView({ bands: b as boolean })}>{l}</button>
              ))}
            </div>
            {toggle('showUndeformed', 'Undeformed')}
            <button className="btn btn-sm" onClick={() => setView({ playing: !view.playing })} aria-pressed={view.playing}>
              {view.playing ? '❚❚ Pause' : '▶ Play'}
            </button>
          </>
        )}
        {toggle('showNodes', 'Nodes')}
        {toggle('showElements', 'Elements')}
        {!field && toggle('showDims', 'Dims')}
        {toggle('showLoads', 'Loads')}
        {kind === 'truss' && (
          <button className="btn btn-sm" aria-pressed={view.editMode} data-testid="edit-mode"
            style={view.editMode ? { background: 'var(--color-accent)', color: '#fff' } : undefined}
            onClick={() => setView({ editMode: !view.editMode })}>✎ Edit</button>
        )}
        <button className="btn btn-sm" onClick={() => setResetN((n) => n + 1)}>⟲ View</button>
        {field && !running && <button className="btn btn-sm" onClick={tl.replay} data-testid="replay">↻ Replay</button>}
      </div>

      {/* deformation scale */}
      {field && (
        <div className="vp-scale absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-md bg-ink-950/75 px-3 py-2 text-xs backdrop-blur">
          <span className="text-ink-300">True scale</span>
          <input type="range" min={0} max={1000} value={sliderVal} className="w-48 accent-[#4f8cff]" aria-label="Deformation scale"
            onChange={(e) => setView({ scale: 10 ** ((Number(e.target.value) / 1000) * Math.log10(maxS)) })} />
          <span className="text-ink-300">Exaggerated</span>
          <span className="num w-20 text-ink-100">×{fmt(scale, 3)}</span>
          <button className="btn btn-sm" onClick={() => setView({ scale: null })}>Auto</button>
          <button className="btn btn-sm" onClick={() => setView({ scale: 1 })}>1:1</button>
        </div>
      )}

      {view.editMode && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-md border border-accent/40 bg-ink-950/85 px-3 py-2 text-xs">
          <span className="text-ink-200">Click empty space to add a node · drag from one node to another to add a member</span>
          <label className="flex items-center gap-1 text-ink-300">Snap
            <input className="cell-input w-16 border-ink-600" value={snap} onChange={(e) => setSnap(Math.max(0, Number(e.target.value) || 0))} />
            {m.model.units.length}
          </label>
        </div>
      )}

      {parts.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-ink-300">
          {kind === 'truss' ? 'Add nodes and members (or press ✎ Edit and click in the view)' : 'Enter element data to see the model'}
        </div>
      )}

      {m.status === 'solving' && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-ink-950/40">
          <div className="flex items-center gap-3 rounded-lg bg-ink-900 px-4 py-3 shadow-xl">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            Solving…
          </div>
        </div>
      )}

      {k && <KMatrixOverlay ref={overlayRef} k={k} />}

      {running && (
        <button className="btn absolute bottom-16 left-1/2 z-40 -translate-x-1/2" onClick={tl.skip} data-testid="skip">Skip animation ⏭</button>
      )}
    </div>
  );
}
