// Toggleable navigation and safety layers. Every line here is drawn from recorded telemetry or the
// simulator layout: planned routes are the host planner's waypoints, trails are executed positions.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line2, LineGeometry, LineMaterial } from 'three-stdlib';
import * as THREE from 'three';
import { trails } from '../derive.ts';
import { useStore } from '../store.ts';
import { isFrame, type Point, type Rect } from '../types.ts';
import { robotPoses } from './Robot.tsx';

const lift = (points: Point[], height: number) => points.map(([x, y]) => [x, height, -y] as [number, number, number]);

/**
 * A wide line that keeps one geometry and material for its lifetime and updates positions in place.
 * drei's Line disposes its material whenever the points array changes, which forces three.js to
 * recompile the line shader on most telemetry updates.
 */
function Line({ points, color, lineWidth = 1, dashed = false, dashSize = 0.1, gapSize = 0.07, transparent = false, opacity = 1 }:
  { points: [number, number, number][]; color: string; lineWidth?: number; dashed?: boolean; dashSize?: number; gapSize?: number;
    transparent?: boolean; opacity?: number }) {
  const size = useThree(state => state.size);
  const [line] = useState(() => new Line2(new LineGeometry(), new LineMaterial()));
  const key = points.flat().map(value => value.toFixed(3)).join(',');
  useLayoutEffect(() => {
    line.geometry.setPositions(points.flat());
    line.computeLineDistances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, line]);
  useLayoutEffect(() => {
    Object.assign(line.material, { color: new THREE.Color(color), linewidth: lineWidth, dashed, dashSize, gapSize, transparent, opacity });
    line.material.resolution.set(size.width, size.height);
  }, [line, color, lineWidth, dashed, dashSize, gapSize, transparent, opacity, size.width, size.height]);
  useEffect(() => () => { line.geometry.dispose(); line.material.dispose(); }, [line]);
  return <primitive object={line} dispose={null} />;
}

/** Many polylines in one buffer and one draw call; rebuilt only when the points change. */
function Polylines({ lines, color, height, dashed = false, dash = 0.14, opacity = 0.9 }:
  { lines: Point[][]; color: string; height: number; dashed?: boolean; dash?: number; opacity?: number }) {
  const geometry = useMemo(() => {
    const positions: number[] = [];
    for (const line of lines) for (let index = 1; index < line.length; index++) {
      const [ax, ay] = line[index - 1], [bx, by] = line[index];
      positions.push(ax, height, -ay, bx, height, -by);
    }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  }, [lines, height]);
  const ref = useRef<THREE.LineSegments>(null);
  useEffect(() => {
    if (dashed) ref.current?.computeLineDistances();
    return () => geometry.dispose();
  }, [geometry, dashed]);
  return (
    <lineSegments ref={ref} geometry={geometry}>
      {dashed ? <lineDashedMaterial color={color} dashSize={dash} gapSize={dash * 0.7} transparent opacity={opacity} />
        : <lineBasicMaterial color={color} transparent opacity={opacity} />}
    </lineSegments>
  );
}

function Footprint({ rect: [x, y, w, d], inflate = 0, color, opacity = 0.25, height = 0.01 }:
  { rect: Rect; inflate?: number; color: string; opacity?: number; height?: number }) {
  return (
    <group position={[x + w / 2, height, -(y + d / 2)]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w + 2 * inflate, d + 2 * inflate]} />
        <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
      </mesh>
      <Line points={[[-w / 2 - inflate, 0.002, -d / 2 - inflate], [w / 2 + inflate, 0.002, -d / 2 - inflate],
        [w / 2 + inflate, 0.002, d / 2 + inflate], [-w / 2 - inflate, 0.002, d / 2 + inflate], [-w / 2 - inflate, 0.002, -d / 2 - inflate]]}
            color={color} lineWidth={1.5} />
    </group>
  );
}

function SafetyRing({ index, radius, color }: { index: number; radius: number; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const pose = robotPoses[index];
    if (pose && ref.current) ref.current.position.set(pose.x, 0.02, pose.z);
  });
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[radius - 0.025, radius, 64]} />
      <meshBasicMaterial color={color} transparent opacity={0.85} depthWrite={false} />
    </mesh>
  );
}

/** The physical pallet that blocks an aisle in the obstacle scenarios; it exists in simulator state until cleared. */
function DynamicPallet({ rect: [x, y, w, d] }: { rect: Rect }) {
  return (
    <group position={[x + w / 2, 0, -(y + d / 2)]}>
      <mesh position={[0, 0.05, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, 0.1, d]} />
        <meshStandardMaterial color="#a37b4f" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.25, 0]} castShadow>
        <boxGeometry args={[w * 0.92, 0.3, d * 0.92]} />
        <meshStandardMaterial color="#e3672f" roughness={0.6} />
      </mesh>
    </group>
  );
}

export function Overlays() {
  const view = useStore(state => state.view);
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const layers = useStore(state => state.layers);
  const selected = useStore(state => state.selected);
  const layout = useStore(state => state.layout);
  const safety = useStore(state => state.safety);
  const frame = isFrame(view) ? view : null;
  const robotCount = view?.positions.length ?? 0;
  // Trails are rebuilt every fourth frame; per-frame rebuilds of line geometry stall replay playback.
  const trailCursor = cursor - (cursor % 4);
  const history = useMemo(() => (layers.history ? trails(frames, trailCursor, robotCount) : []),
    [layers.history, frames, trailCursor, robotCount]);
  const obstacle = frame?.obstacle;
  const otherRoutes = useMemo(() => (frame ? frame.routes.map((route, index) =>
    (index === selected || !route.length ? [] : [frame.positions[index], ...route])).filter(line => line.length > 1) : []),
  [frame, selected]);
  // Fat dashed lines recompile their shader whenever React re-renders them, so this static one is memoised.
  const previousKey = obstacle ? JSON.stringify([obstacle.start, obstacle.previous]) : '';
  const previousRoute = useMemo(() => obstacle
    ? <Line points={lift([obstacle.start, ...obstacle.previous], 0.06)} color="#ff7a6b" lineWidth={2.5} dashed dashSize={0.12} gapSize={0.08} />
    : null, [previousKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!layout) return null;

  const nearest = frame?.observations?.length
    ? frame.observations.reduce((best, entry, index) => (entry[0] < frame.observations[best][0] ? index : best), 0)
    : -1;
  const corridor = layout.corridor;

  return (
    <group>
      {layers.graph && layout.aisles.map((route, index) => (
        <Line key={'graph' + index} points={lift(route, 0.012)} color="#8fb5c2" lineWidth={1} transparent opacity={0.7} />
      ))}
      {layers.obstacles && layout.obstacles.map((rect, index) => (
        <Footprint key={'obstacle' + index} rect={rect} inflate={layout.clearance} color="#ff7a59" opacity={0.12} />
      ))}
      {layers.reservation && frame && frame.intersection != null && (
        <group>
          <Footprint rect={corridor} color="#5ee6c8" opacity={0.18} height={0.012} />
        </group>
      )}
      {frame?.routes.map((route, index) => {
        if (!route.length) return null;
        const start = frame.positions[index];
        const mine = index === selected;
        return (
          <group key={'route' + index}>
            {layers.route && mine && (
              <Line points={lift([start, ...route], 0.03)} color="#e8f1ff" lineWidth={2.2} />
            )}
            {layers.waypoints && route.map(([x, y], point) => (
              <mesh key={point} position={[x, 0.03, -y]}>
                <sphereGeometry args={[mine ? 0.045 : 0.03, 10, 8]} />
                <meshBasicMaterial color={mine ? '#e8f1ff' : '#a9b6c9'} />
              </mesh>
            ))}
            {layers.destination && (
              <mesh position={[route.at(-1)![0], 0.02, -route.at(-1)![1]]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[mine ? 0.17 : 0.1, mine ? 0.21 : 0.13, 32]} />
                <meshBasicMaterial color="#9ff0e0" transparent opacity={0.9} depthWrite={false} />
              </mesh>
            )}
          </group>
        );
      })}
      {layers.route && frame && <Polylines lines={otherRoutes} color="#a9b6c9" height={0.03} dashed />}
      {layers.history && <Polylines lines={history.filter((_, index) => index !== selected).flat()} color="#3f9c88" height={0.02} />}
      {history[selected]?.map((segment, part) => (
        <Line key={'trail' + part} points={lift(segment, 0.021)} color="#7dffd0" lineWidth={2.4} transparent opacity={0.9} />
      ))}
      {layers.vector && frame && (
        <Polylines lines={frame.positions.flatMap(([x, y], index) => frame.requested[index] > 0 ? [[[x, y], [
          x + Math.cos(frame.headings[index]) * (0.3 + frame.requested[index] * 1.2),
          y + Math.sin(frame.headings[index]) * (0.3 + frame.requested[index] * 1.2)]] as Point[]] : [])}
                   color="#b0bccb" height={0.36} dashed dash={0.06} />
      )}
      {layers.vector && frame?.positions.map(([x, y], index) => {
        const heading = frame.headings[index];
        const tip = (length: number): [number, number, number] => [x + Math.cos(heading) * length, 0.34, -(y + Math.sin(heading) * length)];
        return (
          <group key={'vector' + index}>
            <Line points={[[x, 0.34, -y], tip(0.45)]} color="#dfe8ee" lineWidth={1} />
            {frame.velocities[index] > 0 && <Line points={[[x, 0.38, -y], tip(0.3 + frame.velocities[index] * 1.2)]} color="#3ddc97" lineWidth={3} />}
          </group>
        );
      })}
      {frame && safety.FLEET_SLOW_M && frame.commands.map((command, index) => {
        const active = index === selected || command !== 'OK';
        if (!active) return null;
        return (
          <group key={'safety' + index}>
            {layers.warning && <SafetyRing index={index} radius={safety.FLEET_SLOW_M} color="#ffb547" />}
            {layers.stop && <SafetyRing index={index} radius={safety.FLEET_STOP_M} color="#ff5a6e" />}
          </group>
        );
      })}
      {layers.nearest && frame && nearest >= 0 && (() => {
        const [distance, other] = frame.observations[nearest];
        const color = distance < safety.FLEET_STOP_M ? '#ff5a6e' : distance < safety.FLEET_SLOW_M ? '#ffb547' : '#9bb2c6';
        return <Polylines lines={[[frame.positions[nearest], frame.positions[other]]]} color={color} height={0.05} dashed dash={0.1} />;
      })()}
      {obstacle && obstacle.cleared == null && <DynamicPallet rect={obstacle.footprint} />}
      {obstacle && layers.dynamic && (
        <group>
          {obstacle.cleared == null &&
            <Footprint rect={obstacle.footprint} inflate={layout.clearance} color="#ff5a6e" opacity={0.22} height={0.014} />}
          {previousRoute}
          {obstacle.route.length > 0 &&
            <Line points={lift([obstacle.start, ...obstacle.route], 0.07)} color="#38e8c6" lineWidth={3} />}
        </group>
      )}
    </group>
  );
}
