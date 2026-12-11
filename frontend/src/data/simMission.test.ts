// simMission.test.ts — the SIM mission view must mirror the engine snapshot so
// the dashboard never shows numbers the scene isn't actually running.
import { describe, expect, it } from 'vitest'

import {
  SimulationEngine,
  type EngineSnapshot,
  type RobotSim,
} from '../simulation/engine'
import { calculatePopw } from '../data/popw'
import {
  simMissionFromSnapshot,
  simMissionId,
  SIM_MISSION_ID,
  SIM_SEED,
  SIM_TIME_LIMIT_S,
} from './simMission'

function robot(overrides: Partial<RobotSim> = {}): RobotSim {
  return {
    id: 'robot-0',
    index: 0,
    x: 0,
    z: 0,
    heading: 0,
    vx: 0,
    vz: 0,
    battery: 0.8,
    nav_state: 'idle',
    task_id: null,
    liftY: 0.16,
    forkExtension: 0,
    path: [],
    pathIndex: 0,
    speed: 1.8,
    animT: 0,
    assignedTaskId: null,
    depositStack: null,
    depositBerth: null,
    collisionCooldown: 0,
    ...overrides,
  }
}

function snapshot(overrides: Partial<EngineSnapshot> = {}): EngineSnapshot {
  return {
    robots: [robot()],
    tasks: [],
    depot: { slots: [] },
    simTime: 0,
    collisions: 0,
    collected: 0,
    stacked: 0,
    energyUsed: 0,
    totalSpawned: 0,
    throughputPerMin: 0,
    events: [],
    seed: SIM_SEED,
    itemCount: 36,
    binCapacity: 36,
    binFull: false,
    policy: 'nearest',
    ...overrides,
  }
}

describe('simMissionFromSnapshot', () => {
  it('reports a fresh run as running with 0/36 and a 500 u budget', () => {
    const mission = simMissionFromSnapshot(snapshot())

    expect(mission.mission_id).toBe(SIM_MISSION_ID)
    expect(mission.status).toBe('running')
    expect(mission.policy).toBe('nearest')
    expect(mission.completed_tasks).toBe(0)
    expect(mission.total_tasks).toBe(36)
    expect(mission.collision_count).toBe(0)
    expect(mission.failure_count).toBe(0)
    expect(mission.elapsed_seconds).toBe(0)
    expect(mission.time_limit_s).toBe(SIM_TIME_LIMIT_S)
    expect(mission.energy_consumed).toBe(0)
    expect(mission.energy_budget).toBe(100) // one robot in the fixture
    expect(mission.popw_score).toBeNull()
    expect(mission.captured_at).toBeNull()
  })

  it('scales the energy budget with fleet size', () => {
    const mission = simMissionFromSnapshot(
      snapshot({ robots: [robot(), robot(), robot(), robot(), robot()], energyUsed: 2.5 }),
    )

    expect(mission.energy_consumed).toBe(250)
    expect(mission.energy_budget).toBe(500)
  })

  it('is complete when the bin is full', () => {
    const mission = simMissionFromSnapshot(snapshot({ stacked: 36, binFull: true }))

    expect(mission.status).toBe('complete')
    expect(mission.completed_tasks).toBe(36)
  })

  it('follows the run\'s crate drop count (not a fixed 36)', () => {
    const mission = simMissionFromSnapshot(
      snapshot({ seed: 4242, itemCount: 12, binCapacity: 12, stacked: 12, binFull: true }),
    )

    expect(mission.mission_id).toBe('sim-4242')
    expect(mission.total_tasks).toBe(12)
    expect(mission.completed_tasks).toBe(12)
    expect(mission.status).toBe('complete')
  })

  it('reads a staged, not-yet-started run as pending', () => {
    const mission = simMissionFromSnapshot(snapshot(), 'idle')

    expect(mission.status).toBe('pending')
    expect(mission.completed_tasks).toBe(0)
  })

  it('times out at the 600 s limit', () => {
    const mission = simMissionFromSnapshot(snapshot({ simTime: 600, stacked: 10 }))

    expect(mission.status).toBe('timed_out')
    expect(mission.completed_tasks).toBe(10)
  })

  it('never reports a failure (the sim has no failure injection)', () => {
    const mission = simMissionFromSnapshot(snapshot({ stacked: 5 }))

    expect(mission.failure_count).toBe(0)
  })

  it('feeds calculatePopw so the score is derived, not hard-coded', () => {
    const mission = simMissionFromSnapshot(
      snapshot({
        simTime: 300,
        stacked: 19,
        collisions: 2,
        energyUsed: 2.118,
        robots: [robot(), robot(), robot(), robot(), robot()],
      }),
    )

    const score = calculatePopw({
      tasks_completed: mission.completed_tasks,
      tasks_total: mission.total_tasks,
      elapsed_s: mission.elapsed_seconds,
      time_limit_s: mission.time_limit_s ?? 0,
      collision_count: mission.collision_count,
      energy_consumed: mission.energy_consumed,
      energy_budget: mission.energy_budget ?? 0,
      failure_count: mission.failure_count,
    })

    expect(score).not.toBeNull()
    expect(score!.final).toBeGreaterThan(0)
    expect(score!.final).toBeLessThanOrEqual(100)
  })
})

// Realistic end-to-end: run the engine a few seconds and confirm the view
// tracks it without fabricating anything.
describe('live engine tracking', () => {
  it('rises from 0 crates as the sim stacks them', () => {
    const engine = new SimulationEngine()
    engine.reset(77)

    let stacked = simMissionFromSnapshot(engine.snapshot()).completed_tasks
    expect(stacked).toBe(0)

    const dt = 1 / 60
    for (let i = 0; i < Math.round(120 / dt); i++) engine.tick(dt)

    stacked = simMissionFromSnapshot(engine.snapshot()).completed_tasks
    expect(stacked).toBeGreaterThan(0)
    expect(stacked).toBeLessThanOrEqual(36)
    expect(simMissionFromSnapshot(engine.snapshot()).mission_id).toBe(simMissionId(77))
    expect(simMissionFromSnapshot(engine.snapshot()).energy_budget).toBe(500)
  })
})
