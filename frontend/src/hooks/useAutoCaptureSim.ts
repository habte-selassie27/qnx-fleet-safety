// Record a finished SIM mission as a benchmark row.
//
// The SIM scene runs in the browser, so the run the user just watched exists
// nowhere else. On finish, its own measured snapshot is POSTed to
// /experiments/sim-runs; the backend recomputes the PoPW score and writes
// experiments/results/sim_missions/<mission_id>/result.json, which is exactly
// what the benchmark table reads. One run = one row, with the numbers the scene
// actually produced — no second, divergent simulation (AGENTS.md Law 1).
import { useEffect, useRef } from 'react'

import { SIM_TIME_LIMIT_S, simMissionFromSnapshot } from '../data/simMission'
import { api } from '../services/api'
import { CART_BATTERY_UNITS, type EngineSnapshot } from '../simulation/engine'
import { useSimulationProvider, useSimulationSnapshot } from '../simulation/useSimulation'

interface RobotCredit {
  robot_id: string
  tasks_completed: number
  tasks_assigned: number
  battery_pct: number | null
  final_nav_state: string | null
}

/** Per-cart crate counts taken from the finished run's own task ledger. */
export function perRobotCredits(snapshot: EngineSnapshot): RobotCredit[] {
  const credits = new Map<string, RobotCredit>()

  // Start from the fleet roster, not from the ledger: a cart that never got a
  // crate still belongs in the table (0/0) instead of silently disappearing.
  for (const robot of snapshot.robots) {
    credits.set(robot.id, {
      robot_id: robot.id,
      tasks_completed: 0,
      tasks_assigned: 0,
      battery_pct: robot.battery,
      final_nav_state: robot.nav_state,
    })
  }

  for (const task of snapshot.tasks) {
    if (!task.assignedRobot) continue
    const credit = credits.get(task.assignedRobot) ?? {
      robot_id: task.assignedRobot,
      tasks_completed: 0,
      tasks_assigned: 0,
      battery_pct: null,
      final_nav_state: null,
    }
    credit.tasks_assigned += 1
    if (task.status === 'delivered') credit.tasks_completed += 1
    credits.set(task.assignedRobot, credit)
  }
  return [...credits.values()]
}

export function useAutoCaptureSim(): void {
  const runState = useSimulationProvider((s) => s.runState)
  const { snapshot } = useSimulationSnapshot()
  // The final snapshot of the last recorded run. A finished run stops
  // publishing, so this identity holds and the row is written exactly once.
  const recorded = useRef<EngineSnapshot | null>(null)

  useEffect(() => {
    if (runState !== 'finished' || snapshot === null) return
    if (recorded.current === snapshot) return
    recorded.current = snapshot

    const view = simMissionFromSnapshot(snapshot, 'finished')
    void api
      .recordSimRun({
        mission_id: view.mission_id,
        // MissionView leaves these nullable for live missions, which carry
        // neither value; a SIM run always has them (and the same fallbacks the
        // dashboard's own score uses).
        policy: view.policy ?? snapshot.policy,
        scenario_id: 'warehouse_v1',
        robot_count: snapshot.robots.length,
        seed: snapshot.seed,
        task_count: view.total_tasks,
        tasks_completed: view.completed_tasks,
        collision_count: view.collision_count,
        elapsed_seconds: view.elapsed_seconds,
        time_limit_s: view.time_limit_s ?? SIM_TIME_LIMIT_S,
        energy_consumed: view.energy_consumed,
        energy_budget: view.energy_budget ?? snapshot.robots.length * CART_BATTERY_UNITS,
        failure_count: view.failure_count,
        per_robot: perRobotCredits(snapshot),
      })
      .then(() => {
        // Benchmark table reloads on this event (same one live missions fire).
        window.dispatchEvent(
          new CustomEvent('mission-complete', { detail: { mission_id: view.mission_id } }),
        )
      })
      .catch(() => {
        // Non-fatal: benchmark capture is best-effort and never blocks the run.
      })
  }, [runState, snapshot])
}
