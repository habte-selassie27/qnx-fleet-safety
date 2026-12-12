// Pure presentation logic over recorded telemetry. Nothing here invents measurements:
// every value is read or counted from simulator frames.
import type { Frame, Mission, ObstacleEvent, PackageRecord, Point, RobotStatus, SafetyEvent } from './types.ts';

export const tag = (index: number) => String(index + 1).padStart(2, '0');

export function formatTime(seconds: number) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + (seconds % 60).toFixed(1).padStart(4, '0');
}

export function velocityText(speed: number | undefined, angular?: number | null) {
  if (speed === undefined) return '—';
  if (angular) return 'Turn · ' + ((angular * 180) / Math.PI).toFixed(0) + '°/s';
  if (!speed) return 'Hold · 0.00 m/s';
  return 'Forward · ' + speed.toFixed(2) + ' m/s';
}

export const locationText = ([x, y]: Point) => x.toFixed(2) + ', ' + y.toFixed(2) + ' m';

export function headingText(angle: number | undefined) {
  if (angle === undefined) return '—';
  const quarter = Math.round(angle / (Math.PI / 2)) % 4;
  return ['East', 'North', 'West', 'South'][quarter] + ' · ' + (Math.round((angle * 180) / Math.PI) % 360) + '°';
}

export function percentile(values: number[], proportion: number) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.ceil(ordered.length * proportion) - 1];
}

export const SCENARIOS: [string, string][] = [
  ['full', 'Fulfillment and safety walkthrough'],
  ['normal', 'A · Normal factory fulfillment'],
  ['obstacle', 'B · Dynamic factory obstacle'],
  ['blocked', 'B2 · Blocked aisle, no detour'],
  ['keepout', 'F · QNX keep-out, planner fault'],
  ['congestion', 'C · Aisle congestion'],
  ['estop', 'D · Manual E-stop'],
  ['supervisor', 'D · Supervisor failure'],
  ['telemetry', 'E · Telemetry loss'],
  ['battery', 'Robot 10 battery fault'],
];
/** Short, recorded description of the obstacle response: a detour, a wait, or a clear and replan. */
export function obstacleSummary(obstacle: ObstacleEvent): string {
  const robot = 'R' + tag(obstacle.robot);
  if (!obstacle.blocked)
    return 'Replan ' + robot + ' at ' + formatTime(obstacle.at) + ' · +' +
      (routeLength(obstacle.start, obstacle.route) - routeLength(obstacle.start, obstacle.previous)).toFixed(2) + ' m detour';
  if (obstacle.cleared == null) return robot + ' blocked at ' + formatTime(obstacle.at) + ' · no route, waiting';
  return robot + ' waited ' + (obstacle.cleared - obstacle.at).toFixed(1) + ' s · cleared at ' + formatTime(obstacle.cleared);
}

export const scenarioTitle = (id: string | null) => SCENARIOS.find(([key]) => key === id)?.[1] ?? id ?? '—';

export type Severity = 'critical' | 'warning' | 'info';
export const severityOf: Record<string, Severity> = {
  'COLLISION SLOW': 'warning', 'COLLISION STOP': 'critical', 'LOW BATTERY STOP': 'critical',
  WATCHDOG: 'critical', 'MANUAL E-STOP': 'critical', 'COMMAND LEASE EXPIRED': 'warning',
  'Independent guard STOP': 'critical', 'ALL OK': 'info', 'KEEP-OUT SPEED LIMIT': 'info', 'KEEP-OUT STOP': 'critical',
};
export const descriptions: Record<string, string> = {
  'COLLISION SLOW': 'QNX reduced the speed of nearby robots.',
  'COLLISION STOP': 'QNX stopped the affected robots. Unaffected routes continue.',
  'LOW BATTERY STOP': 'QNX stopped Robot 10 after receiving its low-battery observation.',
  WATCHDOG: 'The supervisor reported stale state and stopped the fleet.',
  'MANUAL E-STOP': 'The QNX manual stop latch commanded the fleet to stop.',
  'COMMAND LEASE EXPIRED': 'The simulator stopped because it had no fresh command lease.',
  'Independent guard STOP': 'The guard sent its independent fallback STOP.',
  'ALL OK': 'The fleet received fresh OK commands.',
  'KEEP-OUT SPEED LIMIT': 'QNX limited a robot to half speed within 0.50 m of a fixed rack, machine or storage pallet. Normal docking at a storage pallet passes through this band; it is a speed limit, not a stop.',
  'KEEP-OUT STOP': 'QNX stopped a robot whose reported centre crossed the planner clearance of a fixed rack, machine or storage pallet.',
};
export const guidedTitles: Record<string, string> = {
  'COLLISION SLOW': 'Proximity warning', 'COLLISION STOP': 'Collision stop', WATCHDOG: 'Telemetry watchdog',
  'LOW BATTERY STOP': 'Robot battery fault', 'MANUAL E-STOP': 'Manual emergency stop',
  'Independent guard STOP': 'Independent guard takeover', 'COMMAND LEASE EXPIRED': 'Command lease expired',
  'ALL OK': 'Fleet cleared to move', 'KEEP-OUT SPEED LIMIT': 'Docking speed limit', 'KEEP-OUT STOP': 'Fixed-obstacle keep-out stop',
};

/** Host planning states: the host chose to wait. They are not QNX interventions. */
export const PLANNING_HOLDS = new Set(['Waiting for intersection', 'Waiting for storage', 'Route blocked',
  'Parked at intersection', 'Intersection wait timed out', 'Destination is unreachable', 'Storage full']);

export type Outcome = 'Loading final frames' | 'All orders stored' | 'Time limit reached';
export function runOutcome(frames: Frame[], frameCount: number): Outcome {
  if (frames.length < frameCount) return 'Loading final frames';
  const missions = frames.at(-1)?.missions ?? [];
  return missions.length && missions.every(({ state }) => state === 'Completed') ? 'All orders stored' : 'Time limit reached';
}

export const MISSION_STEPS = ['Pending', 'Assigned', 'To pickup', 'Picking up', 'Loaded', 'To delivery', 'Unloading', 'Completed'];
/** Lifecycle stage reached, as a step index, from the simulator's mission state; -1 for failed. */
export const missionStep = (state: string) => (state === 'Failed' ? -1 : MISSION_STEPS.indexOf(state));

export type MissionGroup = 'Pending' | 'Active' | 'Blocked' | 'Completed' | 'Failed';
export function missionGroup(mission: Mission): MissionGroup {
  if (mission.state === 'Pending') return 'Pending';
  if (mission.state === 'Completed') return 'Completed';
  if (mission.state === 'Failed') return 'Failed';
  return mission.reason ? 'Blocked' : 'Active';
}

export function missionCounts(missions: Mission[]) {
  const counts: Record<MissionGroup, number> = { Pending: 0, Active: 0, Blocked: 0, Completed: 0, Failed: 0 };
  for (const mission of missions) counts[missionGroup(mission)]++;
  return counts;
}

export function inventoryCounts(records: PackageRecord[]) {
  const counts: Record<string, number> = { Available: 0, Reserved: 0, Carrying: 0, Stored: 0, Dispatched: 0 };
  for (const record of records) counts[record.state] = (counts[record.state] ?? 0) + 1;
  return counts;
}

/**
 * Inventory conservation checks over one frame. Returns human-readable violations; an empty list
 * means every package is accounted for exactly once and agrees with robot cargo and delivery counts.
 */
export function inventoryViolations(records: PackageRecord[], robots?: RobotStatus[], trips?: number[],
                                    missions?: Mission[]) {
  const problems: string[] = [];
  const ids = new Set<string>();
  const slots = new Map<string, string>();
  for (const record of records) {
    if (ids.has(record.id)) problems.push('Duplicate package ' + record.id);
    ids.add(record.id);
    if (record.state === 'Stored') {
      if (!record.slot) problems.push(record.id + ' stored without a slot');
      else if (slots.has(record.slot)) problems.push('Slot ' + record.slot + ' holds ' + slots.get(record.slot) + ' and ' + record.id);
      else slots.set(record.slot, record.id);
    }
    if (record.state === 'Carrying') {
      if (record.robot == null || robots?.[record.robot]?.cargo !== record.id) {
        problems.push(record.id + ' carried by a robot without that cargo');
      }
    } else if (robots?.some(robot => robot.cargo === record.id)) {
      problems.push(record.id + ' is on a robot but recorded as ' + record.state);
    }
  }
  if (robots) {
    for (const robot of robots) if (robot.cargo && !ids.has(robot.cargo)) problems.push('Unknown cargo ' + robot.cargo);
  }
  if (trips) {
    const delivered = trips.reduce((sum, value) => sum + value, 0);
    if (delivered !== slots.size) problems.push(delivered + ' deliveries but ' + slots.size + ' stored packages');
  }
  if (missions) {
    for (const mission of missions) {
      const record = records.find(item => item.id === mission.id);
      if ((mission.state === 'Completed') !== (record?.state === 'Stored')) {
        problems.push(mission.id + ' mission ' + mission.state + ' but package ' + (record?.state ?? 'missing'));
      }
    }
  }
  return problems;
}

/** Floor packages share pickup points; give each a stack level so boxes never overlap. */
export function packagePlacements(records: PackageRecord[]) {
  const stacks = new Map<string, number>();
  const placements = new Map<string, { position: Point; level: number }>();
  for (const record of records) {
    if (record.state === 'Available' || record.state === 'Reserved') {
      const key = record.position.join(',');
      const level = stacks.get(key) ?? 0;
      stacks.set(key, level + 1);
      placements.set(record.id, { position: record.position, level });
    } else if (record.state === 'Stored') {
      placements.set(record.id, { position: record.position, level: 0 });
    }
  }
  return placements;
}

/** Time windows offered by the safety-event and chart filters; null keeps the whole run. */
export const TIME_WINDOWS: [string, number | null][] = [['Whole run', null], ['Last 10 s', 10], ['Last 5 s', 5]];
/** True when a recorded time falls within `seconds` of the current cursor time (inclusive). */
export const inWindow = (time: number, now: number, seconds: number | null) => seconds == null || time >= now - seconds - 1e-9;

export interface EventRow { name: string; affected: number[]; frame: Frame; frameIndex: number }
export function eventRows(frames: Frame[], cursor: number): EventRow[] {
  return frames.slice(0, cursor + 1).flatMap((frame, frameIndex) =>
    frame.events.map(([name, affected]: SafetyEvent) => ({ name, affected, frame, frameIndex })));
}

/** Executed path segments for each robot from the most recent recorded frames. */
export function trails(frames: Frame[], cursor: number, robotCount: number, span = 150) {
  const recent = frames.slice(Math.max(0, cursor - span), cursor + 1);
  return Array.from({ length: robotCount }, (_, index) => {
    const segments: Point[][] = [[]];
    let previous: Point | undefined;
    recent.forEach((sample, offset) => {
      const point = sample.positions[index];
      if (!point) return;
      if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 0.33) segments.push([]);
      if (offset % 3 === 0 || offset === recent.length - 1) segments.at(-1)!.push(point);
      previous = point;
    });
    return segments.filter(segment => segment.length > 1);
  });
}

export const routeLength = (start: Point, route: Point[]) =>
  [start, ...route].slice(1).reduce((sum, point, index) => {
    const from = index ? route[index - 1] : start;
    return sum + Math.hypot(point[0] - from[0], point[1] - from[1]);
  }, 0);

/** Per-robot activity counted from recorded frames. Held frames are excluded. */
export function robotActivity(frames: Frame[], robotCount: number) {
  const rows = Array.from({ length: robotCount }, () => ({ moving: 0, trafficWait: 0, safetyHold: 0, samples: 0 }));
  for (const frame of frames) {
    if (frame.held) continue;
    frame.robots.forEach((robot, index) => {
      const row = rows[index];
      if (!row) return;
      row.samples++;
      if (frame.velocities[index] || frame.appliedAngular[index]) row.moving++;
      if (robot.execution === 'Waiting for intersection') row.trafficWait++;
      if (frame.commands[index] !== 'OK') row.safetyHold++;
    });
  }
  return rows;
}

export function deliveryDurations(missions: Mission[]) {
  return missions.filter(mission => mission.completed != null).map(mission => ({
    id: mission.id,
    robot: mission.robot,
    total: mission.completed! - mission.created,
    carry: mission.picked_up == null ? null : mission.completed! - mission.picked_up,
  }));
}

export const sum = (values: number[] | undefined) => (values ?? []).reduce((total, value) => total + value, 0);
