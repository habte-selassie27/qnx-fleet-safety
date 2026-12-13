# Autonomous Fleet Intelligence (AFI)

**A warehouse robotics simulator with an independent safety supervisor running on QNX 8.0.**

The software that plans robot routes should never be the software that decides whether they may move. AFI keeps the two apart.

Ten simulated mobile robots pick up packages, share aisles, and deliver to numbered storage slots. A Linux host plans routes and simulates motion. A separate C supervisor on QNX evaluates the fleet at 20 Hz and returns **OK**, **SLOW**, or **STOP**. The React and Three.js console shows what the planner requested, what QNX allowed, and how the robot moved.

[**Try the browser replay**](https://habte-selassie27.github.io/qnx-fleet-safety/) · [**Watch the demo**](https://youtu.be/Pyp77mDCrlQ) · [**Build and run**](docs/BUILD_AND_RUN.md)

![AFI operations console showing the 3D warehouse, robot fleet, and agent inspector](docs/evidence/digital-twin/after-perspective-1920x1080.jpg)

The hosted console plays recorded QNX runs and needs no local setup. Use the live setup below to start scenarios on your own QNX guest. [Replay captures](docs/evidence/replay)

## Quick start on Linux

Install Git, GNU Make, a C11 compiler, and Python 3.10+, then run:

```sh
git clone https://github.com/habte-selassie27/qnx-fleet-safety.git
cd qnx-fleet-safety
make test
```

The tests run on Linux without the QNX SDK. For the live supervisor, follow the [QNX setup guide](docs/BUILD_AND_RUN.md#qnx-80-on-qemu-x86_64).

## What to try

| Scenario | What to look for |
| --- | --- |
| **Fulfillment and safety walkthrough** | Follow an order from pickup to storage. Watch one robot wait for the shared corridor, then compare requested and applied motion during a proximity stop. The walkthrough also exercises telemetry loss, the E-stop latch, guard fallback, and recovery. |
| **Dynamic factory obstacle** | The host planner routes R03 around a pallet that blocks its aisle. R03 delivers the original package, M03. |
| **Blocked aisle, no detour** | R03 holds position with M03 on board. A scripted operator clears the aisle, then R03 replans and delivers. |
| **QNX keep-out, planner fault** | The simulator bypasses host clearance for one robot. QNX applies its own speed limit and STOP against a fixed obstacle. A simulated operator repositions the robot to let it recover. |

Select a robot to inspect its mission, cargo, and commands. In **Inventory**, select a package to find its current location. The timeline lets you inspect the same package before pickup, on the robot, and in storage.

## Gallery

Screenshots come from the three recorded QNX 8.0 runs in [docs/evidence/replay](docs/evidence/replay), played back in the console. The charts use [docs/evidence/keepout](docs/evidence/keepout/summary.json) and the [timing report](docs/RESULTS.md). Timings are QEMU observations. Select an image to open the original file.

**1. Ten robots, one QNX safety supervisor**

<a href="docs/gallery/01-overview.jpg"><img src="docs/gallery/01-overview.jpg" alt="Ten robots, one QNX safety supervisor" width="100%"></a>

**2. Architecture: planning and safety are separate**

<a href="docs/gallery/02-architecture.jpg"><img src="docs/gallery/02-architecture.jpg" alt="Architecture: planning and safety are separate" width="100%"></a>

**3. Proximity STOP at 0.64 m**

<a href="docs/gallery/03-proximity-stop.jpg"><img src="docs/gallery/03-proximity-stop.jpg" alt="Proximity STOP at 0.64 m" width="100%"></a>

**4. Keep-out STOP at a fixed obstacle**

<a href="docs/gallery/04-keepout-stop.jpg"><img src="docs/gallery/04-keepout-stop.jpg" alt="Keep-out STOP at a fixed obstacle" width="100%"></a>

**5. Keep-out: 20 of 21 fault runs stopped clear**

<a href="docs/gallery/05-keepout-results.jpg"><img src="docs/gallery/05-keepout-results.jpg" alt="Keep-out: 20 of 21 fault runs stopped clear" width="100%"></a>

**6. Telemetry blackout: watchdog STOP**

<a href="docs/gallery/06-watchdog.jpg"><img src="docs/gallery/06-watchdog.jpg" alt="Telemetry blackout: watchdog STOP" width="100%"></a>

**7. Independent guard STOP**

<a href="docs/gallery/07-guard.jpg"><img src="docs/gallery/07-guard.jpg" alt="Independent guard STOP" width="100%"></a>

**8. E-stop stays latched after restart**

<a href="docs/gallery/08-estop-latch.jpg"><img src="docs/gallery/08-estop-latch.jpg" alt="E-stop stays latched after restart" width="100%"></a>

**9. Recovery: 18 of 20 orders, 0 contacts**

<a href="docs/gallery/09-recovery.jpg"><img src="docs/gallery/09-recovery.jpg" alt="Recovery: 18 of 20 orders, 0 contacts" width="100%"></a>

**10. Blocked aisle: planner holds with cargo**

<a href="docs/gallery/10-blocked-aisle.jpg"><img src="docs/gallery/10-blocked-aisle.jpg" alt="Blocked aisle: planner holds with cargo" width="100%"></a>

**11. Obstacle cleared, route restored**

<a href="docs/gallery/11-detour.jpg"><img src="docs/gallery/11-detour.jpg" alt="Obstacle cleared, route restored" width="100%"></a>

**12. Inventory from floor to storage slot**

<a href="docs/gallery/12-inventory.jpg"><img src="docs/gallery/12-inventory.jpg" alt="Inventory from floor to storage slot" width="100%"></a>

**13. Warehouse mission board**

<a href="docs/gallery/13-missions.jpg"><img src="docs/gallery/13-missions.jpg" alt="Warehouse mission board" width="100%"></a>

**14. Performance and recorded QNX timing**

<a href="docs/gallery/14-performance.jpg"><img src="docs/gallery/14-performance.jpg" alt="Performance and recorded QNX timing" width="100%"></a>

**15. Recorded results on QNX 8.0**

<a href="docs/gallery/15-results.jpg"><img src="docs/gallery/15-results.jpg" alt="Recorded results on QNX 8.0" width="100%"></a>

## System design and architecture

```mermaid
%%{init: {"theme": "base", "flowchart": {"nodeSpacing": 30, "rankSpacing": 50, "wrappingWidth": 260}, "themeVariables": {"fontSize": "18px", "primaryColor": "#1e293b", "primaryTextColor": "#ffffff", "primaryBorderColor": "#60a5fa", "lineColor": "#3b82f6", "clusterBkg": "#e2e8f0", "clusterBorder": "#475569", "titleColor": "#0f172a", "edgeLabelBackground": "#0f172a"}}}%%
flowchart TB
    browser["Browser console<br/>React and Three.js"]

    subgraph host["Linux host"]
        direction TB
        dashboard["Python dashboard server"]
        sim["Fleet simulator<br/>planning, motion, inventory"]
        capture["Recorded telemetry<br/>JSONL"]
        dashboard -->|scenario controls| sim
        sim -->|frames| capture
        capture -->|read| dashboard
    end

    subgraph guest["QNX 8.0 guest in QEMU"]
        direction TB
        worker["UDP worker<br/>validation and I/O"]
        supervisor["Safety decision loop<br/>20 Hz"]
        timer["Native QNX timer pulse"]
        guard["Independent guard process"]
        worker <-->|snapshot, E-stop, decision| supervisor
        timer -->|every 50 ms| supervisor
        guard -->|monitors and restarts| supervisor
    end

    guest ~~~ host
    host ~~~ browser
    dashboard <-->|"GET /state, POST /control/action"| browser
    worker <-->|"UDP telemetry ⇄ OK, SLOW, STOP"| sim
    guard -.->|independent UDP STOP| sim

    classDef qnx fill:#14532d,stroke:#4ade80,color:#ffffff
    classDef stop fill:#7f1d1d,stroke:#f87171,color:#ffffff
    class worker,supervisor,timer qnx
    class guard stop
```

| Component | Responsibility |
| --- | --- |
| [Linux planner](host/warehouse.py) and [simulator](host/fleet_sim.py) | Assign orders, plan cardinal A* routes, reserve shared space, and check dynamic obstacles. The host owns the simulated positions, package identities, and storage occupancy. |
| [QNX supervisor](target/src/live/supervisor.c) | Evaluates robot separation, telemetry freshness, battery, and fixed obstacles. Native timer pulses schedule the decision thread on a 50 ms period. A separate worker handles UDP, reads the E-stop file, and logs transitions. |
| [QNX guard](target/src/live/guard.c) | Monitors the supervisor process, can send a fallback STOP through a separate UDP path, and restarts the supervisor after failure. |
| [Dashboard server](host/fleet_dashboard.py) and [operations console](host/web) | The server starts scenarios and reads their captures. The browser renders the warehouse, decision pipeline, and timelines from those frames. |

### From route request to applied motion

1. The host publishes each robot's position, motion flag, and battery level in a UDP frame. The QNX worker validates the frame and checks the session and sequence before handing the snapshot to the decision loop. Rejected frames leave the watchdog's freshness unchanged.
2. The next timer pulse triggers the safety checks. The fixed keep-out check uses reported robot positions and a compiled map generated from the simulator layout. A regression test checks that the two maps agree. The loop combines the checks with **STOP** taking precedence over **SLOW** and **OK**.
3. The worker returns one safety decision per robot. The simulator applies it to the planner's requested translation and rotation. Motion authorization expires 150 ms after the matching telemetry frame was sent. An independent guard STOP revokes it immediately, and the file-based E-stop persists across supervisor restarts.
4. The simulator records the requested motion, QNX decision, applied motion, and mission state together. The live dashboard reads these frames as they arrive. The hosted replay serves bundled copies of recorded frames and runs entirely in the browser.

[QNX implementation and evidence](docs/QNX_EVIDENCE.md) · [Wire format and command lease](docs/PROTOCOL.md) · [Replay export](host/export_replays.py)

## Run it live on QNX 8.0

Use an x86-64 Linux host with GNU Make, Python 3.10+, QEMU, OpenSSH, and a licensed QNX SDP 8.0 installation with the x86-64 target packages and `mkqnximage`. Follow the [headless QEMU setup](docs/BUILD_AND_RUN.md#live-simulation-and-failure-test) to create and boot the local guest and verify its SSH host key.

From Bash in the repository root, with the guest running:

```bash
source ~/qnx800/qnxsdp-env.sh
make target
make qnx-live-demo
make qnx-gui-demo
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765), select **Fulfillment and safety walkthrough**, enable **Guided**, and click **Start**. The dashboard stays open between runs. Press **Ctrl+C** to stop it. The committed frontend build runs without Node.js.

### Run the Linux demos

```sh
make demo
make live-demo LIVE_ARGS=--verify
```

These commands use GNU Make, a C11 compiler, and Python 3.10+. For frontend changes, use Node.js 22.18+ and run `make web-test` and `make web`. To cross-build the C targets for x86-64 and AArch64, run `make target ARCH=all` with the QNX SDK loaded. Runtime evidence is from the x86-64 QEMU guest.

## Measured results

| QNX 8.0 in QEMU | Recorded result |
| --- | --- |
| [Guided safety walkthrough](docs/evidence/replay/full/summary.json) | **18 of 20 orders stored**, including **10 after recovery**, with zero simulated contacts in this run. |
| [Dynamic obstacle detour](docs/evidence/factory-obstacle/summary.json) | R03 replanned and stored M03. The fleet stored 17 of 20 orders with zero simulated contacts. |
| [Full-speed fixed-obstacle tests](docs/evidence/keepout/summary.json) | **8 of 8** unloaded guest runs and **12 of 13** guest runs with CPU load stayed clear of simulated contact. The loaded failure reached **0.296 m**, inside the **0.31 m** head-on contact boundary. |
| [Same loaded tests, supervisor at SCHED_FIFO 50](docs/evidence/keepout-fifo50/summary.json) | **12 of 13** stayed clear again. R05 now stopped at 0.377 m, but R01 reached **0.297 m**. Raising only the decision loop's priority did not change the outcome. |
| [Loaded timer replay](docs/RESULTS.md#loaded-replay-with-sched_fifo-priority) | With two load workers, p99 period jitter was **259–514 µs at SCHED_FIFO 50** against 4.5–12.3 ms at the default priority, over three runs each. One run at each priority had a single gap over 100 ms; the cause is unconfirmed. |

The [timing report](docs/RESULTS.md#idle-and-controlled-load-replay) links paired Linux and QNX replay captures and separates timer wake-up jitter from decision time. These results describe the recorded simulation and QEMU configurations.

## Known limitations

- **Simulated robots, emulated QNX.** The robots and warehouse are simulated, and QNX 8.0 ran in a QEMU x86-64 guest under software emulation. No physical robot or QNX hardware target was used, and nothing here is safety-certified.
- **AArch64 is cross-built only.** The AArch64 binaries compile with `qcc`, but every runtime result comes from the x86-64 guest.
- **Not every fault was stopped.** Under added guest CPU load, 1 of 13 full-speed keep-out runs reached contact at the default priority (0.296 m), and 1 of 13 again at SCHED_FIFO 50 (0.297 m). The 0.31 m contact boundary was never crossed without added load (8 of 8 clear). The UDP worker that accepts telemetry still runs at the default priority; raising it is untested.
- **Timing in a VM.** Under load, single gaps of over 100 ms between timer wake-ups appeared at either priority, and every later wake-up then counts as late against the original schedule. In the published loaded capture, one 139.6 ms gap at tick 56 accounts for all 184 late wake-ups. The cause of these gaps is unconfirmed. These are VM observations, not hardware deadlines.
- **Rejection-path latency is NOT RUN.** The wire tests verify that malformed frames are rejected, but how long a rejection takes was not measured.
- **No learned policy.** The planner uses deterministic A* routing. The keep-out map covers fixed racks, machines and pallets; dynamic obstacles are handled only by the host planner.

## Project history

The QNX supervisor, guard, Linux simulator, and console were written for this hackathon, starting around December 9–10, 2026. The repository was first populated on December 11 with files carried over from an earlier fleet project begun in November 2026: Python orchestration, protocol, and machine-learning code with no QNX component. That code was removed on December 12 and is not part of the QNX supervisor. The one exception is the [C11 collision monitor port](port/README.md): a C11 rewrite of that earlier project's Python collision monitor, whose pinned original its README links.

## Project resources

- [Demo script and scenario guide](docs/AFI_DEMO.md)
- [Fleet Node Toolkit](toolkit/README.md) and [C11 collision monitor port](port/README.md)
- [Robotics & Medical submission notes](docs/SUBMISSION.md)
- [Apache 2.0 license](LICENSE)
