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
| Charging behavior, mapped restricted areas and warehouse obstacle physics | 4–5 | The host checks rack clearance for every aisle. QNX supervises planar robot separation. Charging, pedestrian simulation and dynamic obstacle perception are outside this model. |

## Architecture and files

`host/fleet_dashboard.html` still owns the Canvas renderer, dashboard state, and UI. It uses one HTTP telemetry feed for the warehouse, inspector, safety center, and analytics. Static projected floor material and geometry are cached when the camera is stable. View interpolation and historical replay operate on display copies.

`host/warehouse.py` defines aisles, racks, stations, motion, intersection reservation, and package handling. `host/fleet_sim.py` captures both axes, requested and applied motion, mission state, and safety telemetry. The QNX supervisor, wire format, stop thresholds and actuator behavior use the existing implementation. Run data, summaries and metadata remain under `build/qemu-live/gui.*/`. There are no new package or asset dependencies.

`docs/BUILD_AND_RUN.md` describes the launch and timing definitions. Local review screenshots and browser timing measurements are saved under `build/afi-review/`.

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
| 0:00–0:25 | Open the warehouse in standby. Select Robot 03 and point out the package, pickup station, dispatch destination, and decision pipeline. “The host requests movement. The independent QNX supervisor decides which requests are safe to apply.” |
| 0:25–0:55 | Enable **Guided** and start the full walkthrough. Point out the loaded robots and delivered count, then show R01's intersection reservation while R02 waits and QNX still reports OK. |
| 0:55–1:30 | Show the proximity STOP and compare requested to applied movement. Follow the guide through the telemetry blackout, watchdog, E-stop, guard fallback, and a verified delivery after recovery. |
| 1:30–2:05 | In the safety center select the collision stop, watchdog, or guard event. The finished capture jumps to the event. Compare the request, QNX decision or fallback, and applied motion at that timestamp. |
| 2:05–2:35 | Show the closest-separation chart and its configured limits. Switch to the UDP turnaround histogram. Explain that the host measures communication through the VM, while the QNX timing benchmark is separate. |
| 2:35–2:50 | Open the mission history and replay a delivery or the collision intervention. Conclude with the observed behavior of the simulated fleet and the independent QNX safety layer. |

## Measurement notes

In the locally captured fulfillment walkthrough, QNX 8.0.0 x86_64 in QEMU
supervised all four directions. All ten robots delivered at least one package,
completing 18 of 20 orders, including 10 after recovery. The host observed the
proximity STOP at 0.61 m and the watchdog STOP about 150 ms after telemetry
interruption in this QEMU run. The raw capture, metadata, summary and recovery
screenshot are linked in [Results](RESULTS.md#live-fulfillment-walkthrough).

The host route histogram measures the deterministic request computation on Linux. UDP turnaround includes QEMU transport and host polling. The separation plot and fixed proximity limits are distinct from the simulated contact count, which uses the closer contact threshold. Safety-transition counts include recorded state changes and independent guard events, rather than converting frame count into incident count.

Chrome 158 headless with GPU acceleration disabled replayed captured QNX telemetry. The browser sampled 120 consecutive animation frame intervals per viewport.

| Viewport | Mean frame cadence | p95 frame interval |
| --- | --- | --- |
| 1920 × 1080 | 60.0 fps | 16.7 ms |
| 1440 × 900 | 60.0 fps | 16.7 ms |
| 1366 × 768 | 60.0 fps | 16.8 ms |

The local rendering measurements are in `build/afi-review/replay-rendering.json`. These measurements describe browser replay on this host. The QNX scheduling benchmark captures are documented separately in [Results](RESULTS.md).
