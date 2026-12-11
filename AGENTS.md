# AGENTS.md — QNX Fleet Safety Supervisor

> **Binding on:** every AI coding agent (Claude Code, OpenCode, Gemini, etc.) working in this repo.
> **Hackathon:** QNX Global Hackathon (Devpost) — **deadline 2026-12-15 22:00 GMT+3**
> **Category:** Robotics & Medical (also aiming at *Best use of QNX-specific Technologies*)
> **Upstream reference (not copied):** the Konnex Fleet Intelligence project (Python/Gazebo fleet sim). We reuse its *ideas and thresholds*, not its code history.

---

## 0. One-paragraph pitch (keep every decision aligned with this)

Warehouse robot fleets are coordinated by high-level planners that run on general-purpose
Linux machines: they're smart but their timing isn't guaranteed. This project adds a
**deterministic safety layer on QNX 8.0**. The QNX supervisor receives live robot states,
checks for collisions, stuck robots and low battery, and sends STOP/SLOW commands on a
hard periodic deadline. It **fails safe**: if the planner, the network or one of the
supervisor's own processes dies, every robot is told to stop within a bounded time. We
show that with measurements, not just claims.

**The demo story in one line:** *"The planner can be anything; the thing that stops the robot runs on QNX."*

---

## 1. Global rules (read first, always)

### 1.1 The four laws

1. **Never fabricate results.** Every number in README, docs, video or `bench/results/`
   comes from a real run, with its raw log committed next to it. If something has not run,
   write `NOT RUN`. QEMU timing must be labelled **QEMU** and never presented as hardware timing.
2. **It must really run on QNX 8.0.** The judges reject projects that just mention QNX.
   Every feature must be built with the QNX toolchain (`qcc`) and shown running on a QNX
   target (QEMU x86_64 or Raspberry Pi 5).
3. **The portable core stays portable.** Safety logic (collision, failure, protocol) is plain
   C11 with no QNX headers, so it can be unit-tested on Linux. QNX-specific code lives only
   in `target/src/qnx/`.
4. **Scope is frozen to finish in 5 days.** No ROS 2 port, no Gazebo on QNX, no Docker on
   target, no blockchain/Konnex/payments code. If a task isn't in Section 6, don't start it.

### 1.2 Pre-task checklist

```
[ ] Which milestone (Section 6) does this task belong to?
[ ] Which part: target (QNX C) / host (Linux Python) / image / bench / docs?
[ ] Run: git status && find . -type f -not -path './.git/*' | head -80
[ ] Is every QNX API I'm about to use checked against the QNX SDP 8.0 docs?
    If not, add a comment: /* TODO: verify QNX API */ and tell the user.
[ ] Does `make -C target` still build for x86_64 AND aarch64le with -Werror?
[ ] Does `make test` (host unit tests) still pass?
```

### 1.3 Status vocabulary (in code comments, docs, results)

`COMPLETE` · `STUB` · `NOT RUN` · `FAILED` (with error) · `UNSTABLE` (with std dev) ·
`TODO: verify QNX API` · `QEMU-ONLY` (verified on QEMU, not on hardware)

### 1.4 Prohibited

```c
malloc()/free() inside the control loop        // allocate everything at startup
printf() in the control loop                   // use slog2 outside the hot path
sleep()/usleep()/delay() for periodic timing   // use a timer + pulse
busy-wait loops                                 // block on MsgReceive
ignoring return codes of QNX kernel calls      // check every one, log errno
```

```python
# host side
print("debug")      # use logging
except:             # bare except
time.sleep() as a rate control without measuring drift
```

---

## 2. System architecture

```
 LINUX HOST                                   QNX 8.0 TARGET (QEMU x86_64 or Raspberry Pi 5)
┌──────────────────────────┐   UDP :47000   ┌───────────────────────────────────────────────┐
│ host/fleet_sim.py        │ ─────────────► │ fleet-rx   (prio 20)                           │
│  5 robots, 20 tasks,     │  state frames  │  receives UDP, validates CRC/seq,              │
│  seeded scenarios,       │   @ 50 Hz      │  forwards via MsgSend ─────────┐               │
│  nearest/hungarian       │                │                                ▼               │
│  planner (non-RT)        │ ◄───────────── │ safety-core (prio 50, SCHED_FIFO)              │
│                          │  commands      │  periodic timer pulse @ 100 Hz                 │
│ host/dashboard (web)     │  STOP/SLOW/OK  │  collision + failure checks                    │
│  shows robots + safety   │                │  watchdog: no fresh frame in 100 ms → ALL STOP │
│  events + live jitter    │                │  timestamps each cycle with ClockCycles()      │
└──────────────────────────┘                │                                                │
                                            │ /dev/fleet  (resource manager inside core)     │
                                            │  cat /dev/fleet/status  → robot table          │
                                            │  cat /dev/fleet/stats   → jitter p50/p99/max   │
                                            │  echo estop > /dev/fleet/ctl → manual E-stop   │
                                            │                                                │
                                            │ fleet-guard  (prio 60)                         │
                                            │  watches fleet-rx / safety-core; respawns      │
                                            │  them; sends ALL STOP if core is gone          │
                                            └───────────────────────────────────────────────┘
```

### 2.1 Why this split shows off QNX (say this in the README and video)

| QNX feature | Where we use it | What we prove |
|---|---|---|
| Microkernel message passing (`MsgSend`/`MsgReceive`/`MsgReply`) | fleet-rx → safety-core | Separate address spaces; a crashed network process can't corrupt the safety logic |
| Pulses + POSIX timers (`timer_create` with `SIGEV_PULSE`) | safety-core 100 Hz loop | Periodic execution with measured jitter |
| Priority scheduling (`SCHED_FIFO`, priority inheritance on messages) | all processes | Safety loop keeps its deadline under CPU load |
| Resource manager (`resmgr_attach`, `iofunc_*`) | `/dev/fleet` | Standard POSIX tools (`cat`, `echo`) inspect and control the supervisor |
| `ClockCycles()` + `SYSPAGE_ENTRY(qtime)->cycles_per_sec` | every cycle | Cycle-accurate timing measurements |
| `slog2` | all processes | System logging without blocking the loop |
| Process isolation + respawn | fleet-guard | Kill a process live in the video; robots stop, the system recovers |

All APIs above must be checked against the QNX SDP 8.0 docs before use (Section 1.2).

### 2.2 Fail-safe rules (these ARE the product; each one needs a test)

1. No valid state frame for **100 ms** → command ALL STOP.
2. Frame with bad CRC, wrong version or out-of-order seq → drop it and count it; never act on it.
3. Two robots closer than **0.70 m** → STOP both. Closer than **1.00 m** → SLOW both.
4. Robot reports MOVING but moved **< 0.15 m in 30 s** → flag STUCK and STOP it.
5. Battery **≤ 10 %** → STOP (send to charge); **≤ 20 %** → warning only.
6. safety-core missing (fleet-guard detects it) → fleet-guard sends ALL STOP itself, then respawns core.
7. Manual `estop` written to `/dev/fleet/ctl` → ALL STOP until `resume`.

The thresholds come from the upstream project (`fleet/collision/monitor.py`, `fleet/failure/detector.py`).
They live in one header, `target/include/fleet_config.h`.

---

## 3. Repository layout

```
qnx-fleet-safety/
├── AGENTS.md                  ← this file
├── README.md                  ← judges read this first (Section 7)
├── LICENSE                    ← Apache-2.0 (must be visible on the GitHub "About" panel)
├── Makefile                   ← top-level: build, test, image, run, bench
│
├── target/                    ← everything that runs on QNX
│   ├── Makefile               ← builds with qcc -V gcc_ntox86_64 / gcc_ntoaarch64le
│   ├── include/
│   │   ├── fleet_proto.h      ← wire format (shared with host via docs/PROTOCOL.md)
│   │   ├── fleet_config.h     ← all thresholds and rates
│   │   └── fleet_core.h
│   ├── src/core/              ← PORTABLE C11, no QNX headers
│   │   ├── collision.c
│   │   ├── failure.c
│   │   ├── watchdog.c
│   │   ├── proto.c            ← encode/decode + CRC32
│   │   └── stats.c            ← jitter histogram, p50/p99/max
│   ├── src/qnx/               ← QNX-SPECIFIC ONLY
│   │   ├── safety_core.c      ← channel, timer pulse, main loop
│   │   ├── fleet_rx.c         ← UDP → MsgSend
│   │   ├── fleet_guard.c      ← monitor + respawn + fallback ALL STOP
│   │   └── resmgr_fleet.c     ← /dev/fleet
│   └── bench/
│       ├── jitter_bench.c     ← timer loop alone, writes a CSV of periods
│       └── load_gen.c         ← CPU hog at a chosen priority
│
├── host/                      ← Linux side (Python 3.10+, stdlib + numpy + scipy)
│   ├── fleet_sim.py           ← 2D kinematic sim, 5 robots, seeded scenarios
│   ├── planner.py             ← nearest + hungarian (ported from upstream)
│   ├── link.py                ← UDP client for fleet_proto
│   ├── dashboard/             ← small web page (FastAPI + one HTML/canvas file)
│   └── bench_linux.py         ← same jitter benchmark on Linux, for comparison
│
├── image/
│   ├── README.md              ← how the QEMU / Pi image is built
│   ├── qemu/                  ← mkqnximage options + startup script
│   └── rpi5/                  ← only if a Pi 5 is available
│
├── tests/
│   ├── core/                  ← C unit tests for src/core (built with host gcc)
│   ├── host/                  ← pytest for sim, planner, protocol
│   └── parity/                ← same inputs to the Python reference and the C core → same decisions
│
├── bench/results/             ← REAL runs only: raw CSV + summary.json + run metadata
├── docs/
│   ├── ARCHITECTURE.md
│   ├── PROTOCOL.md
│   ├── BUILD_AND_RUN.md       ← QNX version, target, toolchain (required by the rules)
│   ├── QNX_EVIDENCE.md        ← file/function list proving QNX use (required by the rules)
│   └── RESULTS.md             ← generated from bench/results/
└── scripts/
    ├── build_target.sh
    ├── make_qemu_image.sh
    ├── run_qemu.sh
    ├── deploy.sh              ← copy binaries to the target
    └── run_bench.sh
```

---

## 4. Target (QNX) engineering rules

1. **Toolchain:** QNX SDP 8.0. Source the environment first (`source ~/qnx800/qnxsdp-env.sh`
   or wherever it's installed). Build with `qcc -V gcc_ntox86_64` for QEMU and
   `qcc -V gcc_ntoaarch64le` for the Pi 5. Flags: `-std=c11 -Wall -Wextra -Werror -O2`.
2. **No dynamic allocation after startup.** Fixed arrays: `FLEET_MAX_ROBOTS = 16`.
3. **The timer drives the loop.** Create a channel, attach a pulse, start a periodic
   timer, then `MsgReceive` in a loop. Never use `sleep()` for timing.
4. **Measure every cycle.** Record `ClockCycles()` at wake-up and convert with
   `cycles_per_sec`. Keep a fixed-size histogram in `stats.c`; expose it through `/dev/fleet/stats`.
5. **Set priorities explicitly** and log them at startup. Document why each process has its priority.
6. **Check every kernel call.** On failure, `slog2f` the errno and follow a defined safe path
   (in the core, that means ALL STOP).
7. **Keep the hot path short:** no logging, I/O or allocation inside the control cycle.
   Logging happens on a slower tick (1 Hz).
8. **Use one message struct per IPC message type,** defined in `fleet_proto.h`, each with
   `uint16_t type` first. Switch on type and reply to every message (`MsgReply` or `MsgError`).

## 5. Host (Linux) rules

1. `fleet_sim.py` is deterministic for a given seed and uses fixed `dt`. Port the scenario
   generator and the nearest/hungarian planners from upstream. Don't port the backend, DB,
   Konnex, payments or MLflow.
2. The host **obeys** commands from QNX: a STOP robot gets zero velocity on the next sim step.
   That's how the video shows the safety layer working.
3. The dashboard draws robots, highlights STOP/SLOW in red/amber **with a text label**,
   and shows live jitter numbers read from `/dev/fleet/stats` (forwarded by the target).
4. `bench_linux.py` (or a C twin of `jitter_bench.c` built with host gcc) runs the
   **same** loop on Linux so the comparison is fair: same rate, same load, same duration.

---

## 6. Milestones (5-day plan, frozen scope)

| # | Date | Deliverable | Done when |
|---|---|---|---|
| M0 | Dec 10 | QNX SDP 8.0 installed; QEMU image boots; hello-world built with `qcc` runs on it | Screenshot + command log in `docs/BUILD_AND_RUN.md` |
| M1 | Dec 11 | `src/core` (collision, failure, watchdog, proto, stats) + C unit tests + parity tests | `make test` green on Linux |
| M2 | Dec 12 | `safety_core` + `fleet_rx` running on QNX; host sim sends frames, obeys STOP | Robots stop in the sim when they get too close |
| M3 | Dec 13 | `/dev/fleet` resource manager + `fleet_guard` respawn + fail-safe tests 1–7 | Kill each process live: robots stop, system recovers |
| M4 | Dec 14 | Benchmarks: jitter QNX vs Linux, idle and under load; watchdog reaction time; recovery time | `bench/results/` has raw data; `docs/RESULTS.md` generated |
| M5 | Dec 15 (before 18:00 GMT+3) | README, QNX_EVIDENCE.md, video under 3 min on YouTube (public), Devpost form | Submitted with a 4-hour margin |

**Cut list if late (cut in this order):** Pi 5 build → dashboard (use terminal output) →
hungarian planner (keep nearest) → fleet_guard respawn (keep its ALL STOP fallback).
**Never cut:** the code running on QNX, the watchdog, real measurements, the video.

---

## 7. Benchmark & evidence rules

Measure and report (p50 / p99 / p99.9 / max, plus sample count and duration):

1. **Loop period jitter** at 100 Hz (or 1 kHz for `jitter_bench`): QNX vs Linux, each idle and under `load_gen`.
2. **Watchdog reaction:** time from the last frame to the ALL STOP command leaving the target.
3. **Fault recovery:** time from `slay safety-core` to ALL STOP, and to the respawned core running again.
4. **End-to-end latency** host → decision → host. Label it as network-dominated under QEMU.

Each run saves `bench/results/<YYYYMMDD-HHMM>_<name>/` with `raw.csv`, `summary.json`,
and `meta.json` (git commit, target = `qemu-x86_64` or `rpi5`, QNX version, host CPU, load settings).

**Honesty rule:** QEMU is not a real-time host. If QNX-on-QEMU jitter isn't better than
Linux, report that and explain why (the VM runs on top of a non-RT host). The
watchdog and fault-isolation results still hold. Never tune a run just to make the chart look good.

---

## 8. Submission checklist (map to Devpost rules & judging)

- [ ] **New public repo** (GitHub) created during the submission period; Apache-2.0 LICENSE detected in "About"
- [ ] `docs/BUILD_AND_RUN.md` states: **QNX SDP 8.0**, target (**QEMU x86_64** / **Raspberry Pi 5**), toolchain (**qcc / gcc_ntox86_64 / gcc_ntoaarch64le**)
- [ ] `docs/QNX_EVIDENCE.md` lists the exact files and functions that use QNX APIs, plus the build files and image config
- [ ] Video **< 3:00**, public on YouTube, no copyrighted music, showing:
      0:00 problem → 0:20 architecture → 0:40 robots running live with QNX stopping a near-collision →
      1:20 `cat /dev/fleet/status` → 1:40 `slay fleet-rx` / `slay safety-core` live: robots stop, system recovers →
      2:10 jitter chart QNX vs Linux under load → 2:40 why an RTOS matters here
- [ ] Devpost text description, with the category set to **Robotics & Medical**
- [ ] Every number in README and video matches `bench/results/`

**Judging criteria → where we score**

| Criterion | Our answer |
|---|---|
| Technological implementation | Multi-process QNX system: message passing, pulses, timers, resource manager, respawn, all built with qcc |
| Design | One command per step (`make image`, `make run`, `make demo`), live dashboard, clear docs |
| Potential impact | Robot fleets (AMRs) are a QNX market; safety-critical stop logic needs bounded timing and fault isolation |
| Innovation | A safety layer that's separate from the smart planner, which can then change freely, with *measured* guarantees |

---

## 9. Top-level Make targets (keep these working)

```
make test        # host: C core unit tests + pytest + parity
make target      # qcc build for x86_64 (and aarch64le if ARCH=all)
make image       # build/refresh the QEMU image with our binaries
make run         # boot QEMU target with the supervisor started
make demo        # start host sim + dashboard against the running target
make bench       # run all benchmarks, write bench/results/, regenerate docs/RESULTS.md
```

---

*Changes to this file need a commit message saying which section changed and why.*
