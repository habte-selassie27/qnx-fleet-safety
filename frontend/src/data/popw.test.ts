// PoPW calculation tests — pin the formula to the repo's validator so the
// dashboard's displayed score is reproducible from the mission numbers.
import { describe, expect, it } from 'vitest'

import { MISSION_RECORD } from './missionRecord'
import { POPW_WEIGHTS, calculatePopw } from './popw'

const recordedFailures = MISSION_RECORD.robots.filter((r) => r.nav_state === 'failed').length

const recordedInput = {
  tasks_completed: MISSION_RECORD.completed_tasks,
  tasks_total: MISSION_RECORD.total_tasks,
  elapsed_s: MISSION_RECORD.elapsed_seconds,
  time_limit_s: MISSION_RECORD.time_limit_s,
  collision_count: MISSION_RECORD.collision_count,
  energy_consumed: MISSION_RECORD.energy_consumed,
  energy_budget: MISSION_RECORD.energy_budget,
  failure_count: recordedFailures,
}

describe('calculatePopw', () => {
  it('keeps the Konnex prototype weights summing to 1', () => {
    const total = Object.values(POPW_WEIGHTS).reduce((sum, weight) => sum + weight, 0)
    expect(total).toBeCloseTo(1, 10)
  })

  it('scores a perfect mission at 100', () => {
    const score = calculatePopw({
      tasks_completed: 20,
      tasks_total: 20,
      elapsed_s: 0,
      time_limit_s: 600,
      collision_count: 0,
      energy_consumed: 0,
      energy_budget: 500,
      failure_count: 0,
    })

    expect(score).not.toBeNull()
    expect(score?.final).toBe(100)
    expect(score?.mission_success).toBe(1)
    expect(score?.safety).toBe(1)
    expect(score?.coordination).toBe(1)
    expect(score?.robustness).toBe(1)
  })

  it('reproduces the recorded mission score from its own numbers', () => {
    const score = calculatePopw(recordedInput)

    expect(score).not.toBeNull()
    expect(score?.final).toBe(73.51)
    // The panel shows one decimal.
    expect(score?.final.toFixed(1)).toBe(MISSION_RECORD.popw_score.toFixed(1))
  })

  it('reduces mission success when tasks are outstanding', () => {
    const score = calculatePopw({ ...recordedInput, tasks_completed: 10 })
    expect(score?.mission_success).toBe(0.5)
    expect(score!.final).toBeLessThan(73.51)
  })

  it('reduces safety and coordination as collisions rise', () => {
    const clean = calculatePopw({ ...recordedInput, collision_count: 0 })
    const crashy = calculatePopw({ ...recordedInput, collision_count: 10 })

    expect(clean?.safety).toBe(1)
    expect(clean?.coordination).toBe(1)
    expect(crashy?.safety).toBe(0)
    expect(crashy?.coordination).toBe(0.5)
    expect(crashy!.final).toBeLessThan(clean!.final)
  })

  it('floors efficiency and energy at zero when the budget is blown', () => {
    const score = calculatePopw({
      ...recordedInput,
      elapsed_s: 900,
      energy_consumed: 800,
    })

    expect(score?.efficiency).toBe(0)
    expect(score?.energy).toBe(0)
  })

  it('uses mission success for robustness when a robot failed', () => {
    const score = calculatePopw({ ...recordedInput, failure_count: 1 })
    expect(score?.robustness).toBe(score?.mission_success)
  })

  it('refuses to calculate without a time limit or energy budget', () => {
    expect(calculatePopw({ ...recordedInput, time_limit_s: null })).toBeNull()
    expect(calculatePopw({ ...recordedInput, energy_budget: null })).toBeNull()
    expect(calculatePopw({ ...recordedInput, tasks_total: 0 })).toBeNull()
  })
})
