// Fleet view model — the single place that decides which data the dashboard is
// showing.
//
// Priority:
//   1. `live`     — WebSocket mission with robot telemetry present.
//   2. `recorded` — the captured run in data/missionRecord.ts.
//   3. `none`     — nothing to show; panels must say "No data yet".
//
// Keeping this decision in one pure function means the fleet rail, the PoPW
// panel, the mission panel and the header badge can never disagree about the
// data source (AGENTS.md Law 1 / §0.3).

import type { MissionStatus, MissionUpdate, RobotState } from '../types'
import type { RecordedMission } from './missionRecord'

export type FleetSource = 'simulation' | 'live' | 'recorded' | 'none'

export interface FleetCounts {
  total: number
  moving: number
  idle: number
  charging: number
  failed: number
}

export interface MissionView {
  mission_id: string
  status: MissionStatus
  /** null when the capture did not record a policy name — never guessed. */
  policy: string | null
  completed_tasks: number
  total_tasks: number
  collision_count: number
  failure_count: number
  elapsed_seconds: number
  /** null for live missions: the WS contract does not carry the time limit. */
  time_limit_s: number | null
  energy_consumed: number
  /** null for live missions: the WS contract does not carry the budget. */
  energy_budget: number | null
  popw_score: number | null
  captured_at: string | null
}

export interface FleetView {
  source: FleetSource
  robots: RobotState[]
  mission: MissionView | null
  counts: FleetCounts
  avgBattery: number
}

export interface ResolveFleetViewInput {
  isOnline: boolean
  robots: RobotState[]
  mission: MissionUpdate | null
  record: RecordedMission | null
}

const EMPTY_COUNTS: FleetCounts = { total: 0, moving: 0, idle: 0, charging: 0, failed: 0 }

/** Count nav states the way the fleet rail displays them. */
export function countRobots(robots: readonly RobotState[]): FleetCounts {
  const counts: FleetCounts = { ...EMPTY_COUNTS, total: robots.length }
  for (const robot of robots) {
    switch (robot.nav_state) {
      case 'moving':
        counts.moving += 1
        break
      case 'charging':
        counts.charging += 1
        break
      case 'failed':
        counts.failed += 1
        break
      default:
        // idle / blocked both read as "not assigned" in the fleet rail
        counts.idle += 1
    }
  }
  return counts
}

/** Map the captured robots onto the live RobotState contract. */
export function recordToRobots(record: RecordedMission): RobotState[] {
  const capturedAt = Date.parse(record.captured_at) / 1000
  return record.robots.map((robot) => ({
    id: robot.id,
    position: { x: robot.position.x, y: robot.position.y },
    orientation: 0,
    velocity: { x: 0, y: 0 },
    battery_pct: robot.battery_pct,
    current_task_id: robot.current_task_id,
    nav_state: robot.nav_state,
    in_collision: false,
    // A failed *navigation* state is not a failed radio: keep comms online so
    // the card keeps reporting the last known position (as captured).
    comm_state: 'online',
    timestamp: capturedAt,
    distance_traveled: 0,
  }))
}

export function recordToMission(record: RecordedMission): MissionView {
  return {
    mission_id: record.id,
    status: record.status,
    policy: record.policy,
    completed_tasks: record.completed_tasks,
    total_tasks: record.total_tasks,
    collision_count: record.collision_count,
    failure_count: record.robots.filter((r) => r.nav_state === 'failed').length,
    elapsed_seconds: record.elapsed_seconds,
    time_limit_s: record.time_limit_s,
    energy_consumed: record.energy_consumed,
    energy_budget: record.energy_budget,
    popw_score: record.popw_score,
    captured_at: record.captured_at,
  }
}

export function resolveFleetView(input: ResolveFleetViewInput): FleetView {
  const { isOnline, robots, mission, record } = input

  // Live wins, but only once actual telemetry has arrived — an open socket with
  // zero robots is not a fleet.
  if (isOnline && mission !== null && robots.length > 0) {
    const counts = countRobots(robots)
    const batterySum = robots.reduce((sum, robot) => sum + robot.battery_pct, 0)
    return {
      source: 'live',
      robots,
      mission: {
        mission_id: mission.mission_id,
        status: mission.status,
        policy: mission.policy,
        completed_tasks: mission.completed_tasks,
        total_tasks: mission.total_tasks,
        collision_count: mission.collision_count,
        failure_count: mission.failure_count,
        elapsed_seconds: mission.elapsed_seconds,
        // The WS contract carries neither the mission time limit nor the
        // scenario energy budget — never guess them.
        time_limit_s: null,
        energy_consumed: mission.energy_consumed,
        energy_budget: null,
        popw_score: mission.popw_score,
        captured_at: null,
      },
      counts,
      avgBattery: batterySum / robots.length,
    }
  }

  if (record !== null) {
    const recordedRobots = recordToRobots(record)
    return {
      source: 'recorded',
      robots: recordedRobots,
      mission: recordToMission(record),
      counts: countRobots(recordedRobots),
      avgBattery: record.fleet_avg_battery_pct,
    }
  }

  return {
    source: 'none',
    robots: [],
    mission: null,
    counts: { ...EMPTY_COUNTS },
    avgBattery: 0,
  }
}

/** Percentage of the mission time budget consumed, 0..100. */
export function timeBudgetPct(mission: MissionView): number {
  if (!mission.time_limit_s || mission.time_limit_s <= 0) return 0
  return Math.max(0, Math.min(100, (mission.elapsed_seconds / mission.time_limit_s) * 100))
}
