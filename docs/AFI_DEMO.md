# AFI command center and three-minute demonstration

## Launch

With the local QNX 8.0 VM running, launch the dashboard from the repository root.

```sh
make qnx-gui-demo
```

Open [the local dashboard](http://127.0.0.1:8765), choose **Fulfillment and safety walkthrough**, enable **Guided**, and click **Start demo**. The camera starts in perspective. Isometric, overhead, follow, fullscreen, and the scene layers remain available in standby, during the live run, and in replay. The fleet and inspector panel can be collapsed.

## Capability matrix

The baseline classifications are **1** for implemented, **2** for available data without the proposed view, **3** for a small integration, **4** for substantial new development, and **5** for unavailable sources in this checkout.

| Capability | Baseline class | Delivery |
| --- | --- | --- |
| Fleet positions, robot selection, QNX commands, operator controls | 1 | Existing simulator and command lifecycle shared across the four dashboard sections |
| Industrial warehouse, AMR appearance, perspective, orthographic views and framing | 3 | Procedural concrete, marked docks, shelving, cargo, cutaway walls and chassis detail in the existing Canvas renderer |
| Requested paths, executed trails, headings, velocity and proximity layers | 2–3 | Requested paths follow cardinal warehouse waypoints. Trails use captured positions and break at scenario resets. Warning and stop rings come from QNX configuration. |
| Fulfillment and traffic coordination | 3 | Twenty FIFO orders, nearest reachable assignment, a central intersection reservation, and verified pickup and unloading before delivery counts. |
| Policy, observation, safety gate and execution inspector | 2 | The selected robot's observed clearance, requested velocity, reported decision and applied velocity are shown together. Command expiry is a simulator lease decision. |
| Safety center, incident filtering and incident seeking | 2–3 | Live incident selection focuses the robot. Recorded incident selection seeks to the event and shows the captured request and applied response. |
| Guided demonstrations, playback and restart | 3 | Guidance follows recorded safety transitions. The live simulation has the existing pause and reset controls. Replay reads captured frames. |
| Fleet performance, safety transitions and scenario comparisons | 2–3 | Time-series plots, timing histograms, inspection by time window, and compact comparisons of completed runs in the current tab |
| Learned policy inference, RL training and evaluation analytics | 4–5 | No trained policy, reward traces, evaluation logs or checkpoints were found in the current workspace. The live host policy is deterministic. |
| Factory obstacles and replanning | 4 | The host graph and motion integration check facility footprints. In **Dynamic factory obstacle**, a simulated pallet invalidates R03’s original route while it carries M03. R03 follows a cardinal detour and stores M03. QNX independently supervises robot separation throughout. |
| Persistent inventory | 3 | Twenty package records retain their IDs across reservation, pickup, and storage. The Inventory panel can focus a live or recorded package and shows the assigned storage slot and pickup and delivery timestamps. |

## Architecture and files

`host/fleet_dashboard.html` provides the layout. The stylesheet, Canvas scene,
dashboard state, and Inventory panel live in `fleet_dashboard.css`,
`fleet_dashboard.mjs`, and `fleet_inventory.mjs`. The application uses one
HTTP telemetry feed. The simulator owns all package and robot state. The
browser interpolates robot poses and renders live and replay frames. There
are no new package or asset dependencies.

`host/warehouse.py` defines factory footprints, cardinal aisles, physical
clearance, reservations, and occupied storage slots. `host/fleet_sim.py`
records warehouse and safety data. The existing QNX supervisor consumes
robot pose and telemetry fields. Fixed scene geometry comes from the same
layout used by the host planner. There is no modeled manufacturing process
or automatic inventory dispatch in this demo.

Each new run saves raw telemetry, a log, and a summary under
`build/qemu-live/gui.*/`. Browser screenshots and frame cadence from the factory
review are under `build/factory-review/`.

## Three-minute presentation

The guided bar follows the QNX capture as the run progresses. Fulfillment starts
with assigned orders. The intersection coordinator lets one robot enter while
the other waits. The simulator then submits a controlled proximity conflict,
interrupts telemetry after the stop, and uses the existing E-stop and guard
sequence. Recovery requires fresh QNX commands with the E-stop released and a
subsequent verified delivery. The reposition in the proximity case is a
scripted simulated operator action.

| Time | What to show and say |
| --- | --- |
| 0:00–0:15 | Open Mission Control. Show the loading docks, factory obstacles, and ten vehicles. Explain that the host plans routes and QNX independently supervises safety commands. |
| 0:15–1:05 | Start the guided **Fulfillment and safety walkthrough**. Show the traffic reservation, requested versus applied motion at collision STOP, and the watchdog and guard events. End on fresh commands and deliveries after recovery. |
| 1:05–1:55 | Start **Dynamic factory obstacle**. The red dashed line is R03’s original route and the teal line is the measured event’s alternative route. Keep the obstruction in view while R03 finishes storing its original package, M03. |
| 1:55–2:25 | Open **Inventory**, select M03, and point out its occupied slot. Scrub back to pickup and forward to storage. Read the order count and the run’s actual outcome. |
| 2:25–2:50 | Show the Safety Center and recorded QNX timing. Explain that replay measurements were collected in QEMU and distinguish them from host planning and packet turnaround. |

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
robot separation, telemetry freshness, and the existing safety inputs.

The updated five-stage browser run on QNX 8.0.0 stored 18 of 20 packages,
including 10 after recovery, with zero simulated contact episodes. The local
capture is `build/qemu-live/gui.im0h0vfz/`. Chrome viewport checks passed at
1920 × 1080, 1440 × 900, and 1366 × 768. The updated dashboard measured 60
animation frames per second over a two-second replay sample at 1366 × 768 in
headless Chrome with GPU acceleration disabled.
