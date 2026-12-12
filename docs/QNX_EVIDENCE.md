# QNX evidence

| File and function | What QNX does |
| --- | --- |
| [pulse_timer.c](../target/src/qnx/pulse_timer.c), `fleet_timer_start()` | Creates a private native channel, attaches a side-channel connection and arms a monotonic POSIX timer delivering `SIGEV_PULSE`. |
| [pulse_timer.c](../target/src/qnx/pulse_timer.c), `fleet_timer_wait()` | Blocks in `MsgReceive()` until the timer pulse arrives. The channel keeps the receiver's scheduling priority. |
| [pulse_timer.c](../target/src/qnx/pulse_timer.c), `fleet_measure_now()` | Uses `ClockCycles()` for the decision duration and converts the delta with the QNX system-page counter frequency. |
| [replay.c](../target/src/core/replay.c), `main()` and `collect()` | Supports explicit `SCHED_FIFO` scheduling and records wake-up and decision timestamps. Samples are held in memory and written after the loop. |
| [supervisor.c](../target/src/live/supervisor.c), `control_loop()` | Each timer-pulse cycle calls `fleet_evaluate()` and then `fleet_keepout()` with the compiled-in map, without I/O or allocation. |
| [fleet_core.c](../target/src/core/fleet_core.c), `fleet_keepout()`, and [fleet_map.c](../target/src/core/fleet_map.c) | Raises a robot's command to SLOW within 0.50 m or STOP within 0.38 m of a fixed rack, machine or storage pallet. The map is generated from the simulator by `host/fleet_map.py` and checked by tests. [Keep-out runs on QNX 8.0](evidence/keepout/summary.json) |
| [Target Makefile](../target/Makefile) | Uses the QNX 8.0 compiler variants and archivers for the agent, C port and its tests. |
| [fleetctl.py](../host/fleetctl.py), `image()`, `deploy()`, and `bench()` | Creates a QEMU image through the QNX SDK, deploys the resulting target binary and verifies the target OS before collecting timings. |

QNX references: [timer_create](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_create.html), [ChannelCreate](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/channelcreate.html), [ConnectAttach](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/connectattach.html), and [qcc](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/q/qcc.html), and [ClockCycles](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clockcycles.html).

The project cross-built with QNX SDP 8.0 for x86_64 and aarch64le. The x86_64
image booted in QEMU and reported QNX 8.0.0. The guest passed the collision,
safety-core, and wire-protocol regressions and produced the recorded timer
replay. See the [measurement status and captures](RESULTS.md).

The [live supervisor](../target/src/live/supervisor.c) uses the same native timer
pulse implementation as the replay. A POSIX socket worker runs outside the
periodic decision path. The [guard](../target/src/live/guard.c) uses
`posix_spawn()`, signals and `waitpid()` to monitor the supervisor and can send
a fallback STOP on its own UDP socket. Live Linux and QNX 8.0 QEMU runs verified
network loss, manual STOP, guard fallback, and recovery. The implementation uses
a portable socket worker alongside the QNX-native decision thread. [Networking APIs](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.io_sock/topic/socket_api.html) · [Process creation](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/proc_posix_spawn.html)
