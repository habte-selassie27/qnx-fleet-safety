// Autonomous mobile robots and the packages they handle. Poses interpolate toward the latest
// telemetry frame in the render loop (no React re-render per animation frame) and never extrapolate.
import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { packagePlacements, tag } from '../derive.ts';
import { selectRobot, useStore } from '../store.ts';
import { isFrame, type Command, type PackageRecord } from '../types.ts';

export const COMMAND_COLORS: Record<Command | 'READY', string> = { OK: '#3ddc97', SLOW: '#ffb547', STOP: '#ff5a6e', READY: '#7d9cff' };
const PLATFORM_HEIGHT = 0.285;
const WHEEL_RADIUS = 0.06;

/** Latest rendered pose per robot, shared with carried cargo and the follow camera. */
export const robotPoses: { x: number; z: number; heading: number }[] = [];

const shared = {
  graphite: new THREE.MeshStandardMaterial({ color: '#2b3137', roughness: 0.5, metalness: 0.45 }),
  shell: new THREE.MeshStandardMaterial({ color: '#e9ecee', roughness: 0.32, metalness: 0.1 }),
  deck: new THREE.MeshStandardMaterial({ color: '#3b4248', roughness: 0.7, metalness: 0.3 }),
  tyre: new THREE.MeshStandardMaterial({ color: '#16191c', roughness: 0.85 }),
  hub: new THREE.MeshStandardMaterial({ color: '#9aa3a8', roughness: 0.3, metalness: 0.8 }),
  lidar: new THREE.MeshStandardMaterial({ color: '#111518', roughness: 0.25, metalness: 0.6 }),
  headlight: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff4d6', emissiveIntensity: 2.5 }),
  taillight: new THREE.MeshStandardMaterial({ color: '#5a0d14', emissive: '#ff2b3d', emissiveIntensity: 1.6 }),
  cardboard: new THREE.MeshStandardMaterial({ color: '#c09464', roughness: 0.88 }),
  tapeFloor: new THREE.MeshStandardMaterial({ color: '#f0b429', roughness: 0.5 }),
  tapeStored: new THREE.MeshStandardMaterial({ color: '#2fc7b0', roughness: 0.5 }),
  tapeCarry: new THREE.MeshStandardMaterial({ color: '#f6f1e5', roughness: 0.5 }),
};
const wheelGeometry = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.04, 24).rotateX(Math.PI / 2);
const casterGeometry = new THREE.SphereGeometry(0.025, 12, 8);
const box = new THREE.BoxGeometry(1, 1, 1);

const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function Robot({ index }: { index: number }) {
  const group = useRef<THREE.Group>(null);
  const wheels = useRef<THREE.Group>(null);
  const status = useRef<THREE.MeshStandardMaterial>(null);
  const halo = useRef<THREE.Mesh>(null);
  const command = useStore(state => (isFrame(state.view) ? state.view.commands[index] : 'READY') ?? 'READY');
  const selected = useStore(state => state.selected === index);
  const mission = useStore(state => (isFrame(state.view) ? state.view.robots[index]?.mission : null));
  const showMission = useStore(state => state.layers.missionIds);
  const color = COMMAND_COLORS[command];
  const statusMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.4 }), []);
  const statusColor = useMemo(() => new THREE.Color(color), [color]);

  useFrame((_, delta) => {
    const view = useStore.getState().view;
    const target = view?.positions[index];
    const node = group.current;
    if (!target || !node) return;
    const goalHeading = isFrame(view) ? view.headings[index] : index % 2 ? Math.PI : 0;
    const pose = robotPoses[index] ?? (robotPoses[index] = { x: target[0], z: -target[1], heading: goalHeading });
    const dx = target[0] - pose.x, dz = -target[1] - pose.z;
    const jump = Math.hypot(dx, dz) > 0.5;  // Operator reset or replay seek: snap instead of sliding.
    const step = jump ? 1 : 1 - Math.exp(-delta / 0.11);
    const before = { x: pose.x, z: pose.z };
    pose.x += dx * step;
    pose.z += dz * step;
    pose.heading += angleDelta(pose.heading, goalHeading) * step;
    node.position.set(pose.x, 0, pose.z);
    node.rotation.y = pose.heading;
    if (!jump && wheels.current) {
      // Roll the wheels by the signed distance actually displayed along the heading.
      const travelled = (pose.x - before.x) * Math.cos(pose.heading) - (pose.z - before.z) * Math.sin(pose.heading);
      for (const wheel of wheels.current.children) wheel.rotation.z -= travelled / WHEEL_RADIUS;
    }
    status.current?.color.lerp(statusColor, 1 - Math.exp(-delta / 0.15));
    status.current?.emissive.lerp(statusColor, 1 - Math.exp(-delta / 0.15));
    if (halo.current) halo.current.rotation.z += delta * 0.8;
  });

  return (
    <group ref={group} onClick={event => { event.stopPropagation(); selectRobot(index); }}
           onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
           onPointerOut={() => { document.body.style.cursor = ''; }}>
      {/* Chassis: graphite skirt, white shell, cargo deck. Footprint 0.62 m x 0.42 m. */}
      <RoundedBox args={[0.62, 0.11, 0.42]} radius={0.03} position={[0, 0.095, 0]} material={shared.graphite} castShadow />
      <RoundedBox args={[0.58, 0.1, 0.38]} radius={0.035} position={[0, 0.195, 0]} material={shared.shell} castShadow receiveShadow />
      <mesh geometry={box} material={shared.deck} position={[-0.03, 0.255, 0]} scale={[0.42, 0.02, 0.32]} receiveShadow />
      {/* Status light strip around the shell */}
      <mesh geometry={box} position={[0, 0.15, 0]} scale={[0.6, 0.014, 0.4]}>
        <primitive object={statusMaterial} ref={status} attach="material" />
      </mesh>
      {/* Drive wheels and casters */}
      <group ref={wheels}>
        {[-1, 1].map(side => (
          <group key={side} position={[0, WHEEL_RADIUS, side * 0.2]}>
            <mesh geometry={wheelGeometry} material={shared.tyre} castShadow />
            <mesh geometry={box} material={shared.hub} scale={[0.07, 0.012, 0.045]} />
          </group>
        ))}
      </group>
      {[[0.24, 0.15], [0.24, -0.15], [-0.24, 0.15], [-0.24, -0.15]].map(([x, z]) => (
        <mesh key={x + ':' + z} geometry={casterGeometry} material={shared.hub} position={[x, 0.025, z]} />
      ))}
      {/* Sensor housing (front), head and tail lights, direction chevron */}
      <mesh position={[0.22, 0.27, 0]} material={shared.lidar} castShadow>
        <cylinderGeometry args={[0.045, 0.05, 0.05, 20]} />
      </mesh>
      <mesh geometry={box} material={shared.headlight} position={[0.311, 0.12, 0.13]} scale={[0.004, 0.025, 0.05]} />
      <mesh geometry={box} material={shared.headlight} position={[0.311, 0.12, -0.13]} scale={[0.004, 0.025, 0.05]} />
      <mesh geometry={box} material={shared.taillight} position={[-0.311, 0.12, 0.13]} scale={[0.004, 0.025, 0.05]} />
      <mesh geometry={box} material={shared.taillight} position={[-0.311, 0.12, -0.13]} scale={[0.004, 0.025, 0.05]} />
      <mesh position={[0.2, 0.247, 0]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
        <circleGeometry args={[0.05, 3]} />
        <primitive object={statusMaterial} attach="material" />
      </mesh>
      {selected && (
        <mesh ref={halo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
          <ringGeometry args={[0.44, 0.48, 48, 1, 0, Math.PI * 1.7]} />
          <meshBasicMaterial color="#7ff5d9" transparent opacity={0.9} />
        </mesh>
      )}
      <Html position={[0, 0.62, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className={'robot-tag' + (selected ? ' selected' : '')} style={{ borderColor: color, color }}>
          R{tag(index)}{showMission && mission ? <span> · {mission}</span> : null}
        </div>
      </Html>
    </group>
  );
}

export function Fleet() {
  const count = useStore(state => state.view?.positions.length ?? 0);
  return <>{Array.from({ length: count }, (_, index) => <Robot key={index} index={index} />)}</>;
}

/** Every package keeps one mesh for its whole life: floor, cargo deck, then its storage slot. */
const NO_PACKAGES: PackageRecord[] = [];

export function Packages() {
  const records = useStore(state => {
    const view = state.view;
    return (isFrame(view) ? view.inventory : view?.packagesPreview) ?? NO_PACKAGES;
  });
  const placements = useMemo(() => packagePlacements(records), [records]);
  return (
    <>
      {records.filter(record => record.state !== 'Dispatched').map(record => (
        <Parcel key={record.id} id={record.id} state={record.state} robot={record.robot}
                px={placements.get(record.id)?.position[0]} py={placements.get(record.id)?.position[1]}
                level={placements.get(record.id)?.level ?? 0} />
      ))}
    </>
  );
}

const SIZE = { floor: 0.24, stored: 0.21 };

interface ParcelProps { id: string; state: string; robot: number | null; px?: number; py?: number; level: number }

// Memoised on primitive props: a telemetry frame re-renders only packages whose state or placement changed.
const Parcel = memo(function Parcel({ id, state, robot, px, py, level }: ParcelProps) {
  const group = useRef<THREE.Group>(null);
  const focused = useStore(s => s.focusedPackage === id);
  const showLabel = useStore(s => s.layers.packages);
  const tape = state === 'Stored' ? shared.tapeStored : state === 'Carrying' ? shared.tapeCarry : shared.tapeFloor;
  const size = state === 'Stored' ? SIZE.stored : SIZE.floor;

  useFrame((_, delta) => {
    const node = group.current;
    if (!node) return;
    let x: number, y: number, z: number, heading = 0;
    if (state === 'Carrying' && robot != null && robotPoses[robot]) {
      const pose = robotPoses[robot];
      x = pose.x - 0.03 * Math.cos(pose.heading);
      z = pose.z + 0.03 * Math.sin(pose.heading);
      y = PLATFORM_HEIGHT;
      heading = pose.heading;
    } else if (px !== undefined && py !== undefined) {
      [x, z] = [px, -py];
      y = state === 'Stored' ? 0.1 : level * SIZE.floor;
    } else return;
    const far = node.position.distanceTo(new THREE.Vector3(x, y, z)) > 3 || !node.userData.placed;
    const step = far ? 1 : state === 'Carrying' ? 1 - Math.exp(-delta / 0.03) : 1 - Math.exp(-delta / 0.12);
    node.position.lerp(new THREE.Vector3(x, y, z), step);
    node.rotation.y += angleDelta(node.rotation.y, heading) * step;
    node.userData.placed = true;
  });

  return (
    <group ref={group}>
      <mesh geometry={box} material={shared.cardboard} position={[0, size / 2, 0]} scale={[size, size * 0.92, size]} castShadow receiveShadow />
      <mesh geometry={box} material={tape} position={[0, size * 0.93, 0]} scale={[size + 0.004, 0.012, 0.05]} />
      {state === 'Reserved' && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
          <ringGeometry args={[0.2, 0.23, 32]} />
          <meshBasicMaterial color="#ffd166" />
        </mesh>
      )}
      {focused && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
          <ringGeometry args={[0.26, 0.31, 40]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      )}
      {(showLabel || focused) && (
        <Html position={[0, size + 0.12, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <div className={'package-tag ' + state.toLowerCase() + (focused ? ' focused' : '')}>{id}</div>
        </Html>
      )}
    </group>
  );
});
