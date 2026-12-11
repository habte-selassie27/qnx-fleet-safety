// simMission.ts — converts a SimulationEngine snapshot into a MissionView so the
// mission rail, PoPW panel and Header show the same SIM numbers the scene and
// left rail animate. Source 'simulation' — a deterministic client-side run seeded
// 1337, not an operator capture and not a live WebSocket mission (AGENTS.md Law 1).
//
// The mission is "fill the storage bin": total_tasks is the run's crate drop
// count (5..40; 36 by default, the DEPOT_COLS * DEPOT_ROWS * MAX_LAYERS grid),
// elapsed is engine simTime, energy is cumulative battery drain converted to
// PoPW units (1 u = 1 % of one cart battery -> five-cart budget of 500 u).
//
// PoPW components are derived here by the dashboard's calculatePopw() (the same
// prototype formula as validator/scoring/engine.py) — the score is recomputed
// live, never hard-coded.
import type { EngineSnapshot } from '../simulation/engine'
import { CART_BATTERY_UNITS } from '../simulation/engine'
import type { SimRunState } from '../simulation/useSimulation'
import type { MissionView } from './missionView'

/** Default seed (a bare engine stages this run). Every new run the provider
 * stages rolls a new seed, so the mission id names the seed it was run from. */
export const SIM_SEED = 1337
export const SIM_MISSION_ID = `sim-${SIM_SEED}`
export const SIM_TIME_LIMIT_S = 600

/** Mission id for a run: the seed it was staged from. */
export function simMissionId(seed: number): string {
  return `sim-${seed}`
}

export function simMissionFromSnapshot(
  snapshot: EngineSnapshot,
  runState: SimRunState = 'running',
): MissionView {
  const { stacked, simTime, collisions, energyUsed, robots, binCapacity, seed } = snapshot
  const total_tasks = binCapacity
  const completed_tasks = Math.min(stacked, total_tasks)
  // A staged floor that has not been started is pending, not running — the app
  // now waits for an explicit Start, so claiming "running" would be false.
  const status =
    completed_tasks >= total_tasks
      ? 'complete'
      : simTime >= SIM_TIME_LIMIT_S
        ? 'timed_out'
        : runState === 'idle'
          ? 'pending'
          : 'running'

  return {
    mission_id: simMissionId(seed),
    status,
    // The allocator actually dispatching this run (nearest / hungarian /
    // cost_optimizer) — a local policy, not a submitted backend artifact.
    policy: snapshot.policy,
    completed_tasks,
    total_tasks,
    collision_count: collisions,
    // The sim has no failure injection, so a SIM run never fails a robot.
    failure_count: 0,
    elapsed_seconds: simTime,
    time_limit_s: SIM_TIME_LIMIT_S,
    energy_consumed: energyUsed * CART_BATTERY_UNITS,
    energy_budget: robots.length * CART_BATTERY_UNITS,
    // Recomputed by calculatePopw() from these numbers; never cached.
    popw_score: null,
    captured_at: null,
  }
}
