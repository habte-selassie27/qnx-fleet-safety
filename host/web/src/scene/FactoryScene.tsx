// The digital-twin viewport: lighting, cameras, controls and scene layers.
import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { Box, Camera, Eye, Film, Layers, Maximize, Navigation, RotateCcw, ScanLine } from 'lucide-react';
import { LAYERS, setCamera, useStore, type CameraMode, type Layer } from '../store.ts';
import { isFrame } from '../types.ts';
import { Factory } from './Factory.tsx';
import { Overlays } from './Overlays.tsx';
import { Fleet, Packages, robotPoses } from './Robot.tsx';

const PRESETS: Record<Exclude<CameraMode, 'follow'>, { yaw: number; tilt: number; fit: number }> = {
  perspective: { yaw: -0.38, tilt: 0.98, fit: 0.86 },
  cinematic: { yaw: -0.6, tilt: 0.72, fit: 0.78 },
  iso: { yaw: -Math.PI / 4, tilt: Math.asin(1 / Math.sqrt(3)), fit: 1.02 },
  top: { yaw: 0, tilt: Math.PI / 2 - 1e-3, fit: 1.04 },
};
// ?render=low drops shadows, multisampling and the reflection environment for weak GPUs; ?debug exposes renderer stats.
const QUERY = new URLSearchParams(location.search);
const LOW = QUERY.get('render') === 'low';
const DEBUG = QUERY.has('debug');
const ortho = (mode: CameraMode) => mode === 'iso' || mode === 'top';

/** Distance (perspective) or zoom (orthographic) that frames the robot cell at this angle. */
function frame(camera: THREE.Camera, size: { width: number; height: number }, bounds: number[], yaw: number, tilt: number, fit: number) {
  const [west, east, south, north] = bounds;
  const direction = new THREE.Vector3(Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt));
  const forward = direction.clone().negate();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward);
  let horizontal = 0, vertical = 0;
  for (const x of [west, east]) for (const y of [south, north]) for (const h of [0, 1.7]) {
    const corner = new THREE.Vector3(x, h, -y);
    horizontal = Math.max(horizontal, Math.abs(corner.dot(right)));
    vertical = Math.max(vertical, Math.abs(corner.dot(up)));
  }
  const aspect = size.width / Math.max(1, size.height);
  if (camera instanceof THREE.OrthographicCamera) {
    return { direction, zoom: fit * Math.min(size.width / (2 * horizontal), size.height / (2 * vertical)), distance: 40 };
  }
  const fov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov);
  const distance = Math.max(vertical / Math.tan(fov / 2), horizontal / (Math.tan(fov / 2) * aspect)) * fit + 2;
  return { direction, zoom: 1, distance };
}

function CameraRig({ controls }: { controls: React.RefObject<OrbitControlsImpl | null> }) {
  const camera = useThree(state => state.camera);
  const size = useThree(state => state.size);
  const mode = useStore(state => state.camera);
  const revision = useStore(state => state.cameraRevision);
  const layout = useStore(state => state.layout);
  const goal = useRef<{ position: THREE.Vector3; target: THREE.Vector3; zoom: number } | null>(null);
  const followed = useRef<{ x: number; z: number } | null>(null);

  useEffect(() => {
    if (!layout) return;
    const state = useStore.getState();
    const parcel = (isFrame(state.view) ? state.view.inventory : state.view?.packagesPreview)?.find(item => item.id === state.focusedPackage);
    const preset = PRESETS[mode === 'follow' ? 'perspective' : mode];
    const fitted = frame(camera, size, layout.bounds, preset.yaw, preset.tilt, preset.fit);
    let target = new THREE.Vector3(0, 0, 0.3);
    let distance = fitted.distance;
    let zoom = fitted.zoom;
    if (parcel) {
      const pose = parcel.state === 'Carrying' && parcel.robot != null ? robotPoses[parcel.robot] : null;
      target = pose ? new THREE.Vector3(pose.x, 0.2, pose.z) : new THREE.Vector3(parcel.position[0], 0.2, -parcel.position[1]);
      distance = 6;
      zoom *= 2.4;
    } else if (mode === 'follow') {
      const pose = robotPoses[state.selected];
      if (pose) target = new THREE.Vector3(pose.x, 0.2, pose.z);
      distance = 5.5;
      followed.current = pose ? { x: pose.x, z: pose.z } : null;
    }
    goal.current = { position: target.clone().addScaledVector(fitted.direction, distance), target, zoom };
    // Framing depends on viewport size; resizes refit only the unchanged default view.
  }, [mode, revision, layout, camera, size.width, size.height]);

  useEffect(() => {
    const control = controls.current;
    if (!control) return;
    const cancel = () => { goal.current = null; };
    control.addEventListener('start', cancel);
    return () => control.removeEventListener('start', cancel);
  }, [controls, camera]);

  useFrame((_, delta) => {
    const control = controls.current;
    if (!control) return;
    const state = useStore.getState();
    if (state.camera === 'follow') {
      // Translate camera and target with the selected robot; the user can still orbit around it.
      const pose = robotPoses[state.selected];
      if (pose) {
        const last = followed.current ?? { x: pose.x, z: pose.z };
        const shift = new THREE.Vector3(pose.x - last.x, 0, pose.z - last.z);
        camera.position.add(shift);
        control.target.add(shift);
        goal.current?.position.add(shift);
        goal.current?.target.add(shift);
        followed.current = { x: pose.x, z: pose.z };
      }
    }
    const current = goal.current;
    if (current) {
      const step = 1 - Math.exp(-delta / 0.25);
      camera.position.lerp(current.position, step);
      control.target.lerp(current.target, step);
      if (camera instanceof THREE.OrthographicCamera) {
        camera.zoom += (current.zoom - camera.zoom) * step;
        camera.updateProjectionMatrix();
      }
      if (camera.position.distanceTo(current.position) < 0.01 && control.target.distanceTo(current.target) < 0.01) goal.current = null;
    }
    control.update();
  });
  return null;
}

function FrameRate() {
  const samples = useRef({ frames: 0, time: 0 });
  useFrame(({ gl }, delta) => {
    if (DEBUG) Object.assign(window, { afiGl: gl, afiInfo: { calls: gl.info.render.calls, triangles: gl.info.render.triangles, geometries: gl.info.memory.geometries } });
    const sample = samples.current;
    sample.frames++;
    sample.time += delta;
    if (sample.time >= 1) {
      useStore.getState().set({ fps: Math.round(sample.frames / sample.time) });
      sample.frames = 0;
      sample.time = 0;
    }
  });
  return null;
}

function Scene() {
  const layout = useStore(state => state.layout);
  const mode = useStore(state => state.camera);
  const controls = useRef<OrbitControlsImpl>(null);
  const [west, east, south, north] = layout?.bounds ?? [-8, 8, -7, 7];
  return (
    <>
      <PerspectiveCamera makeDefault={!ortho(mode)} fov={36} near={0.1} far={120} position={[-6, 14, 16]} />
      <OrthographicCamera makeDefault={ortho(mode)} near={0.1} far={120} position={[0, 30, 0.01]} zoom={40} />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={1.45} minDistance={2}
                     maxDistance={45} minZoom={10} maxZoom={260} enableRotate={mode !== 'top'}
                     autoRotate={mode === 'cinematic'} autoRotateSpeed={0.45} screenSpacePanning />
      <CameraRig controls={controls} />
      <FrameRate />
      <color attach="background" args={['#11171c']} />
      <hemisphereLight args={['#dfe9f2', '#3a3a34', 0.55]} />
      <directionalLight position={[6, 14, 8]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004}
                        shadow-normalBias={0.02} shadow-camera-left={west - 3} shadow-camera-right={east + 3}
                        shadow-camera-top={north + 3} shadow-camera-bottom={south - 3} shadow-camera-far={40} />
      <directionalLight position={[-8, 9, -6]} intensity={0.35} />
      {/* Procedural light panels for reflections: no downloaded HDR environment. */}
      {!LOW && <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.4} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[14, 6, 1]} />
        <Lightformer form="rect" intensity={0.8} position={[-9, 3, 0]} rotation-y={Math.PI / 2} scale={[12, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} position={[9, 3, 0]} rotation-y={-Math.PI / 2} scale={[12, 2, 1]} />
      </Environment>}
      {layout && <Factory layout={layout} />}
      <Fleet />
      <Packages />
      <Overlays />
    </>
  );
}

const CAMERA_BUTTONS: [CameraMode, string, typeof Camera][] = [
  ['perspective', 'Perspective', Camera], ['iso', 'Isometric', Box], ['top', 'Overhead', ScanLine],
  ['follow', 'Follow robot', Navigation], ['cinematic', 'Cinematic', Film],
];

export function FactoryScene({ overlay }: { overlay?: React.ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const mode = useStore(state => state.camera);
  const status = useStore(state => (isFrame(state.view) ? state.view.status : null));
  const fps = useStore(state => state.fps);
  const layers = useStore(state => state.layers);
  const [layersOpen, setLayersOpen] = useState(false);
  const statusClass = status === 'ALL OK' ? 'ok' : status === 'COLLISION SLOW' || status === 'KEEP-OUT SPEED LIMIT' || status === 'COMMAND LEASE EXPIRED' ? 'slow' : status ? 'stop' : 'muted';
  return (
    <div ref={stage} className="relative h-full min-h-0 overflow-hidden rounded-lg bg-[#11171c]">
      <Canvas shadows={!LOW} dpr={[1, 2]} gl={{ antialias: !LOW, powerPreference: 'high-performance' }}
              onPointerMissed={() => undefined} aria-label="Interactive 3D factory digital twin">
        <Scene />
      </Canvas>
      <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex flex-wrap gap-1 rounded-md bg-[#0d1317]/90 p-1">
          {CAMERA_BUTTONS.map(([key, label, Icon]) => (
            <button key={key} type="button" className="tool" aria-pressed={mode === key} title={label} onClick={() => setCamera(key)}>
              <Icon size={15} /> <span className="hidden xl:inline">{label}</span>
            </button>
          ))}
          <button type="button" className="tool" title="Reset camera" onClick={() => setCamera(mode === 'follow' || mode === 'cinematic' ? 'perspective' : mode)}>
            <RotateCcw size={15} /> <span className="hidden xl:inline">Reset</span>
          </button>
          <button type="button" className="tool" title="Fullscreen" onClick={() => {
            if (document.fullscreenElement) document.exitFullscreen();
            else stage.current?.requestFullscreen();
          }}><Maximize size={15} /></button>
        </div>
        <div className="pointer-events-auto relative flex items-center gap-2">
          <span className={'pill ' + statusClass}>{status ?? 'Standby'}</span>
          <button type="button" className="tool" aria-expanded={layersOpen} onClick={() => setLayersOpen(open => !open)}>
            <Layers size={15} /> Layers
          </button>
          {layersOpen && (
            <div className="absolute right-0 top-9 z-10 w-64 rounded-md border border-line bg-[#0f161b]/95 p-2 text-xs shadow-xl">
              {(Object.keys(LAYERS) as Layer[]).map(layer => (
                <label key={layer} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-white/5">
                  <input type="checkbox" checked={layers[layer]}
                         onChange={event => useStore.getState().set({ layers: { ...layers, [layer]: event.target.checked } })} />
                  {LAYERS[layer]}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
      {overlay}
      <div className="pointer-events-none absolute bottom-2 left-3 right-3 z-30 flex justify-between text-[11px] text-muted">
        <span className="rounded bg-[#0d1317]/70 px-1.5 py-0.5"><Eye size={12} className="mr-1 inline" />Drag to orbit · Right-drag to pan · Scroll to zoom · Click a robot to inspect</span>
        <span className="rounded bg-[#0d1317]/70 px-1.5 py-0.5">{fps == null ? '' : fps + ' FPS (measured)'}</span>
      </div>
    </div>
  );
}
