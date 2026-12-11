// Fleet rail tests — the rail is the contract between the engine snapshot and
// the sidebar cards, so the mapping is tested directly.
import { describe, expect, it } from 'vitest'

import { SimulationEngine, cartLabel, crateLabel } from '../simulation/engine'
import type { RobotState } from '../types'
import {
  averageBattery,
  cardsFromRobots,
  countCards,
  railFromSimulation,
  type FleetRobotCard,
} from './fleetRail'

function backendRobot(overrides: Partial<RobotState> = {}): RobotState {
  return {
    id: 'robot_0',
    position: { x: 4.5, y: 6.25 },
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

function card(overrides: Partial<FleetRobotCard> = {}): FleetRobotCard {
  return {
    id: 'Cart-01',
    nav: 'idle',
    battery_pct: 0.5,
    task_label: null,
    position: { x: 0, y: 0 },
    offline: false,
    ...overrides,
  }
}

describe('railFromSimulation', () => {
  it('labels carts and current crates from the engine snapshot', () => {
    const engine = new SimulationEngine()
    engine.reset(77)

    const [first, second] = engine.robots
    const [taskA, taskB] = engine.tasks
    first.assignedTaskId = taskA.id
    first.nav_state = 'moving_to_cargo'
    second.assignedTaskId = taskB.id
    second.nav_state = 'picking_up'

    const rail = railFromSimulation(engine.robots, engine.tasks)

    expect(rail.source).toBe('simulation')
    expect(rail.cards.map((c) => c.id)).toEqual([
      'Cart-01',
      'Cart-02',
      'Cart-03',
      'Cart-04',
      'Cart-05',
    ])
    expect(rail.cards[0]).toMatchObject({
      nav: 'moving',
      task_label: crateLabel(taskA),
      position: { x: first.x, y: first.z },
    })
    expect(rail.cards[1]).toMatchObject({ nav: 'picking', task_label: crateLabel(taskB) })
    expect(rail.capturedAt).toBeNull()
    expect(rail.missionId).toBeNull()
  })

  it('uses the engine labels verbatim', () => {
    const engine = new SimulationEngine()
    expect(cartLabel(engine.robots[3])).toBe('Cart-04')
    expect(railFromSimulation([engine.robots[3]], engine.tasks).cards[0].id).toBe('Cart-04')
  })

  it('leaves the task label empty when the cart has no assignment', () => {
    const engine = new SimulationEngine()
    const rail = railFromSimulation([engine.robots[0]], [])

    expect(rail.cards[0].task_label).toBeNull()
  })

  it('maps charging, staging and idle states and counts them honestly', () => {
    const engine = new SimulationEngine()
    const [a, b, c, d] = engine.robots
    a.nav_state = 'charging'
    b.nav_state = 'staging'
    c.nav_state = 'depositing_stack'
    d.nav_state = 'idle'

    const rail = railFromSimulation(engine.robots, engine.tasks)

    expect(rail.cards.map((card) => card.nav)).toEqual([
      'charging',
      'staging',
      'depositing',
      'idle',
      'idle',
    ])
    expect(rail.counts).toEqual({ total: 5, moving: 1, idle: 3, charging: 1, failed: 0 })
  })

  it('averages the engine battery levels', () => {
    const engine = new SimulationEngine()
    const expected = engine.robots.reduce((sum, r) => sum + r.battery, 0) / engine.robots.length
    const rail = railFromSimulation(engine.robots, engine.tasks)

    expect(rail.avgBattery).toBeCloseTo(expected, 10)
  })
})

describe('cardsFromRobots', () => {
  it('maps backend telemetry and shortens long task ids', () => {
    const cards = cardsFromRobots([
      backendRobot({
        id: 'robot_2',
        nav_state: 'moving',
        current_task_id: 'task_0123456789',
      }),
      backendRobot({ id: 'robot_3', nav_state: 'blocked', comm_state: 'degraded' }),
    ])

    expect(cards[0]).toMatchObject({
      id: 'robot_2',
      nav: 'moving',
      task_label: 'Task task_012…',
      position: { x: 4.5, y: 6.25 },
      offline: false,
    })
    expect(cards[1]).toMatchObject({ id: 'robot_3', nav: 'blocked', offline: true })
  })

  it('keeps short task ids intact', () => {
    const [card] = cardsFromRobots([backendRobot({ current_task_id: 'task_6' })])
    expect(card.task_label).toBe('Task task_6')
  })
})

describe('countCards / averageBattery', () => {
  it('treats picking and depositing as active work', () => {
    const counts = countCards([
      card({ id: 'a', nav: 'picking' }),
      card({ id: 'b', nav: 'depositing' }),
      card({ id: 'c', nav: 'failed' }),
      card({ id: 'd', nav: 'charging' }),
    ])

    expect(counts).toEqual({ total: 4, moving: 2, idle: 0, charging: 1, failed: 1 })
  })

  it('returns zero averages for an empty rail', () => {
    expect(averageBattery([])).toBe(0)
  })
})
