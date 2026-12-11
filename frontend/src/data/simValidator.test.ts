// simValidator.test.ts — validator assessments must be derived from the sim
// snapshot and change as the run progresses (never static).
import { describe, expect, it } from 'vitest'

import { SimulationEngine } from '../simulation/engine'
import { simValidatorNetwork } from './simValidator'

function run(engine: SimulationEngine, seconds: number): void {
  const dt = 1 / 60
  const steps = Math.round(seconds / dt)
  for (let i = 0; i < steps; i += 1) engine.tick(dt)
}

function netOf(engine: SimulationEngine) {
  return simValidatorNetwork(engine.snapshot())!.verification!
}

describe('simValidatorNetwork', () => {
  it('starts with a pending execution verdict and passing safety', () => {
    const engine = new SimulationEngine()
    const v = netOf(engine)

    expect(v.mission_id).toBe('sim-1337')
    expect(v.policy).toBe('builtin nearest')
    expect(v.tasks_completed).toBe(0)
    expect(v.task_count).toBe(36)

    const byRole = Object.fromEntries(
      v.assessments.map((a) => [a.role, a]),
    )
    expect(byRole.execution.verdict).toBe('PENDING')
    expect(byRole.execution.score).toBe(0)
    expect(byRole.safety.verdict).toBe('PASS')
    expect(byRole.safety.score).toBe(100)
    expect(byRole.performance.verdict).toBe('PASS')
    expect(v.consensus.decision).toBe('PENDING')
  })

  it('updates scores and verdicts as the sim stacks crates and collides', () => {
    const engine = new SimulationEngine()
    engine.reset(77)
    run(engine, 10) // ~10 sim seconds, some crates may be picked up

    const first = netOf(engine)
    run(engine, 30)
    const second = netOf(engine)

    // Progress should have advanced.
    expect(second.tasks_completed).toBeGreaterThanOrEqual(first.tasks_completed)
    // Time and energy consumed must grow.
    expect(second.elapsed_s).toBeGreaterThan(first.elapsed_s)
    expect(second.energy_consumed).toBeGreaterThan(first.energy_consumed)
    // Consensus reason mentions the collision count when safety vetoes.
    if (second.collision_count > 0) {
      expect(second.consensus.decision).toBe('REJECTED')
      expect(second.consensus.reason).toContain('safety veto')
      expect(second.consensus.reason).toContain(String(second.collision_count))
    }
  })

  it('produces a deterministic evidence digest for the same state', () => {
    const a = new SimulationEngine()
    const b = new SimulationEngine()
    a.reset(11)
    b.reset(11)
    run(a, 5)
    run(b, 5)

    expect(netOf(a).evidence_hash).toBe(netOf(b).evidence_hash)
  })

  it('keeps validator count at 3 and bridges STUB', () => {
    const engine = new SimulationEngine()
    const net = simValidatorNetwork(engine.snapshot())!
    expect(net.validators).toHaveLength(3)
    expect(net.validators.map((v) => v.role)).toEqual([
      'execution',
      'safety',
      'performance',
    ])
    expect(net.verification!.consensus.validator_count).toBe(3)
    expect(net.konnex.note).toContain('STUB')
  })
})
