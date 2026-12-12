// Shapes of the Python dashboard's /state payload and the simulator's telemetry frames.
export type Point = [number, number];
export type Rect = [number, number, number, number];
export type Command = 'OK' | 'SLOW' | 'STOP';

export interface Mission {
  id: string;
  pickup: Point;
  delivery: Point;
  storage_bay: string;
  created: number;
  robot: number | null;
  state: string;
  picked_up: number | null;
  completed: number | null;
  reason: string | null;
  storage_slot: string | null;
}

export type PackageState = 'Available' | 'Reserved' | 'Carrying' | 'Stored' | 'Dispatched';

export interface PackageRecord {
  id: string;
  state: PackageState;
  position: Point;
  robot: number | null;
  slot: string | null;
  bay: string;
  pickedUp: number | null;
  storedAt: number | null;
}

export interface ObstacleEvent {
  robot: number;
  package: string;
  at: number;
  footprint: Rect;
  start: Point;
  previous: Point[];
  route: Point[];
  /** No alternative route existed; the robot waited with its cargo. Absent in older captures. */
  blocked?: boolean;
  /** Simulated operator clear time (blocked scenario only). */
  cleared?: number | null;
  /** First successful route after the obstacle appeared. */
  replanned?: number | null;
}

export interface WalkthroughState {
  stage: number;
  watchdog_ms: number | null;
  stop_separation: number | null;
  delivered_at_recovery: number;
}

export interface RobotStatus {
  execution: string;
  mission: string | null;
  cargo: string | null;
}

export type SafetyEvent = [string, number[]];

export interface Frame {
  index: number;
  time: number;
  elapsed: number;
  positions: Point[];
  headings: number[];
  commands: Command[];
  requested: number[];
  velocities: number[];
  requestedAngular: number[];
  appliedAngular: number[];
  routes: Point[][];
  robots: RobotStatus[];
  missions: Mission[];
  inventory: PackageRecord[] | null;
  obstacle: ObstacleEvent | null;
  seed: number;
  directions: string[];
  movingSeconds: number;
  congestionSeconds: number;
  intersection: number | null;
  batteries: number[];
  observations: [number, number][];
  trips: number[];
  contacts: number;
  nearest: number;
  status: string;
  telemetryPaused: boolean;
  held: boolean;
  events: SafetyEvent[];
  policyUs: number;
  rttMs: number | null;
  duration: number;
  replyAgeMs: number | null;
  leaseRemainingMs: number | null;
  guardSeen: boolean;
  walkthrough: WalkthroughState | null;
}

/** Before a run starts the dashboard shows the seeded layout without any robot telemetry. */
export interface Preview {
  positions: Point[];
  inventoryPreview: Mission[];
  packagesPreview: PackageRecord[];
}

export type View = Frame | Preview;

export interface Layout {
  machines: [string, number, number, number, number][];
  slots: Record<string, [string, Point]>;
  aisles: Point[][];
  racks: Point[];
  rackSize: [number, number];
  storage: [Point, Point][];
  bounds: Rect;
  obstacles: Rect[];
  clearance: number;
  corridor: Rect;
  staging: Point[];
}

export interface Timing {
  run: string;
  periodNs: number;
  samples: number;
  misses: number;
  decisionP99Ns: number;
  jitterP99Ns: number;
  workers: number;
}

export type Phase = 'ready' | 'starting' | 'live' | 'complete' | 'failed' | 'resetting';

export interface RunState {
  phase: Phase;
  scenario: string | null;
  generation: number;
  lastOutcome: string | null;
  repeat: boolean;
  nextRunSeconds: number | null;
  message: string;
  paused: boolean;
  frames: Frame[];
  frameCount: number;
  positions: Point[];
  safety: Record<string, number>;
  seed: number;
  inventoryPreview: Mission[];
  packagesPreview: PackageRecord[];
  layout: Layout;
  timing: Timing[];
}

export function isFrame(view: View | null): view is Frame {
  return !!view && 'commands' in view;
}
