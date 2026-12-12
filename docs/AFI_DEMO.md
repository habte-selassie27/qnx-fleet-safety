# AFI command center and three-minute demonstration

## Launch

With the local QNX 8.0 VM running, build the console once (Node.js 22.18 or later) and launch the dashboard from the repository root.

```sh
make web            # npm ci + production build into host/web/dist
make qnx-gui-demo
```

Open [the local dashboard](http://127.0.0.1:8765), choose **Fulfillment and safety walkthrough**, keep **Guided** on, and click **Start**. The camera starts in perspective; Isometric, Overhead, Follow robot, Cinematic, Reset and Fullscreen stay available live and in replay. Without `host/web/dist` the dashboard serves the dependency-free legacy page instead; with it, the legacy page remains at `/legacy`. On a weak GPU, open `/?render=low` to drop shadows, multisampling and the reflection environment.

## Capability matrix

The baseline classifications are **1** for implemented, **2** for available data without the proposed view, **3** for a small integration, **4** for substantial new development, and **5** for unavailable sources in this checkout.

| Capability | Baseline class | Delivery |
| --- | --- | --- |
| Fleet positions, robot selection, QNX commands, operator controls | 1 | Existing simulator and command lifecycle shared across the four dashboard sections |
| Industrial factory, AMR appearance, perspective, orthographic views and framing | 3 | Three.js scene built from the simulator layout: racks, production, assembly and stock cells, storage plinths, lanes, docks, fence on the planner boundary. Decorative building scenery lies outside that boundary. Robots have wheels driven by displayed displacement, lidar housing, lights and a QNX status strip. |
| Requested paths, executed trails, headings, velocity and proximity layers | 2–3 | Requested paths follow cardinal warehouse waypoints. Trails use captured positions and break at scenario resets. Warning and stop rings come from QNX configuration. |
| Fulfillment and traffic coordination | 3 | Twenty FIFO orders, nearest reachable assignment, a shared-corridor reservation held only while a courier is entering, inside or leaving the corridor, and verified pickup and unloading before delivery counts. |
| Policy, observation, safety gate and execution inspector | 2 | The selected robot's observed clearance, requested velocity, reported decision and applied velocity are shown together. Command expiry is a simulator lease decision. |
| Safety center, incident filtering and incident seeking | 2–3 | Filters by severity, event type, robot and time window (whole run, last 10 s, last 5 s). Live incident selection focuses the robot. Recorded incident selection seeks to the event and shows the captured request and applied response. |
| Guided demonstrations, playback and restart | 3 | Guidance follows recorded safety transitions. The live simulation has the existing pause and reset controls. Replay reads captured frames. |
| Fleet performance, safety transitions and scenario comparisons | 2–3 | Time-series plots, timing histograms, a chart window (whole run, last 10 s, last 5 s), and compact comparisons of completed runs in the current tab |
| Learned policy inference, RL training and evaluation analytics | 4–5 | No trained policy, reward traces, evaluation logs or checkpoints were found in the current workspace. The live host policy is deterministic. |
| Factory obstacles and replanning | 4 | The host graph and motion integration check facility footprints. In **Dynamic factory obstacle**, a simulated pallet invalidates R03’s original route while it carries M03. R03 follows a cardinal detour and stores M03. In **Blocked aisle, no detour**, no route exists: R03 waits with M03 on board, a scripted operator action clears the pallet after 6 s, and R03 replans and stores M03. The wait is bounded at 20 s, after which the order fails with the cargo retained. QNX independently supervises robot separation throughout; the dynamic pallet is host planning only. |
| QNX fixed-obstacle keep-out | 3 | The live supervisor checks every reported robot centre against a compiled-in map of racks, machines and storage pallets generated from the simulator: a half-speed limit below 0.50 m (docking at storage pallets passes through it and is shown as a speed limit), STOP below 0.38 m, not latched. **F · QNX keep-out, planner fault** drives R05 at a rack with host clearance disabled; QNX stops it and releases it after an operator reposition. It trusts reported positions and does not cover dynamic obstacles. |
| Persistent inventory | 3 | Twenty package records retain their IDs across reservation, pickup, and storage. The Inventory panel can focus a live or recorded package and shows the assigned storage slot and pickup and delivery timestamps. |

## Architecture and files

The console is a React 19 + TypeScript + Vite application in `host/web/`, served by
`host/fleet_dashboard.py` from `host/web/dist`. The Python dashboard, simulator and
QNX nodes stay authoritative; the browser only mirrors telemetry and never
plans, simulates or decides safety.

| File | Responsibility |
| --- | --- |
| `src/store.ts` | The single telemetry connection (incremental `/state` polling), replay cursor and local view state (Zustand) |
| `src/derive.ts` | Pure derivations over recorded frames: outcomes, mission groups, inventory conservation, trails, activity |
| `src/scene/Factory.tsx` | Factory geometry from the simulator layout; instanced racks, fence posts and scenery |
| `src/scene/Robot.tsx` | AMR model, pose interpolation in the render loop, and package meshes keyed by package ID |
| `src/scene/Overlays.tsx` | Routes, trails, waypoints, footprints, reservation, safety rings, nearest pair, obstacle replan |
| `src/scene/FactoryScene.tsx` | Lighting, camera modes and framing, layers menu, measured FPS |
| `src/panels/*.tsx` | Scenario bar and guide, fleet and inspector, missions and inventory, safety center, performance |

Dependencies: `react`, `react-dom`, `three`, `@react-three/fiber`, `@react-three/drei`,
`three-stdlib` (already required by drei; imported for wide lines), `zustand` and
`lucide-react`; build-only `vite`, `@vitejs/plugin-react`, `typescript`, `tailwindcss`
and `@tailwindcss/vite`. Charts are inline SVG and the factory is procedural, so there
are no chart libraries, downloaded HDRs, fonts or model files.

`/state` now carries `layout.obstacles` (the planner's `PHYSICAL_OBSTACLES`),
`layout.clearance`, `layout.corridor` and `layout.staging`. The **Static obstacle
footprints** layer draws exactly those rectangles inflated by the planner clearance.
`host/warehouse.py` defines factory footprints, cardinal aisles, physical clearance,
reservations and storage slots; there is no modeled manufacturing process or automatic
inventory dispatch.

Each new run saves raw telemetry, a log and a summary under `build/qemu-live/gui.*/`.

## Three-minute presentation

Guidance titles come from recorded transitions and mission events, not a script. The
proximity reposition in the walkthrough is a scripted simulated operator action.

| Time | What to show and say |
| --- | --- |
| 0:00–0:15 | Mission Control in perspective. The fenced robot cell, racks, production, assembly and stock cells come from the same layout the planner uses. The host plans routes; QNX 8.0 independently supervises every command. |
| 0:15–1:05 | Start **Fulfillment and safety walkthrough** with **Guided** on. Stage 2: one courier holds the shared corridor while the other waits (a host planning hold, not a QNX stop). Stage 3: the inspector shows requested versus applied motion at QNX COLLISION STOP. Stages 4–5: watchdog STOP, manual E-stop latch, guard restart, then fresh QNX commands and deliveries after recovery. |
| 1:05–1:50 | Start **B · Dynamic factory obstacle**. The guide switches to overhead and selects R03: a simulated pallet blocks its aisle while it carries M03; dashed red is the previous route, solid teal the host detour. Switch to **Follow robot** to watch M03 ride the cargo deck into slot S03-1. |
| 1:50–2:20 | Open **Inventory**: 20 package IDs, “Conservation verified”, occupancy per bay. Click M03 to focus it in the twin; scrub the timeline back to pickup and forward to storage. |
| 2:20–2:50 | Open **Safety center** (QNX transitions separate from host planning holds) and **Performance** (throughput, utilization, traffic wait, replans, recorded QNX timing as QEMU observations). Close on the run outcome: **Time limit reached** versus **All orders stored**. |

## Measurement notes

In the locally captured fulfillment walkthrough, QNX 8.0.0 x86_64 in QEMU
supervised all four directions. All ten robots delivered at least one package,
completing 18 of 20 orders, including 10 after recovery. The host observed the
proximity STOP at 0.61 m and the watchdog STOP about 150 ms after telemetry
interruption in this QEMU run. The raw capture, metadata, summary and recovery
screenshot are linked in [Results](RESULTS.md#live-fulfillment-walkthrough).

The host route histogram measures the deterministic request computation on Linux. UDP turnaround includes QEMU transport and host polling. The separation plot and fixed proximity limits are distinct from the simulated contact count, which uses the closer contact threshold. Safety-transition counts include recorded state changes and independent guard events, rather than converting frame count into incident count.

For the earlier dashboard baseline, Chrome 158 headless with GPU acceleration disabled replayed captured QNX telemetry. The browser sampled 120 consecutive animation frame intervals per viewport.

| Viewport | Mean frame cadence | p95 frame interval |
| --- | --- | --- |
| 1920 × 1080 | 60.0 fps | 16.7 ms |
| 1440 × 900 | 60.0 fps | 16.7 ms |
| 1366 × 768 | 60.0 fps | 16.8 ms |

The local rendering measurements are in `build/afi-review/replay-rendering.json`. These measurements describe browser replay on this host. The QNX scheduling benchmark captures are documented separately in [Results](RESULTS.md).

## Factory obstacle capture

In the QNX 8.0.0 x86-64 obstacle run with seed `3092102398`, R03 picked up
M03 at 2.05 s. The host inserted the pallet at 4.20 s and replaced the
blocked direct segment with three waypoints. R03 stored M03 in slot S03-1
at 8.90 s while the pallet remained in place. The 42-second run stored
17 of 20 packages and recorded zero simulated contact episodes. A check
of the 840 recorded frames found 20 unique package IDs per frame and no
recorded robot motion segments inside the configured obstacle clearance.

[Summary](evidence/factory-obstacle/summary.json) ·
[Raw telemetry](evidence/factory-obstacle/telemetry.jsonl.gz) ·
[QNX run log](evidence/factory-obstacle/run.log) ·
[Detour screenshot](evidence/factory-obstacle/detour.png) ·
[Storage screenshot](evidence/factory-obstacle/stored.png)

The obstacle is injected into the simulator's map at one configured aisle.
The host computes a detour on the waypoint graph. QNX continues checking
robot separation, telemetry freshness, the fixed keep-out map and the existing
safety inputs. The injected pallet is not in the QNX map.

The updated five-stage browser run on QNX 8.0.0 stored 18 of 20 packages,
including 10 after recovery, with zero simulated contact episodes. The local
capture is `build/qemu-live/gui.im0h0vfz/`. Chrome viewport checks passed at
1920 × 1080, 1440 × 900, and 1366 × 768. The updated dashboard measured 60
animation frames per second over a two-second replay sample at 1366 × 768 in
headless Chrome with GPU acceleration disabled.

## React digital-twin capture

All runs below used the React console on this host against QNX 8.0.0 x86_64 in QEMU,
with the narrowed corridor reservation.

| Run | Outcome | Stored | Contacts | Notes |
| --- | --- | --- | --- | --- |
| [Dynamic factory obstacle](evidence/digital-twin/qnx-obstacle-run/summary.json) | TIME_LIMIT | 18 / 20 | 0 | One replan around the simulated pallet; package stored after the detour |
| [Blocked aisle, no detour](evidence/digital-twin/qnx-blocked-run/summary.json) | TIME_LIMIT | 19 / 20 | 0 | No route at 4.45 s; R03 held M03 for 6.0 s until the scripted operator clear, then replanned and stored it ([waiting](evidence/digital-twin/blocked-waiting-1440x900.jpg), [cleared](evidence/digital-twin/blocked-cleared-stored-1440x900.jpg)) |
| [Fulfillment and safety walkthrough](evidence/digital-twin/qnx-walkthrough-run/summary.json) | TIME_LIMIT | 18 / 20 | 0 | Proximity STOP at 0.64 m; 10 deliveries after recovery |

Screenshots: [perspective](evidence/digital-twin/after-perspective-1920x1080.jpg) ·
[obstacle replan](evidence/digital-twin/after-obstacle-overhead-1920x1080.jpg) ·
[stored inventory](evidence/digital-twin/after-stored-overhead-1920x1080.jpg) ·
[follow camera](evidence/digital-twin/after-follow-1440x900.jpg) ·
[inventory](evidence/digital-twin/after-inventory-1440x900.jpg) ·
[safety center](evidence/digital-twin/after-safety-1440x900.jpg) ·
[performance](evidence/digital-twin/after-performance-1440x900.jpg) ·
[1366 × 768](evidence/digital-twin/after-mission-1366x768.jpg) ·
[walkthrough traffic](evidence/digital-twin/after-walkthrough-traffic-1440x900.jpg) ·
[walkthrough recovery](evidence/digital-twin/after-walkthrough-recovery-1440x900.jpg).
The previous Canvas renderer is shown in [the earlier obstacle capture](evidence/factory-obstacle/stored.png).

Rendering was measured in headed Chrome with the GPU enabled (AMD Renoir integrated
graphics through ANGLE/OpenGL) over 300 consecutive animation frames during replay
playback of a QNX capture ([data](evidence/digital-twin/rendering.json)):

| Viewport | Perspective | Overhead | Follow |
| --- | --- | --- | --- |
| 1920 × 1080 | 54.2 fps · p95 33.3 ms | 59.0 fps · p95 16.8 ms | 60.0 fps · p95 16.7 ms |
| 1440 × 900 | 60.0 fps · p95 16.7 ms | 60.0 fps · p95 16.7 ms | 60.0 fps · p95 16.7 ms |
| 1366 × 768 | 60.0 fps · p95 16.8 ms | 60.0 fps · p95 16.7 ms | 60.0 fps · p95 16.7 ms |

The desktop was shared with other workloads; passes under heavier load (load average
15–17) measured as low as 5–40 fps. The scene uses about 590 draw calls including the
shadow pass. Wide lines keep their material for their lifetime because rebuilding drei
`Line` materials on every telemetry update recompiled shaders continuously.
