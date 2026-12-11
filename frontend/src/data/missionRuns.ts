// missionRuns.ts — which benchmark rows are single executed missions, and which
// of them is the newest.
//
// Two harnesses name one run each: `live_mission` (written by the backend fleet
// when a mission completes) and `sim_mission` (written when the dashboard's
// visible SIM run finishes). Their rows are per-run records, not aggregated
// experiments, so panels read them individually instead of collapsing them.
import type { BenchmarkResult } from '../types'

const MISSION_RUN_HARNESSES = new Set(['live_mission', 'sim_mission'])

/** True when the harness names one executed mission rather than a batch run. */
export function isMissionRun(harness: string): boolean {
  return MISSION_RUN_HARNESSES.has(harness)
}

function ranAtMs(row: BenchmarkResult): number {
  const parsed = Date.parse(row.ran_at)
  return Number.isNaN(parsed) ? -Infinity : parsed
}

/** The newest mission capture that actually carries a per-cart breakdown. */
export function latestMissionRow(rows: BenchmarkResult[]): BenchmarkResult | null {
  let newest: BenchmarkResult | null = null
  for (const row of rows) {
    if (!isMissionRun(row.harness)) continue
    if (!row.per_robot || row.per_robot.length === 0) continue
    if (newest === null || ranAtMs(row) >= ranAtMs(newest)) newest = row
  }
  return newest
}

/** Short mission name: `sim-2698204157` or `#336b2f67` for live captures. */
export function missionLabel(row: BenchmarkResult): string {
  if (row.harness === 'sim_mission') return row.experiment_id
  return `#${row.experiment_id.replace(/^live_/, '').slice(0, 8)}`
}
