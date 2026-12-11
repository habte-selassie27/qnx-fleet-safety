// Recorded mission run — the canonical capture the dashboard falls back to when
// no live telemetry is streaming.
//
// Source: operator-supplied output of the current 5-cart warehouse run
// (20 tasks, 600 s limit, 19 delivered). Every outcome below is copied from
// that run; only the PoPW score is derived, and `data/popw.ts` reproduces it
// from these same numbers. The UI renders the run with a `RECORDED` badge so
// it can never be mistaken for a live feed (AGENTS.md Law 1 — never fabricate
// results).
//
// When the WebSocket delivers a live mission, `resolveFleetView()` prefers that
// data and this record is ignored.

import type { NavState } from '../types'

export interface RecordedRobot {
  id: string
  nav_state: Extract<NavState, 'idle' | 'moving' | 'failed'>
  /** 0..1 — rounded to 2 dp in the capture. */
  battery_pct: number
  current_task_id: string | null
  /** World frame, metres. */
  position: { x: number; y: number }
}

export interface RecordedMission {
  id: string
  scenario_id: string
  seed: number
  status: 'timed_out'
  /** Policy name is not part of the capture — never guessed. */
  policy: string | null
  completed_tasks: number
  total_tasks: number
  collision_count: number
  elapsed_seconds: number
  time_limit_s: number
  energy_consumed: number
  /**
   * Scenario energy budget used by the validator's PoPW formula
   * (validator/scoring/engine.py). The evaluation artifacts under
   * data/artifacts/ were scored against the same 500 u budget.
   */
  energy_budget: number
  popw_score: number
  /**
   * Fleet aggregate reported by the capture. Kept verbatim instead of averaging
   * the per-robot values: those are rounded to 2 dp, so their mean (57.4 %)
   * differs from the recorded aggregate (58 %).
   */
  fleet_avg_battery_pct: number
  captured_at: string
  robots: RecordedRobot[]
}

export const MISSION_RECORD: RecordedMission = {
  id: '9c6a6909-c56b-45ad-aa36-c0a1d5b5db31',
  scenario_id: 'warehouse_v1',
  seed: 42,
  status: 'timed_out',
  policy: null,
  completed_tasks: 19,
  total_tasks: 20,
  collision_count: 2,
  elapsed_seconds: 600,
  time_limit_s: 600,
  energy_consumed: 211.8,
  energy_budget: 500,
  popw_score: 73.5,
  fleet_avg_battery_pct: 0.58,
  captured_at: '2026-11-03T08:21:00Z',
  robots: [
    {
      id: 'robot_0',
      nav_state: 'idle',
      battery_pct: 0.5,
      current_task_id: null,
      position: { x: 36.6, y: 20.0 },
    },
    {
      id: 'robot_1',
      nav_state: 'moving',
      battery_pct: 0.61,
      current_task_id: 'task_6',
      position: { x: 35.1, y: 15.2 },
    },
    {
      id: 'robot_2',
      nav_state: 'failed',
      battery_pct: 0.59,
      current_task_id: null,
      position: { x: 34.0, y: 14.7 },
    },
    {
      id: 'robot_3',
      nav_state: 'idle',
      battery_pct: 0.5,
      current_task_id: null,
      position: { x: 38.8, y: 15.2 },
    },
    {
      id: 'robot_4',
      nav_state: 'idle',
      battery_pct: 0.67,
      current_task_id: null,
      position: { x: 11.4, y: 18.9 },
    },
  ],
}
