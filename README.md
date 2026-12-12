# QNX Fleet Safety Supervisor

Warehouse fleet planners assign tasks. A separate periodic supervisor evaluates robot separation, state freshness and, in the live warehouse supervisor, a fixed keep-out map of racks, machines and storage pallets, and issues OK, SLOW, or STOP decisions. The included replay demonstrates a close pass and a gap in incoming snapshots. A Linux timing twin runs the same workload for comparison.

| Deliverable | What to try |
| --- | --- |
| Fleet supervisor | Replay collision, missing-frame, and recovery cases through a 20 Hz QNX timer-pulse loop. |
| Host developer tooling | Cross-build with `qcc`, boot QEMU with `mkqnximage`, deploy nodes over SSH, and collect comparable raw CSV and summary JSON. |
| Collision monitor port | Build the Konnex collision-event monitor as a C11 static library and run the standalone original-behavior tests. |

## Try it in a browser

**[Open the replay console](https://habte-selassie27.github.io/qnx-fleet-safety/)** (no install).
It replays three runs recorded from the QNX 8.0 supervisor in a QEMU guest: the
fulfillment and safety walkthrough, the keep-out planner fault, and the blocked
aisle. It is a recording, not a live QNX connection; the raw captures are in
[`docs/evidence/replay`](docs/evidence/replay). Demo video:
<https://youtu.be/Pyp77mDCrlQ>.

## Run on Linux

```sh
make test
make demo
make live-demo LIVE_ARGS=--verify
```

The replay provides the paired timing workload. In the live demo, ten simulated
robots turn and follow cardinal aisles, pick up packages, and unload at assigned
dispatch stations. The simulator applies SLOW and STOP to turning and driving and
enforces a command lease. The fault test checks watchdog, manual stop,
independent guard STOP, and respawn.

## Run on QNX 8.0

Tested with QNX SDP 8.0 (QNX 8.0.0) on a QEMU x86_64 guest. Target code is built
with `qcc -Vgcc_ntox86_64` (and `-Vgcc_ntoaarch64le` with `make target ARCH=all`);
the React console is committed prebuilt in `host/web/dist`, so running it needs
only Python; Node 22.18+ is needed only to rebuild it with `make web`.

With the local headless QNX VM running, use `make qnx-live-demo` to verify the
live fault scenario and save the simulator and QNX guard logs.
For the AFI command center, run `make qnx-gui-demo` and open
<http://127.0.0.1:8765> in your browser. Choose a scenario and click **Start demo**.
Select any robot to inspect its mission, cargo, route request, and QNX safety
command. The **Missions** board records the outcomes. Completed runs can be
replayed or scrubbed from the timeline.

See [build and run instructions](docs/BUILD_AND_RUN.md), [QNX source evidence](docs/QNX_EVIDENCE.md), [port details](docs/PORT.md), and [measurement status](docs/RESULTS.md).

## Entry

**Robotics & Medical**. QNX timer pulses and native channel receive are the evidence for the **Best Use of QNX-specific Technologies** bonus. The host tools and reusable port also support the same entry. Devpost requires substantially different projects for multiple submissions. [Official rules](https://qnx.devpost.com/rules)

## Toolkit and library

- [Fleet Node Toolkit](toolkit/README.md) includes POSIX and ROS 2 fixtures.
- [Collision Monitor Port](port/README.md) includes a standalone consumer build.

See the [submission package](docs/SUBMISSION.md) for the architecture audit, evidence, and Devpost description.
