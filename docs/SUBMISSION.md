# AFI submission package

## Submission description

**Autonomous Fleet Intelligence** coordinates ten simulated mobile robots through a smart factory. A deterministic route planner assigns packages to nearby available robots, reserves a shared corridor, and drives pickup and delivery through cardinal aisles around racks, machines and storage pallets. Twenty package records persist from the floor to a storage slot. The planner detours around a dynamic pallet, or waits with the cargo when no route exists.

A QNX 8.0 process in QEMU independently evaluates the fleet at 20 Hz. A native timer pulse drives the decision thread. Each cycle checks robot separation, telemetry freshness, battery, and each reported robot position against a compiled-in keep-out map of the fixed racks, machines and storage pallets. A UDP worker validates incoming frames, and a separate guard issues a fallback STOP if the supervisor exits. The host simulator enforces the returned command and its lease. A React and Three.js console shows the digital twin, missions, inventory, QNX safety transitions and performance from recorded telemetry. Guided scenarios show deliveries, corridor traffic, a proximity stop, a dynamic obstacle, a blocked aisle, a planner fault stopped by the QNX keep-out, a telemetry blackout, guard intervention and recovery.

## Phase 0 audit and implementation scope

| Area | Verified design |
| --- | --- |
| Motion and routing | The current checkout already has planar differential-drive kinematics. `host/warehouse.py` stores pose, heading, mission, and waypoints. It computes cardinal A* routes on a rack-clearance graph shared with the dashboard. Linear and angular requests are both subject to the applied safety command. |
| Missions and inventory | Nearest reachable assignment, seeded floor pickups, verified unload, storage bays, and a central intersection reservation were already present. A waiter now has a 40-second budget for active reservation waits. On expiration its mission fails and it remains parked while the owner keeps its reservation. |
| Supervisor | `target/src/live/supervisor.c` runs the native pulse loop with a separate POSIX UDP worker. `fleet_core.c` evaluates planar robot separation, and `fleet_keepout()` checks reported positions against the fixed map in `fleet_map.c` (half-speed limit below 0.50 m, STOP below 0.38 m). Dynamic obstacles remain host planning. |
| Wire and failure handling | Both coordinates are transmitted in signed millimeters. The decoder validates framing and CRC. The receiver checks session and sequence. QNX has a state watchdog; the host has a command lease. The guard has an independent STOP socket. The operator E-stop latch survives worker restart. |
| Policy | The current tree uses deterministic A*. No compatible learned checkpoint, evaluation artifact, or live inference path was found. |
| Dashboard | One local Python server delivers actual mission and safety telemetry to the React and Three.js console (`host/web`, built with `make web`), with the earlier Canvas page kept at `/legacy`. Live, replay, paused, and disconnected states are labeled. The recorded QNX benchmark panel distinguishes idle and CPU-load captures. |
| Verification and evidence | The baseline full QNX walkthrough passed. The new tests cover pure Y-axis proximity, signed X/Y wire decoding, and reservation timeout. The benchmark harness records real Linux and QNX replay cases separately from the live fulfillment capture. |

The existing host planner, wire protocol, QNX supervisor, and browser renderer are reused. The remaining integration work in this brief centered on targeted tests, a bounded planner timeout, reproducible benchmark runs, and packaging evidence. QNX safety thresholds, timing settings, operator authorization, and command semantics use the existing configuration. AArch64 runtime, physical-robot certification, and timing of malformed-frame rejection are outside the measurements reported here.

## Evidence and recording

- [Build and run](BUILD_AND_RUN.md) specifies the QNX 8.0 SDK, compiler variants and QEMU setup.
- [QNX-specific implementation](QNX_EVIDENCE.md) identifies the source files and native APIs.
- [Results](RESULTS.md) links raw captures, summaries and run metadata.
- [Presentation script](AFI_DEMO.md#three-minute-presentation) covers fulfillment, coordinated traffic, STOP, independent fallback and recovery in under three minutes.

## Devpost handoff

Select **Robotics & Medical**. The deadline is **December 15, 2026 at 22:00 Addis Ababa time**. The submission needs an open-source public repository, target and toolchain instructions, a project description, and a public YouTube demo shorter than three minutes. Existing Robotics & Medical projects are eligible if they were significantly updated during the submission window. The separate Open-Source Contribution & Ports category requires a new repository for the porting work. [Official Devpost rules](https://qnx.devpost.com/rules)

**Publication and submission remain pending.** The local evidence, demonstration script and proposed entry description are ready for review.
