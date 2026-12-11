// PoPW score calculation (PROTOTYPE).
//
// Konnex's PoPW model scores physical work on task match, safety and
// efficiency, and publishes a PoPW artifact that links the instruction, the
// policy trace, the sensor evidence and the scores. The actual Konnex
// validator metascore is still a design; this module mirrors the repo's
// prototype formula so the dashboard can show *how* the displayed score was
// produced instead of hard-coding a number.
//
// Formula source: validator/scoring/engine.py and protocol/powp/weights.yaml.
// Weighted components (must sum to 1.0):
//   mission success 40 %, safety 20 %, efficiency 15 %,
//   energy 10 %, coordination 10 %, robustness 5 %.
//
// This is NOT the official Konnex scoring algorithm (AGENTS.md §8.8).

export const POPW_WEIGHTS = {
  mission_success: 0.4,
  safety: 0.2,
  efficiency: 0.15,
  energy: 0.1,
  coordination: 0.1,
  robustness: 0.05,
} as const

export interface PopwInput {
  tasks_completed: number
  tasks_total: number
  elapsed_s: number
  /** null when the source does not carry the mission time limit. */
  time_limit_s: number | null
  collision_count: number
  energy_consumed: number
  /** null when the source does not carry the scenario energy budget. */
  energy_budget: number | null
  failure_count: number
}

export interface PopwScore {
  mission_success: number
  safety: number
  efficiency: number
  energy: number
  coordination: number
  robustness: number
  /** Weighted score in [0, 100], rounded to two decimals. */
  final: number
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/**
 * Compute the prototype PoPW score from a mission summary.
 *
 * Returns null when the inputs needed for the weighted formula are missing
 * (no task count, no time limit or no energy budget) — the caller must fall
 * back to the backend's evaluated score rather than invent a component.
 */
export function calculatePopw(input: PopwInput): PopwScore | null {
  const {
    tasks_completed,
    tasks_total,
    elapsed_s,
    time_limit_s,
    collision_count,
    energy_consumed,
    energy_budget,
    failure_count,
  } = input

  if (tasks_total <= 0 || time_limit_s === null || time_limit_s <= 0) return null
  if (energy_budget === null || energy_budget <= 0) return null

  const mission_success = clamp01(tasks_completed / tasks_total)
  // Prototype safety: each collision costs a tenth of the component.
  const safety = clamp01(1 - Math.min(1, collision_count / 10))
  const efficiency = clamp01(1 - elapsed_s / time_limit_s)
  const energy = clamp01(1 - energy_consumed / energy_budget)
  // Coordination: collisions per assigned task (validator/scoring/components.py).
  const coordination = clamp01(1 - Math.min(1, collision_count / tasks_total))
  // Robustness: nominal when no failures; otherwise how much work still landed.
  const robustness = failure_count === 0 ? 1 : mission_success

  const final =
    100 *
    (POPW_WEIGHTS.mission_success * mission_success +
      POPW_WEIGHTS.safety * safety +
      POPW_WEIGHTS.efficiency * efficiency +
      POPW_WEIGHTS.energy * energy +
      POPW_WEIGHTS.coordination * coordination +
      POPW_WEIGHTS.robustness * robustness)

  return {
    mission_success,
    safety,
    efficiency,
    energy,
    coordination,
    robustness,
    final: Math.round(final * 100) / 100,
  }
}
