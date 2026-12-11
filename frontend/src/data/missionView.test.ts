// Fleet view tests — the resolver is the contract every panel depends on, so it
// is tested directly rather than through component snapshots.
import { describe, expect, it } from 'vitest'

import { MISSION_RECORD } from './missionRecord'
import {
  countRobots,
  recordToMission,
  recordToRobots,
  resolveFleetView,
  timeBudgetPct,
} from './missionView'
import type { MissionUpdate, RobotState } from '../types'

function robot(overrides: Partial<RobotState> = {}): RobotState {
  return {
    id: 'robot_0',
    position: { x: 0, y: 0 },
    orientation: 0,
    velocity: { x: 0, y: 0 },
    battery_pct: 0.8,
    current_task_id: null,
    nav_state: 'idle',
    in_collision: false,
    comm_state: 'online',
    timestamp: 0,
    distance_traveled: 0,
    ...overrides,
  }
}

const liveMission: MissionUpdate = {
  mission_id: 'live-1',
  status: 'running',
  policy: 'hungarian',
  completed_tasks: 4,
  total_tasks: 20,
  collision_count: 0,
  failure_count: 0,
  elapsed_seconds: 42,
  energy_consumed: 12.5,
  popw_score: 81.2,
}

describe('resolveFleetView', () => {
  it('prefers live telemetry when a mission and robots are streaming', () => {
    const view = resolveFleetView({
      isOnline: true,
      robots: [robot({ id: 'live-a' })],
      mission: liveMission,
      record: MISSION_RECORD,
    })

    expect(view.source).toBe('live')
    expect(view.mission?.mission_id).toBe('live-1')
    expect(view.mission?.policy).toBe('hungarian')
    // live missions have no time limit in the WS contract
    expect(view.mission?.time_limit_s).toBeNull()
    expect(view.robots.map((r) => r.id)).toEqual(['live-a'])
  })

  it('does not call an open-but-empty socket "live"', () => {
    const view = resolveFleetView({
      isOnline: true,
      robots: [],
      mission: liveMission,
      record: MISSION_RECORD,
    })
    expect(view.source).toBe('recorded')
  })

  it('falls back to the recorded capture when offline', () => {
    const view = resolveFleetView({
      isOnline: false,
      robots: [],
      mission: null,
      record: MISSION_RECORD,
    })

    expect(view.source).toBe('recorded')
    expect(view.robots).toHaveLength(5)
    expect(view.mission?.popw_score).toBe(73.5)
    expect(view.mission?.status).toBe('timed_out')
    expect(view.mission?.completed_tasks).toBe(19)
    expect(view.mission?.total_tasks).toBe(20)
    expect(view.mission?.collision_count).toBe(2)
    expect(view.mission?.energy_consumed).toBe(211.8)
    expect(view.avgBattery).toBeCloseTo(0.58, 5)
  })

  it('derives the fleet counts shown in the rail', () => {
    const view = resolveFleetView({
      isOnline: false,
      robots: [],
      mission: null,
      record: MISSION_RECORD,
    })

    expect(view.counts).toEqual({
      total: 5,
      moving: 1,
      idle: 3,
      charging: 0,
      failed: 1,
    })
  })

  it('reports no data when there is neither live telemetry nor a capture', () => {
    const view = resolveFleetView({ isOnline: false, robots: [], mission: null, record: null })
    expect(view.source).toBe('none')
    expect(view.robots).toEqual([])
    expect(view.mission).toBeNull()
  })
})

describe('recorded mission mapping', () => {
  it('keeps every captured robot field', () => {
    const robots = recordToRobots(MISSION_RECORD)
    expect(robots[1]).toMatchObject({
      id: 'robot_1',
      nav_state: 'moving',
      battery_pct: 0.61,
      current_task_id: 'task_6',
      position: { x: 35.1, y: 15.2 },
      comm_state: 'online',
    })
    const failed = robots.find((r) => r.id === 'robot_2')
    expect(failed?.nav_state).toBe('failed')
  })

  it('derives failure_count from the robot roster instead of hard-coding it', () => {
    expect(recordToMission(MISSION_RECORD).failure_count).toBe(1)
  })

  it('reports a fully consumed time budget for the timed-out run', () => {
    expect(timeBudgetPct(recordToMission(MISSION_RECORD))).toBe(100)
  })
})

describe('countRobots', () => {
  it('treats blocked robots as not assigned', () => {
    const counts = countRobots([
      robot({ id: 'a', nav_state: 'blocked' }),
      robot({ id: 'b', nav_state: 'charging' }),
      robot({ id: 'c', nav_state: 'moving' }),
    ])
    expect(counts).toEqual({ total: 3, moving: 1, idle: 1, charging: 1, failed: 0 })
  })
})
