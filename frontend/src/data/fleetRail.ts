// Fleet rail view model — drives the sidebar fleet summary and the per-cart
// cards.
//
// In SIM mode the rail is built straight from the simulation engine snapshot:
// the exact same `robots`/`tasks` the 3D viewport and the FLEET OUTPUT HUD
// render. That is the whole point — the left rail can never show older data
// than the scene in the middle.
//
// When the scene is switched to Live, the rail falls back to WebSocket
// telemetry (and then to the captured run), always with a matching badge.
import { cartLabel, crateLabel, type CargoTask, type RobotSim } from '../simulation/engine'
import type { RobotState } from '../types'
import type { FleetCounts, FleetSource } from './missionView'

/** Normalised cart state used by the sidebar badges. */
export type RobotNavKind =
  | 'idle'
  | 'staging'
  | 'moving'
  | 'picking'
  | 'depositing'
  | 'charging'
  | 'blocked'
  | 'failed'

export interface FleetRobotCard {
  id: string
  nav: RobotNavKind
  battery_pct: number
  /** Finished display text, e.g. "Crate #8" or "Task task_6". */
  task_label: string | null
  position: { x: number; y: number }
  offline: boolean
}

export interface FleetRail {
  source: FleetSource
  cards: FleetRobotCard[]
  counts: FleetCounts
  avgBattery: number
  /** Capture timestamp — only recorded runs have one. */
  capturedAt: string | null
  /** Mission identifier for the resolved run, when there is one. */
  missionId: string | null
}

// ─── simulation → cards ────────────────────────────────────────────────────────

const SIM_NAV: Record<RobotSim['nav_state'], RobotNavKind> = {
  idle: 'idle',
  moving_to_cargo: 'moving',
  moving_to_depot: 'moving',
  picking_up: 'picking',
  depositing_stack: 'depositing',
  charging: 'charging',
  staging: 'staging',
}

/**
 * Build the rail from the engine's current carts. Positions arrive in world
 * metres (x, z); the rail displays them as the cart's (x, y) coordinates.
 */
export function railFromSimulation(
  robots: readonly RobotSim[],
  tasks: readonly CargoTask[],
): FleetRail {
  const byId = new Map(tasks.map((task) => [task.id, task] as const))

  const cards: FleetRobotCard[] = robots.map((robot) => {
    const task = robot.assignedTaskId ? byId.get(robot.assignedTaskId) : undefined
    return {
      id: cartLabel(robot),
      nav: SIM_NAV[robot.nav_state],
      battery_pct: robot.battery,
      // The engine's own label for the crate on the forks / assigned to it.
      task_label: task ? crateLabel(task) : null,
      position: { x: robot.x, y: robot.z },
      offline: false,
    }
  })

  return {
    source: 'simulation',
    cards,
    counts: countCards(cards),
    avgBattery: averageBattery(cards),
    capturedAt: null,
    missionId: null,
  }
}

// ─── backend telemetry → cards ────────────────────────────────────────────────

const BACKEND_NAV: Record<RobotState['nav_state'], RobotNavKind> = {
  idle: 'idle',
  moving: 'moving',
  blocked: 'blocked',
  charging: 'charging',
  failed: 'failed',
}

function shortTask(taskId: string): string {
  return taskId.length <= 10 ? `Task ${taskId}` : `Task ${taskId.slice(0, 8)}…`
}

export function cardsFromRobots(robots: readonly RobotState[]): FleetRobotCard[] {
  return robots.map((robot) => ({
    id: robot.id,
    nav: BACKEND_NAV[robot.nav_state],
    battery_pct: robot.battery_pct,
    task_label: robot.current_task_id ? shortTask(robot.current_task_id) : null,
    position: { x: robot.position.x, y: robot.position.y },
    offline: robot.comm_state !== 'online',
  }))
}

// ─── aggregates ───────────────────────────────────────────────────────────────

export function countCards(cards: readonly FleetRobotCard[]): FleetCounts {
  const counts: FleetCounts = { total: cards.length, moving: 0, idle: 0, charging: 0, failed: 0 }
  for (const card of cards) {
    switch (card.nav) {
      case 'moving':
      case 'picking':
      case 'depositing':
        // picking/depositing are active work, not idle time
        counts.moving += 1
        break
      case 'charging':
        counts.charging += 1
        break
      case 'failed':
        counts.failed += 1
        break
      default:
        counts.idle += 1
    }
  }
  return counts
}

export function averageBattery(cards: readonly FleetRobotCard[]): number {
  if (cards.length === 0) return 0
  return cards.reduce((sum, card) => sum + card.battery_pct, 0) / cards.length
}
