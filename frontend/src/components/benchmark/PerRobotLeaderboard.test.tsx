import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PerRobotLeaderboard } from './PerRobotLeaderboard'
import { latestMissionRow } from '../../data/missionRuns'
import { api } from '../../services/api'
import type { BenchmarkResult } from '../../types'

vi.mock('../../services/api', () => ({ api: { listBenchmarks: vi.fn() } }))

const listBenchmarks = vi.mocked(api.listBenchmarks)

afterEach(cleanup)
beforeEach(() => {
  listBenchmarks.mockReset()
})

function row(overrides: Partial<BenchmarkResult> = {}): BenchmarkResult {
  return {
    experiment_id: 'live_aaaabbbb-1111-2222-3333-444455556666',
    policy: 'nearest',
    scenario_id: 'warehouse_v1',
    harness: 'live_mission',
    robot_count: 5,
    n_runs: 1,
    seed_range: [42, 42],
    mean_popw_score: 84.6,
    std_popw_score: 0.0,
    mean_success_rate: 1.0,
    std_success_rate: 0.0,
    mean_collision_count: 3.0,
    std_collision_count: 0.0,
    mean_completion_time_s: 39.4,
    std_completion_time_s: 0.0,
    status: 'COMPLETE',
    skip_reason: '',
    ran_at: '2026-11-06T09:00:00Z',
    git_commit: 'e014648c',
    source: 'live_missions/live_aaaabbbb',
    per_robot: [
      { robot_id: 'robot_0', tasks_completed: 1, tasks_assigned: 1, battery_pct: 0.5, final_nav_state: 'idle' },
    ],
    ...overrides,
  }
}

describe('latestMissionRow', () => {
  it('picks the newest capture by run time, not the last row in score order', () => {
    const older = row({ mean_popw_score: 96.5, ran_at: '2026-11-06T08:00:00Z' })
    const newer = row({ mean_popw_score: 84.6, ran_at: '2026-11-06T10:00:00Z' })

    // The API returns rows sorted by score, highest first.
    expect(latestMissionRow([older, newer])?.mean_popw_score).toBe(84.6)
    expect(latestMissionRow([newer, older])?.mean_popw_score).toBe(84.6)
  })

  it('counts a SIM run as a mission capture and skips rows with no breakdown', () => {
    const batch = row({ harness: 'FleetEnv', experiment_id: 'fleet_env_unified' })
    const bare = row({ experiment_id: 'live_ccdd', per_robot: [] })
    const sim = row({
      harness: 'sim_mission',
      experiment_id: 'sim-2698204157',
      ran_at: '2026-11-06T10:30:00Z',
    })

    expect(latestMissionRow([batch, bare, sim])?.experiment_id).toBe('sim-2698204157')
    expect(latestMissionRow([batch, bare])).toBeNull()
  })
})

describe('PerRobotLeaderboard', () => {
  it('renders the newest mission capture’s own per-cart rows', async () => {
    listBenchmarks.mockResolvedValue([
      row({
        policy: 'hungarian',
        experiment_id: 'live_99998888-7777-6666-5555-444433332222',
        ran_at: '2026-11-06T08:00:00Z',
        per_robot: [
          { robot_id: 'robot_0', tasks_completed: 4, tasks_assigned: 4, battery_pct: 0.31, final_nav_state: 'idle' },
        ],
      }),
      row({
        policy: 'cost_optimizer',
        experiment_id: 'sim-2698204157',
        harness: 'sim_mission',
        ran_at: '2026-11-06T10:30:00Z',
        per_robot: [
          { robot_id: 'robot_0', tasks_completed: 2, tasks_assigned: 2, battery_pct: 0.66, final_nav_state: 'idle' },
          { robot_id: 'robot_1', tasks_completed: 3, tasks_assigned: 3, battery_pct: 0.58, final_nav_state: 'delivering' },
        ],
      }),
    ])

    render(<PerRobotLeaderboard />)

    expect(
      await screen.findByText('cost_optimizer · mission sim-2698204157'),
    ).toBeInTheDocument()
    // Sorted by crates delivered within that run.
    expect(screen.getByText('robot_1')).toBeInTheDocument()
    expect(screen.getByText('3/3')).toBeInTheDocument()
    expect(screen.getByText('2/2')).toBeInTheDocument()
    expect(screen.getByText('58%')).toBeInTheDocument()
    expect(screen.getByText('delivering')).toBeInTheDocument()
    // The older mission's roster is not rendered.
    expect(screen.queryByText('4/4')).toBeNull()
  })

  it('stays hidden when no mission has a per-cart breakdown', async () => {
    listBenchmarks.mockResolvedValue([row({ harness: 'FleetEnv', per_robot: [] })])

    const { container } = render(<PerRobotLeaderboard />)
    // Flush the resolved fetch before asserting the panel stayed hidden.
    await act(async () => {})

    expect(listBenchmarks).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[aria-label="Per-robot leaderboard"]')).toBeNull()
  })
})
