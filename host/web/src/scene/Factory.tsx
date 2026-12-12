// The smart-factory environment. Physical geometry (racks, machines, storage plinths) is built
// only from the simulator's layout; scenery outside the fenced robot cell is decorative and lies
// beyond the planner's BOUNDS, which robots cannot leave.
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Layout, Point, Rect } from '../types.ts';

/** Simulator (x east, y north) to world (x right, y up, z south). Headings map to rotation.y. */
export const toWorld = ([x, y]: Point, height = 0) => new THREE.Vector3(x, height, -y);

const materials = {
  concrete: new THREE.MeshStandardMaterial({ color: '#8b9094', roughness: 0.92, metalness: 0 }),
  outerConcrete: new THREE.MeshStandardMaterial({ color: '#6d7276', roughness: 0.95 }),
  lane: new THREE.MeshStandardMaterial({ color: '#5f6e6c', roughness: 0.7, metalness: 0.05 }),
  paintYellow: new THREE.MeshStandardMaterial({ color: '#e0b43c', roughness: 0.6 }),
  paintWhite: new THREE.MeshStandardMaterial({ color: '#d8dcdc', roughness: 0.6 }),
  paintTeal: new THREE.MeshStandardMaterial({ color: '#2f8f86', roughness: 0.6 }),
  steelBlue: new THREE.MeshStandardMaterial({ color: '#2f5f8a', roughness: 0.45, metalness: 0.6 }),
  steelOrange: new THREE.MeshStandardMaterial({ color: '#d9822b', roughness: 0.45, metalness: 0.55 }),
  steelGray: new THREE.MeshStandardMaterial({ color: '#8f989e', roughness: 0.4, metalness: 0.75 }),
  graphite: new THREE.MeshStandardMaterial({ color: '#2c3238', roughness: 0.55, metalness: 0.4 }),
  machineWhite: new THREE.MeshStandardMaterial({ color: '#dfe3e4', roughness: 0.38, metalness: 0.15 }),
  wood: new THREE.MeshStandardMaterial({ color: '#a37b4f', roughness: 0.85 }),
  carton: new THREE.MeshStandardMaterial({ color: '#b48a5a', roughness: 0.9 }),
  wrap: new THREE.MeshStandardMaterial({ color: '#cfd7da', roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.85 }),
  glass: new THREE.MeshStandardMaterial({ color: '#9fc5d3', roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.28 }),
  fence: new THREE.MeshStandardMaterial({ color: '#3a4046', roughness: 0.5, metalness: 0.6, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
  rubber: new THREE.MeshStandardMaterial({ color: '#1d2125', roughness: 0.9 }),
  wall: new THREE.MeshStandardMaterial({ color: '#b8bec2', roughness: 0.85, side: THREE.FrontSide }),
  plinth: new THREE.MeshStandardMaterial({ color: '#3d4a52', roughness: 0.5, metalness: 0.5 }),
};
const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 20);
const plane = new THREE.PlaneGeometry(1, 1);

function concreteTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const paint = canvas.getContext('2d')!;
  paint.fillStyle = '#9a9a9a';
  paint.fillRect(0, 0, size, size);
  // Deterministic speckle so the floor reads as polished concrete without an image asset.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let index = 0; index < 5200; index++) {
    const tone = 125 + random() * 60;
    paint.fillStyle = `rgba(${tone},${tone},${tone},${0.18 + random() * 0.2})`;
    paint.fillRect(random() * size, random() * size, 1 + random() * 2.5, 1 + random() * 2.5);
  }
  paint.strokeStyle = 'rgba(60,60,60,0.5)';
  paint.lineWidth = 1.2;
  paint.strokeRect(0.5, 0.5, size - 1, size - 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function labelTexture(text: string, { background = '#1f2a30', color = '#f2f4f5', width = 512, height = 128, border = '' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext('2d')!;
  paint.fillStyle = background;
  paint.fillRect(0, 0, width, height);
  if (border) {
    paint.strokeStyle = border;
    paint.lineWidth = height * 0.08;
    paint.strokeRect(0, 0, width, height);
  }
  paint.fillStyle = color;
  paint.font = `700 ${Math.round(height * 0.46)}px system-ui, sans-serif`;
  paint.textAlign = 'center';
  paint.textBaseline = 'middle';
  paint.fillText(text, width / 2, height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function Sign({ text, position, rotation = 0, width = 1.4, background, color, floor = false }:
  { text: string; position: [number, number, number]; rotation?: number; width?: number; background?: string; color?: string; floor?: boolean }) {
  const texture = useMemo(() => labelTexture(text, { background, color }), [text, background, color]);
  return (
    <mesh position={position} rotation={floor ? [-Math.PI / 2, 0, rotation] : [0, rotation, 0]} geometry={plane}
          scale={[width, width / 4, 1]}>
      <meshStandardMaterial map={texture} roughness={0.6} transparent={floor} />
    </mesh>
  );
}

interface Part { position: [number, number, number]; scale: [number, number, number]; rotation?: number }

/** One draw call for many identical parts. */
function Instances({ parts, material, geometry = box, castShadow = true }:
  { parts: Part[]; material: THREE.Material; geometry?: THREE.BufferGeometry; castShadow?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    parts.forEach((part, index) => {
      rotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, part.rotation ?? 0);
      matrix.compose(new THREE.Vector3(...part.position), rotation, new THREE.Vector3(...part.scale));
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [parts]);
  return <instancedMesh ref={ref} args={[geometry, material, parts.length]} castShadow={castShadow} receiveShadow key={parts.length} />;
}

function segmentPart([ax, ay]: Point, [bx, by]: Point, width: number, height: number, lift: number): Part {
  const length = Math.hypot(bx - ax, by - ay);
  return {
    position: [(ax + bx) / 2, lift, -(ay + by) / 2],
    scale: [length + width, height, width],
    rotation: Math.atan2(by - ay, bx - ax),
  };
}

function useRackParts(layout: Layout) {
  return useMemo(() => {
    const uprights: Part[] = [], beams: Part[] = [], pallets: Part[] = [], cartons: Part[] = [], wrapped: Part[] = [];
    const [w, d] = layout.rackSize;
    layout.racks.forEach(([x, y], rack) => {
      for (const dx of [0.03, w - 0.03]) for (const dy of [0.03, d - 0.03]) {
        uprights.push({ position: [x + dx, 0.85, -(y + dy)], scale: [0.06, 1.7, 0.06] });
      }
      for (const level of [0.12, 0.66, 1.2]) {
        for (const dy of [0.04, d - 0.04]) beams.push({ position: [x + w / 2, level, -(y + dy)], scale: [w, 0.07, 0.05] });
        for (const slot of [0, 1]) {
          const cx = x + w * (slot ? 0.73 : 0.27);
          pallets.push({ position: [cx, level + 0.06, -(y + d / 2)], scale: [0.66, 0.06, d - 0.1] });
          const target = (rack + slot + Math.round(level * 10)) % 4 === 0 ? wrapped : cartons;
          const height = 0.2 + ((rack * 7 + slot * 3 + level * 10) % 3) * 0.06;
          target.push({ position: [cx, level + 0.09 + height / 2, -(y + d / 2)], scale: [0.58, height, d - 0.18] });
        }
      }
    });
    return { uprights, beams, pallets, cartons, wrapped };
  }, [layout]);
}

function Machine({ name, rect }: { name: string; rect: Rect }) {
  const [x, y, w, d] = rect;
  const center: [number, number, number] = [x + w / 2, 0, -(y + d / 2)];
  const sign = <Sign text={name.toUpperCase()} position={[0, 1.95, 0]} width={1.3} background="#1d2b33" color="#f2d27a" />;
  const plinth = <mesh geometry={box} material={materials.graphite} position={[0, 0.04, 0]} scale={[w, 0.08, d]} receiveShadow castShadow />;
  if (name === 'Production') {
    return (
      <group position={center}>
        {plinth}
        <mesh geometry={box} material={materials.machineWhite} position={[-0.12, 0.66, 0]} scale={[w - 0.42, 1.16, d - 0.2]} castShadow receiveShadow />
        <mesh geometry={box} material={materials.glass} position={[-0.12, 0.78, d / 2 - 0.09]} scale={[w - 0.7, 0.5, 0.02]} />
        <mesh geometry={box} material={materials.steelBlue} position={[-0.12, 1.27, 0]} scale={[w - 0.42, 0.06, d - 0.2]} castShadow />
        <mesh geometry={box} material={materials.graphite} position={[w / 2 - 0.16, 0.72, -0.2]} scale={[0.24, 1.28, 0.5]} castShadow />
        <mesh geometry={box} material={materials.paintTeal} position={[w / 2 - 0.03, 0.95, -0.2]} scale={[0.01, 0.3, 0.36]} />
        <mesh geometry={box} material={materials.steelGray} position={[w / 2 - 0.16, 0.34, 0.42]} scale={[0.26, 0.6, 0.4]} castShadow />
        {sign}
      </group>
    );
  }
  if (name === 'Assembly') {
    return (
      <group position={center}>
        {plinth}
        <mesh geometry={box} material={materials.steelGray} position={[0, 0.44, 0.2]} scale={[w - 0.25, 0.06, 0.62]} castShadow receiveShadow />
        {[-1, 1].map(side => [-1, 1].map(end => (
          <mesh key={side + ':' + end} geometry={box} material={materials.graphite}
                position={[side * (w / 2 - 0.18), 0.24, 0.2 + end * 0.26]} scale={[0.05, 0.4, 0.05]} castShadow />
        )))}
        <mesh geometry={cylinder} material={materials.steelOrange} position={[0, 0.18, -0.35]} scale={[0.17, 0.28, 0.17]} castShadow />
        <group position={[0, 0.32, -0.35]} rotation={[0, 0.7, 0]}>
          <mesh geometry={box} material={materials.steelOrange} position={[0, 0.34, 0]} rotation={[0, 0, 0.35]} scale={[0.12, 0.7, 0.12]} castShadow />
          <mesh geometry={box} material={materials.steelOrange} position={[0.26, 0.62, 0]} rotation={[0, 0, -1.1]} scale={[0.1, 0.55, 0.1]} castShadow />
          <mesh geometry={box} material={materials.graphite} position={[0.47, 0.5, 0]} scale={[0.08, 0.12, 0.08]} castShadow />
        </group>
        <mesh geometry={box} material={materials.carton} position={[-0.3, 0.55, 0.2]} scale={[0.22, 0.16, 0.2]} castShadow />
        {sign}
      </group>
    );
  }
  // Raw materials and finished goods: palletised stock inside the machine footprint.
  const finished = name === 'Finished goods';
  return (
    <group position={center}>
      {plinth}
      {[[-0.36, -0.33], [0.36, -0.33], [-0.36, 0.33], [0.36, 0.33]].map(([dx, dz], index) => (
        <group key={index} position={[dx, 0.08, dz]}>
          <mesh geometry={box} material={materials.wood} position={[0, 0.06, 0]} scale={[0.66, 0.12, 0.6]} castShadow receiveShadow />
          <mesh geometry={box} material={finished ? materials.wrap : materials.carton}
                position={[0, 0.12 + (0.32 + (index % 2) * 0.16) / 2, 0]} scale={[0.6, 0.32 + (index % 2) * 0.16, 0.54]} castShadow />
        </group>
      ))}
      {sign}
    </group>
  );
}

export function Factory({ layout }: { layout: Layout }) {
  const [west, east, south, north] = layout.bounds;
  const texture = useMemo(concreteTexture, []);
  const racks = useRackParts(layout);
  const outer = { west: west - 2.6, east: east + 2.6, south: south - 2.2, north: north + 2.2 };
  const lanes = useMemo(() => layout.aisles.flatMap(route =>
    route.slice(1).map((point, index) => segmentPart(route[index], point, 0.62, 0.004, 0.004))), [layout]);
  const fencePosts = useMemo(() => {
    const posts: Part[] = [];
    for (let x = west; x <= east + 1e-6; x += (east - west) / 12) {
      for (const y of [south, north]) posts.push({ position: [x, 0.45, -y], scale: [0.05, 0.9, 0.05] });
    }
    for (let y = south; y <= north + 1e-6; y += (north - south) / 10) {
      for (const x of [west, east]) posts.push({ position: [x, 0.45, -y], scale: [0.05, 0.9, 0.05] });
    }
    return posts;
  }, [west, east, south, north]);
  const columns = useMemo(() => {
    const side = (parts: Part[]) => parts;
    return {
      west: side([-6, -2, 2, 6].map(y => ({ position: [outer.west + 0.6, 1.8, -y], scale: [0.36, 3.6, 0.36] }) as Part)),
      east: side([-6, -2, 2, 6].map(y => ({ position: [outer.east - 0.6, 1.8, -y], scale: [0.36, 3.6, 0.36] }) as Part)),
      south: side([-5, 0, 5].map(x => ({ position: [x, 1.8, -(outer.south + 0.6)], scale: [0.36, 3.6, 0.36] }) as Part)),
      north: side([-5, 0, 5].map(x => ({ position: [x, 1.8, -(outer.north - 0.6)], scale: [0.36, 3.6, 0.36] }) as Part)),
    };
  }, [outer.west, outer.east, outer.south, outer.north]);
  const scenery = useMemo(() => {
    const pallets: Part[] = [], cartons: Part[] = [], tallUprights: Part[] = [], tallBeams: Part[] = [], belts: Part[] = [], rollers: Part[] = [];
    // Pallet-flow racking along the north wall, outside the robot cell.
    for (let x = -8; x <= 8; x += 2) {
      const y = north + 1.35;
      for (const dx of [-0.9, 0.9]) for (const dy of [-0.4, 0.4]) tallUprights.push({ position: [x + dx, 1.4, -(y + dy)], scale: [0.07, 2.8, 0.07] });
      for (const level of [0.15, 1.05, 1.95]) {
        tallBeams.push({ position: [x, level, -(y - 0.4)], scale: [1.86, 0.08, 0.06] });
        tallBeams.push({ position: [x, level, -(y + 0.4)], scale: [1.86, 0.08, 0.06] });
        for (const dx of [-0.45, 0.45]) {
          pallets.push({ position: [x + dx, level + 0.1, -y], scale: [0.8, 0.1, 0.75] });
          cartons.push({ position: [x + dx, level + 0.38, -y], scale: [0.72, 0.45, 0.66] });
        }
      }
    }
    // Inbound conveyor along the south wall.
    const y = south - 1.3;
    belts.push({ position: [0, 0.72, -y], scale: [14, 0.06, 0.62] });
    for (let x = -7; x <= 7.01; x += 1.4) belts.push({ position: [x, 0.36, -y], scale: [0.06, 0.72, 0.5] });
    for (let x = -6.9; x <= 6.9; x += 0.3) rollers.push({ position: [x, 0.75, -y], scale: [0.04, 0.6, 0.04], rotation: 0 });
    for (let x = -6; x <= 6; x += 2.3) cartons.push({ position: [x, 0.9, -y], scale: [0.42, 0.3, 0.38] });
    // Staged pallets in the outer service aisles beside the docks.
    for (const side of [-1, 1]) for (const dy of [-3.2, -2.3, 2.3, 3.2]) {
      const x = side * (east + 1.3);
      pallets.push({ position: [x, 0.06, -dy], scale: [0.9, 0.12, 0.8] });
      cartons.push({ position: [x, 0.36, -dy], scale: [0.8, 0.48, 0.7] });
    }
    return { pallets, cartons, tallUprights, tallBeams, belts, rollers };
  }, [north, south, east]);
  texture.repeat.set((outer.east - outer.west) / 1.6, (outer.north - outer.south) / 1.6);

  return (
    <group>
      {/* Floors */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
        <planeGeometry args={[outer.east - outer.west, outer.north - outer.south]} />
        <meshStandardMaterial map={texture} color="#9aa0a4" roughness={0.88} metalness={0.02} />
      </mesh>
      <Instances parts={lanes} material={materials.lane} castShadow={false} />
      {/* Cross-aisle walkway lines and dock crossings */}
      {[-0.78, 0.78].map(y => <mesh key={y} geometry={box} material={materials.paintYellow} position={[0, 0.006, -y]} scale={[13.2, 0.004, 0.05]} />)}
      {[west + 1.58, east - 1.58].map(x => Array.from({ length: 10 }, (_, index) => (
        <mesh key={x + ':' + index} geometry={box} material={materials.paintWhite} position={[x, 0.006, -(-1.1 + index * 0.24)]} scale={[0.8, 0.004, 0.1]} />
      )))}
      <Sign text="WEST DOCK" position={[west + 1.58, 0.009, 1.35]} floor width={1.3} background="#00000000" color="#e9c46a" />
      <Sign text="EAST DOCK" position={[east - 1.58, 0.009, 1.35]} floor width={1.3} background="#00000000" color="#e9c46a" />
      {/* Shared corridor: painted keep-clear box, independent of who holds the reservation */}
      <CorridorPaint rect={layout.corridor} />
      {/* Robot staging pads */}
      {layout.staging.map((point, index) => (
        <group key={index} position={toWorld(point, 0.005)}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.36, 0.4, 4, 1, Math.PI / 4]} /><meshStandardMaterial color="#5fb7c9" /></mesh>
          <Sign text={'P' + String(index + 1).padStart(2, '0')} position={[0, 0.002, 0.52]} floor width={0.5} background="#00000000" color="#8fd3df" />
        </group>
      ))}
      {/* Physical racks (simulator obstacles) */}
      <Instances parts={racks.uprights} material={materials.steelBlue} />
      <Instances parts={racks.beams} material={materials.steelOrange} />
      <Instances parts={racks.pallets} material={materials.wood} />
      <Instances parts={racks.cartons} material={materials.carton} />
      <Instances parts={racks.wrapped} material={materials.wrap} />
      {layout.racks.map(([x, y], index) => (
        <mesh key={index} geometry={box} material={materials.paintYellow} position={[x + layout.rackSize[0] / 2, 0.003, -(y + layout.rackSize[1] / 2)]}
              scale={[layout.rackSize[0] + 0.12, 0.004, layout.rackSize[1] + 0.12]} />
      ))}
      {/* Physical machines and stock cells (simulator obstacles) */}
      {layout.machines.map(([name, ...rect]) => <Machine key={name} name={name} rect={rect as Rect} />)}
      {/* Physical storage plinths at each bay (simulator obstacles); delivered packages rest on top */}
      {layout.storage.map(([dispatch, [x, y]], index) => (
        <group key={index}>
          <mesh geometry={box} material={materials.plinth} position={[x, 0.05, -y]} scale={[0.52, 0.1, 0.47]} castShadow receiveShadow />
          <mesh geometry={box} material={materials.paintTeal} position={[dispatch[0], 0.005, -dispatch[1]]} scale={[0.5, 0.004, 0.5]} />
          <Sign text={'S' + String(index + 1).padStart(2, '0')} position={[x, 0.101, -y + 0.16]} floor width={0.36} background="#00000000" color="#cfe" />
        </group>
      ))}
      {/* Navigation boundary: safety fence on the planner's BOUNDS */}
      <Instances parts={fencePosts} material={materials.paintYellow} />
      {([[0, south, east - west, 0], [0, north, east - west, 0], [west, 0, 0, north - south], [east, 0, 0, north - south]] as const).map(([x, y, w, d], index) => (
        <mesh key={index} geometry={box} material={materials.fence} position={[x, 0.5, -y]} scale={[w || 0.02, 0.8, d || 0.02]} />
      ))}
      <Sign text="AMR CELL · AUTHORISED ROBOTS ONLY" position={[0, 1.05, -north + 0.02]} width={2.6} background="#e0b43c" color="#1b1f22" />
      {/* Decorative building outside the robot cell */}
      {(['west', 'east', 'south', 'north'] as const).map(side => (
        <FarSide key={side} side={side} plane={{ west: outer.west + 0.8, east: outer.east - 0.8, south: outer.south + 0.8, north: outer.north - 0.8 }[side]}>
          <Instances parts={columns[side]} material={materials.machineWhite} />
        </FarSide>
      ))}
      <Instances parts={scenery.tallUprights} material={materials.steelBlue} />
      <Instances parts={scenery.tallBeams} material={materials.steelOrange} />
      <Instances parts={scenery.pallets} material={materials.wood} />
      <Instances parts={scenery.cartons} material={materials.carton} />
      <Instances parts={scenery.belts} material={materials.graphite} />
      <Instances parts={scenery.rollers} material={materials.steelGray} geometry={cylinder} castShadow={false} />
      <Walls outer={outer} />
    </group>
  );
}

/** Hides tall scenery on a building side while the camera is beyond it, so it never blocks the robot cell. */
function FarSide({ side, plane, children }: { side: 'west' | 'east' | 'south' | 'north'; plane: number; children: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    const { x, z } = camera.position;
    const beyond = side === 'west' ? x < plane : side === 'east' ? x > plane : side === 'south' ? -z < plane : -z > plane;
    if (group.current) group.current.visible = !beyond || camera.position.y > 25;
  });
  return <group ref={group}>{children}</group>;
}

function CorridorPaint({ rect: [x, y, w, d] }: { rect: Rect }) {
  return (
    <group position={[x + w / 2, 0.005, -(y + d / 2)]}>
      {[[0, d / 2, w, 0.04], [0, -d / 2, w, 0.04], [w / 2, 0, 0.04, d], [-w / 2, 0, 0.04, d]].map(([dx, dy, sx, sz], index) => (
        <mesh key={index} geometry={box} material={materials.paintYellow} position={[dx, 0, -dy]} scale={[sx, 0.004, sz]} />
      ))}
    </group>
  );
}

function Walls({ outer }: { outer: { west: number; east: number; south: number; north: number } }) {
  const height = 4.8;
  const width = outer.east - outer.west, depth = outer.north - outer.south;
  // Planes face inward, so a camera outside the building sees through the near wall.
  const walls: [number, number, number, number, string][] = [
    [0, -outer.north, 0, width, 'north'], [0, -outer.south, Math.PI, width, 'south'],
    [outer.west, 0, Math.PI / 2, depth, 'west'], [outer.east, 0, -Math.PI / 2, depth, 'east'],
  ];
  return (
    <group>
      {walls.map(([x, z, rotation, length, side]) => (
        <group key={side} position={[x, height / 2, z]} rotation={[0, rotation, 0]}>
          <mesh geometry={plane} material={materials.wall} scale={[length, height, 1]} receiveShadow />
          <mesh geometry={plane} material={materials.paintYellow} position={[0, -height / 2 + 0.15, 0.01]} scale={[length, 0.3, 1]} />
          {(side === 'west' || side === 'east') && [-2.6, 2.6].map(offset => (
            <group key={offset} position={[offset, -height / 2 + 1.45, 0.02]}>
              <mesh geometry={plane} scale={[2.2, 2.9, 1]}><meshStandardMaterial color="#5d666d" roughness={0.55} metalness={0.5} /></mesh>
              {Array.from({ length: 9 }, (_, index) => (
                <mesh key={index} geometry={plane} material={materials.graphite} position={[0, -1.3 + index * 0.32, 0.005]} scale={[2.2, 0.03, 1]} />
              ))}
              <mesh geometry={box} material={materials.rubber} position={[-0.9, -1.2, 0.08]} scale={[0.14, 0.3, 0.14]} />
              <mesh geometry={box} material={materials.rubber} position={[0.9, -1.2, 0.08]} scale={[0.14, 0.3, 0.14]} />
            </group>
          ))}
          {side === 'west' && <Sign text="DISPATCH DOCK A" position={[0, 0.9, 0.03]} width={2} background="#1d2b33" color="#f2d27a" />}
          {side === 'east' && <Sign text="DISPATCH DOCK B" position={[0, 0.9, 0.03]} width={2} background="#1d2b33" color="#f2d27a" />}
          {side === 'north' && <Sign text="FINISHED-GOODS RACKING" position={[0, 1.2, 0.03]} width={2.8} background="#1d2b33" color="#f2d27a" />}
          {side === 'south' && <Sign text="INBOUND CONVEYOR" position={[0, 0.6, 0.03]} width={2.4} background="#1d2b33" color="#f2d27a" />}
        </group>
      ))}
    </group>
  );
}
