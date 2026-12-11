import { describe, expect, it } from 'vitest'

import { SimulationEngine } from '../simulation/engine'
import { perRobotCredits } from './useAutoCaptureSim'

function tick(engine: SimulationEngine, seconds: number): void {
  const dt = 1 / 60
  const steps = Math.round(seconds / dt)
  for (let i = 0; i < steps; i++) engine.tick(dt)
}

describe('perRobotCredits', () => {
  it('credits every cart that hauled a delivered crate', () => {
    const engine = new SimulationEngine()
    engine.reset(77)
    tick(engine, 220)

    const credits = perRobotCredits(engine.snapshot())
    const haulers = credits.filter((c) => c.tasks_assigned > 0)

    expect(haulers.length).toBeGreaterThan(0)
    expect(haulers.every((c) => c.tasks_completed > 0)).toBe(true)
    expect(haulers.reduce((sum, c) => sum + c.tasks_completed, 0)).toBe(engine.completed)
  })

  it('lists the whole fleet, even carts a dispatch left idle', () => {
    // Dispatch is distance-driven, so some runs hand every crate to a subset of
    // carts. Those carts must still appear (0/0) rather than drop out of the
    // table, and every row keeps its own battery and final state.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const engine = new SimulationEngine()
      engine.reset(seed)
      tick(engine, 220)

      const snapshot = engine.snapshot()
      const credits = perRobotCredits(snapshot)
      expect(credits.map((c) => c.robot_id).sort()).toEqual(
        snapshot.robots.map((r) => r.id).sort(),
      )
      expect(credits.every((c) => typeof c.battery_pct === 'number')).toBe(true)
      expect(credits.every((c) => typeof c.final_nav_state === 'string')).toBe(true)
      expect(credits.reduce((sum, c) => sum + c.tasks_assigned, 0)).toBe(
        snapshot.tasks.filter((t) => t.assignedRobot !== null).length,
      )
    }
  })
})
