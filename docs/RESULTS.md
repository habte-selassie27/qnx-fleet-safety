# Measurement status

| Verification | Status |
| --- | --- |
| Linux build and regression tests | COMPLETE |
| Linux live close pass, watchdog, manual stop, and guard restart | COMPLETE |
| Linux/QNX QEMU replay comparison | COMPLETE |
| QNX x86_64 and aarch64le cross-builds | COMPLETE |
| QNX x86_64 QEMU image creation | COMPLETE |
| QNX 8.0.0 x86_64 guest boot and SSH | COMPLETE |
| Safety core, wire protocol, and collision regressions on QNX | COMPLETE |
| 20 Hz QNX timer replay | COMPLETE on the recorded successful run |
| Live UDP demo and guard failure test on QNX | COMPLETE on QEMU |

The paired [Linux capture](../bench/results/20261211-1306_fleet_7b_df2co/linux/raw.csv) and
[QNX QEMU capture](../bench/results/20261211-1306_fleet_7b_df2co/qemu-x86_64/raw.csv)
use 120 samples per platform with no added load. The guest used software
emulation with two vCPUs. Both CSV files have matching summary and metadata
files. Earlier guest smoke attempts included a timeout and a failed close-pass
assertion before a subsequent raw replay passed.

The live simulation used QNX 8.0.0 in QEMU with loopback UDP forwarding.
The simulator reported SLOW, STOP, WATCHDOG, and MANUAL E-STOP. After the
supervisor was killed, the simulator received the guard's independent STOP.
The E-stop remained latched after respawn and the simulator returned to OK
after the operator cleared it. [Live demo logs](evidence/qemu-live-demo.txt)

The [Linux replay capture](../bench/results/20261211-1052_fleet_zygwiv50/linux/raw.csv)
includes the [summary](../bench/results/20261211-1052_fleet_zygwiv50/linux/summary.json)
and [run metadata](../bench/results/20261211-1052_fleet_zygwiv50/linux/meta.json).
It records an idle Linux run from the working tree.

Run the [paired benchmark](BUILD_AND_RUN.md#qnx-80-on-qemu-x86_64) to generate `raw.csv`, `summary.json` and `meta.json` for each platform. Keep the output with the submission.

The timing CSV captures actual wake-up periods, schedule lateness, and decision computation time. The current summary reports minimum, mean, nearest-rank p50, p95, p99 and p99.9, and observed maximum. The first row has no preceding wake-up and is excluded from period jitter. A deadline miss is a wake-up that's late by at least one configured period. Watchdog measurements represent the replay frame's age at the ALL STOP decision. The SSH transport merely collects the completed CSV and is outside the measurements. Label guest measurements as QEMU and describe their VM and host conditions.


## Idle and controlled-load replay

Each row is a separate replay of 240 supervisor cycles. The configured period
was 50 ms. The QNX rows used QNX 8.0.0 x86_64 in QEMU 6.2 TCG with two virtual
CPUs and 2 GiB RAM. The loaded runs used two default-priority workers on the
measured OS. Each worker executed 2,000 shell increments, then yielded for 10 ms.

| Platform and condition | Mean actual period | p99 period jitter | Decision min / mean / p95 / p99 / max | Wake-ups late by ≥50 ms |
| --- | ---: | ---: | --- | ---: |
| [Linux idle](../bench/results/20261211-2108_fleet_uv7h556f/linux/summary.json) | 50.000 ms | 278.5 µs | 0.17 / 2.40 / 3.97 / 4.73 / 10.03 µs | 0 / 240 |
| [QNX QEMU idle](../bench/results/20261211-2108_fleet_uv7h556f/qemu-x86_64/summary.json) | 49.985 ms | 430.4 µs | 1.86 / 64.78 / 105.94 / 209.09 / 1512.12 µs | 0 / 240 |
| [Linux, two workers](../bench/results/20261211-2113_fleet_77ltcuoi/linux/summary.json) | 50.000 ms | 49.0 µs | 0.18 / 2.16 / 3.88 / 6.41 / 13.24 µs | 0 / 240 |
| [QNX QEMU, two workers](../bench/results/20261211-2113_fleet_77ltcuoi/qemu-x86_64/summary.json) | 50.334 ms | 7935.6 µs | 1.87 / 36.81 / 70.33 / 309.01 / 504.74 µs | 184 / 240 |

[QNX idle raw data](../bench/results/20261211-2108_fleet_uv7h556f/qemu-x86_64/raw.csv) and
[metadata](../bench/results/20261211-2108_fleet_uv7h556f/qemu-x86_64/meta.json).
[QNX loaded raw data](../bench/results/20261211-2113_fleet_77ltcuoi/qemu-x86_64/raw.csv) and
[metadata](../bench/results/20261211-2113_fleet_77ltcuoi/qemu-x86_64/meta.json).
The paired Linux raw data and metadata are in each batch's `linux/` directory.

The loaded guest had 184 late wake-ups measured against the intended absolute
release schedule. The raw capture shows one 139.6 ms gap at tick 56, followed
by 184 wake-ups (ticks 56–239) counted late against the original schedule. Decision calculation and timer scheduling are
separate measurements. The Linux host and two-vCPU guest have different CPU
capacity. This is a VM replay comparison, with no claim about physical-robot
deadlines. The earlier uninterrupted busy-loop attempt timed out and yielded
no measurement. The reported loaded trial used the bounded burst workload.

### Loaded replay with SCHED_FIFO priority

The rows above ran the replay at the default priority, competing equally with
the load workers. These six QNX-only runs (`fleetctl.py bench --qnx-only
--samples 240 --load-workers 2`) repeat the loaded condition on the same guest,
alternating the default priority with `--priority 50`. The Linux side was not
captured because the host user has no real-time priority limit.

| Run | Supervisor priority | Mean period | p99 period jitter | p99 wake-up lateness | Decision p99 | Wake-ups late by ≥50 ms | Longest period |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [1](../bench/results/20261212-2022_fleet_3pdf22g_/qemu-x86_64/summary.json) | default | 49.997 ms | 4795 µs | 5.16 ms | 104 µs | 0 / 240 | 55.8 ms |
| [2](../bench/results/20261212-2023_fleet_bo0h2l4e/qemu-x86_64/summary.json) | default | 50.294 ms | 12336 µs | 76.37 ms | 126 µs | 60 / 240 | 119 ms |
| [3](../bench/results/20261212-2024_fleet_gvhzex7p/qemu-x86_64/summary.json) | default | 49.996 ms | 4524 µs | 4.60 ms | 111 µs | 0 / 240 | 56.0 ms |
| [1](../bench/results/20261212-2023_fleet_5rbiujr7/qemu-x86_64/summary.json) | SCHED_FIFO 50 | 50.000 ms | 259 µs | 0.49 ms | 82 µs | 0 / 240 | 50.3 ms |
| [2](../bench/results/20261212-2024_fleet_ommk_7dk/qemu-x86_64/summary.json) | SCHED_FIFO 50 | 50.494 ms | 514 µs | 118.36 ms | 99 µs | 28 / 240 | 170 ms |
| [3](../bench/results/20261212-2024_fleet__k12mwvh/qemu-x86_64/summary.json) | SCHED_FIFO 50 | 49.999 ms | 366 µs | 1.45 ms | 96 µs | 0 / 240 | 50.4 ms |

At SCHED_FIFO 50, p99 period jitter was 259–514 µs in all three runs, against
4524–12336 µs at the default priority. One run at each priority had a single
long gap (119 ms at default, 170 ms at FIFO 50). Every later wake-up then counts
as late against the absolute release schedule, so the 60 and 28 late wake-ups
each come from one event. The 184 in the earlier loaded row also come from one
139.6 ms gap at tick 56 of its [raw capture](../bench/results/20261211-2113_fleet_77ltcuoi/qemu-x86_64/raw.csv). The cause of these gaps is unconfirmed.
They appeared at either priority, so a whole-guest pause in the emulator is one
possibility, but no measurement here distinguishes it from other causes.

In the QNX replay, the watchdog stopped the fleet at a frame age of
100.18–100.47 ms idle and 102.38–136.01 ms under load. A live scenario separately
records when the host observes STOP after deliberately pausing UDP telemetry.
Malformed-frame rejection was verified by the wire tests. Rejection-path
latency was **NOT RUN**.

## Live fulfillment walkthrough

The QNX 8.0.0 x86_64 demo completed all five stages with seed **2383691218**.
All ten robots made deliveries. The fleet completed **18 of 20 orders**, including
**10 after recovery**, with zero contact episodes under the simulator's contact
definition. The host observed the proximity STOP at **0.61 m** and watchdog STOP
about **150 ms** after the deliberate telemetry blackout began. The latter
includes host observation and the VM transport.

[Summary](evidence/fulfillment-qemu/summary.json) ·
[Run metadata](evidence/fulfillment-qemu/meta.json) ·
[Run log](evidence/fulfillment-qemu/run.log) ·
[Raw telemetry](evidence/fulfillment-qemu/telemetry.jsonl.gz) ·
[Recovery screenshot](evidence/fulfillment-qemu/recovery.png)
