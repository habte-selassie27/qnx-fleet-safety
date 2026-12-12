# QNX Fleet Safety Supervisor

## Scope

This repository is the standalone QNX Global Hackathon project. The primary
category is Robotics & Medical. The developer toolkit and collision monitor
library have independent fixtures and export commands. The submission deadline
is December 15, 2026 at 22:00 Addis Ababa time.

- `target/src/core/` contains portable C11 safety decisions and wire parsing.
- `target/src/qnx/` contains QNX-native scheduling and timing code.
- `target/src/live/` contains the live supervisor, UDP worker, and guard.
- `host/` contains the Linux simulator, deployment tools, and timing harness.
- `tests/` contains C and Python regression tests.
- `toolkit/` and `port/` contain the standalone fixture and consumer projects.
- `docs/` and `bench/results/` contain the run instructions and real evidence.

## Engineering rules

1. Check `git status -sb` before changing files. Preserve user work.
2. Keep the portable safety core free of QNX headers. Build target C with
   QNX SDP 8.0 and `-std=c11 -Wall -Wextra -Werror -O2`.
3. Keep the primary 20 Hz decision loop driven by QNX timer pulses. Keep socket
   I/O, logging, and dynamic allocation outside that loop. Verify new QNX APIs
   against the SDP 8.0 reference and check their return values.
4. Use the central thresholds in `target/include/fleet_config.h`. A rejected
   frame must leave freshness unchanged. STOP takes precedence over SLOW and OK.
   Preserve the actuator command lease, independent guard stop and restart,
   and manual stop latch across restarts.
5. Run `make test` after edits. Run `make live-demo LIVE_ARGS=--verify` for
   supervisor, transport, guard, or simulator changes. Use `make target
   ARCH=all` for cross-builds and `host/fleetctl.py qnx-smoke` on a real QNX
   guest when the SDK and target are available.
6. Keep raw captures with summaries and actual run metadata. Mark unexecuted
   verification as **NOT RUN**. Report QEMU timings as VM observations, and
   keep decision, packet, and actuator timing metrics distinct.

## Submission evidence

The QNX entry needs a reproducible `qcc` build and a recorded QNX 8.0 demo.
Keep the public repository, license, build instructions, and video links
complete before submission. Use the independently runnable toolkit and port
for separate entries only when each demonstrates a substantially different
working project. Preserve the pinned upstream reference and license notices.
[Official Devpost rules](https://qnx.devpost.com/rules)
