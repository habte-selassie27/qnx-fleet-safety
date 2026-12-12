# Build and run

## Linux baseline

Run `make test` with GNU Make, a C11 compiler, and Python 3.10+. Run `make demo` to print transitions from the same deterministic replay used in the timing comparison.

## QNX 8.0 on QEMU x86_64

Use a licensed QNX SDP 8.0 installation from QNX Software Center with the x86_64 target packages and `mkqnximage`. QNX requires a myQNX account with a deployed license. Install QEMU on the Linux development host and open a Bash shell. Source `qnxsdp-env.sh` from the SDK installation, using its actual path if it differs from the default below. [QNX SDP 8.0 installation guide](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/install_host.html) · [QNX Everywhere license](https://qnx.com/products/everywhere/)

```sh
source ~/qnx800/qnxsdp-env.sh
command -v qcc mkqnximage qemu-system-x86_64
make target
python3 host/fleetctl.py image --identity ~/.ssh/id_ed25519.pub
make run
python3 host/fleetctl.py ip
```

The build uses `qcc -Vgcc_ntox86_64`. Run `make target ARCH=all` to also cross-build with `qcc -Vgcc_ntoaarch64le`. The generated QEMU image stays under `build/qemu/`. The image command reads your OpenSSH public key. Configure key-based SSH access and verify the guest's host key before connecting. [QNX qcc reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/q/qcc.html) · [QNX image configuration](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html)

An existing QNX 8.0 guest with SSH works with the same smoke command. For the official Quick Start Target Image, install `com.qnx.qnx800.quickstart.qemu` from QNX Software Center, unpack it following the image guide, and boot it using `python3 host/fleetctl.py boot --directory /path/to/qemu`. Use the same directory for `python3 host/fleetctl.py ip --directory /path/to/qemu`. [QNX Quick Start Target Image for QEMU](https://qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/getting_started.html)

```sh
QNX_GUEST=root@192.168.1.30  # Set this to the address returned above.
python3 host/fleetctl.py qnx-smoke --ssh "$QNX_GUEST" --capture build/qnx-smoke.csv
python3 host/fleetctl.py deploy --ssh "$QNX_GUEST"
python3 host/fleetctl.py demo --ssh "$QNX_GUEST"
make test
python3 host/fleetctl.py bench --ssh "$QNX_GUEST"
python3 host/fleetctl.py bench --ssh "$QNX_GUEST" --load-workers 2
```

The guest smoke test requires QNX `uname` and either `sha256sum` or OpenSSL. It verifies the OS release, processor architecture, and uploaded checksums before running the contact-library, safety-core, and wire-protocol tests. It also runs the QNX timer replay and checks the SLOW, STOP, watchdog ALL STOP, and recovery decisions. Choose a new capture path for each run. Use `--port` for nonstandard SSH ports and `--known-hosts` to specify a separate file containing the verified guest key. The live UDP and process-failure checks are below. [QNX target uname](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/u/uname-target.html) · [QNX toybox utilities](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/t/toybox.html)

The benchmark requires a clean CSV stream from the target. It checks that the remote OS reports QNX 8.0. Use `--priority 50` to request FIFO on both platforms once both users have scheduling permissions. The process exits with an error if either platform rejects the requested policy.

`--load-workers` runs the same number of synthetic load workers alongside each
replay on its measured OS. A worker alternates a busy batch of 2,000 shell
increments with a 10 ms yield, and the harness cleans up the workers when the
replay exits. Record the worker count and VM configuration with
`--load-label`. Deploy the standard replay name with `fleetctl.py deploy`
before using `bench`.

## Cross-build another C node

```sh
python3 host/fleetctl.py build --source fleet_node.c --output build/x86_64/fleet-node
python3 host/fleetctl.py deploy --ssh "$QNX_GUEST" --node fleet-node --binary build/x86_64/fleet-node
```

The deploy command accepts any compatible executable and installs it under the remote user's `.qnx-fleet` directory. For a comparison of your own node, provide `--node fleet-node --linux-binary /path/to/linux-fleet-node` to `bench`. Both nodes must accept the sample count and FIFO priority as positional arguments and emit the header and integer fields defined in [fleetctl.py](../host/fleetctl.py). Set `--period-ns` to the node's configured period. The host utility can deploy C executables from another build system through `--binary`.

## Prepare the public entry repository

```sh
make export DEST=/path/that/does-not-exist/qnx-fleet-safety
```

Create the parent directory first. The export copies this entry, including saved measurement artifacts if present, into a fresh local Git repository. Commit that copy and publish it from an authenticated GitHub, GitLab, or Bitbucket account. Use that repository and a public YouTube demo shorter than three minutes in the Devpost form. [Devpost submission rules](https://qnx.devpost.com/rules)

## Live simulation and failure test

On Linux, run `make live-demo LIVE_ARGS=--verify` from this directory. It starts
the guard and supervisor, logs SLOW and STOP, pauses state, latches the e-stop,
kills the supervisor, verifies the latch after respawn and then resumes. Its
loopback UDP ports are 47100–47103, so the local QNX VM can stay running.

Run `make qnx-live-demo` for the same fault scenario on the local headless QNX
VM. The command deploys the x86_64 binaries from `make target`, verifies the
scenario, and saves logs to a new directory under `build/qemu-live/`.

Run `make qnx-gui-demo` and open <http://127.0.0.1:8765> in a Linux browser. The
dashboard stays available between runs and waits for **Start demo**. The full
walkthrough starts package fulfillment, introduces a controlled proximity event,
then exercises telemetry loss, the manual E-stop latch, and supervisor restart
before allowing missions to continue. Presets also show normal fulfillment, the **Dynamic factory obstacle** challenge,
an isolated low-battery robot, and individual safety scenarios. **Pause** holds the
simulated motion and scenario clock while QNX and its safety timers continue to
run. An already triggered QNX fault can complete during the pause. **Reset**
ends the current run and prepares another. **Replay** and the timeline display
recorded frames from the selected run. Each run saves `telemetry.jsonl`,
`meta.json`, `summary.json`, and the run log under `build/qemu-live/gui.*/`.

`make qnx-gui-demo` runs the dashboard in your terminal. Press **Ctrl+C** to
stop it. For an optional detached session, use `make qnx-gui-background` and
stop it with `make qnx-gui-stop`. The QNX VM must stay running. Turn on
**Repeat scenario** and click
**Start demo** once to run the selected scenario again five seconds after each
successful completion, even if the browser is closed. Turn repeat off to let
the current run finish without another start, or click **Reset** to end the run
and turn repeat off. A failed run turns repeat off and displays the error.

The inspector displays host observations, requested translation or rotation,
received QNX command, and applied velocity. A mission completes when the robot
picks up the assigned package and unloads it at the assigned dispatch station.
The denominator is the 20 orders in each run. Contact episodes count unique entries below the
simulated center-distance threshold. Route policy time is measured on the Linux
host. Command turnaround measures host send to accepted receive and includes
QEMU transport and host polling. This deterministic route policy has no RL
reward signal. The [AFI walkthrough and capability matrix](AFI_DEMO.md) cover
the guided mode, camera, and analytics.

The standby view previews 20 packages for the next run. Each new run scatters 16
packages at seeded positions along reachable side aisles. Four packages start
at the two central staging points used by the fault scenario. A collected
package rides on its assigned robot and appears as a turquoise crate in its
assigned storage slot once unloaded. **Inventory** lists each package with its
state, robot, timestamps, and storage slot. Click a package ID to focus that
location. If both slots at a destination are occupied, the robot keeps its
cargo and waits for storage. At the end of the run, the dashboard reports
**Time limit reached** or **All orders stored** separately. The seed is written to the capture and metadata. To reproduce a layout from the
terminal without the dashboard, pass `--seed` to the QNX wrapper.

```sh
FLEET_SCENARIO=normal bash host/qnx_live_demo.sh --seed 17
FLEET_SCENARIO=obstacle bash host/qnx_live_demo.sh --seed 17
```

The host planner uses a cardinal A* waypoint graph with clearance around racks,
storage pallets and machine footprints, plus a central intersection reservation.
In the obstacle scenario the simulator inserts a pallet across R03’s original
delivery route, removes the intersecting graph edges, and keeps the pallet in
place while R03 follows a detour and stores M03. The host checks static and dynamic
obstacle clearance. QNX evaluates robot telemetry and independently gates the
commands it supervises. The QNX wire format already carries
both coordinates. The target checks planar separation and the other configured
safety conditions. STOP inhibits translation, rotation, and package handling in
the simulator. The scripted proximity case uses a simulated operator reposition
to clear the stopped pair. Position resets do not complete any mission.

To start a fresh local headless VM, source the SDK as shown above and run the
following from the project root. Use the SSH public key that you want to install
in the guest.

```sh
make target
python3 host/fleetctl.py image --directory build/qemu-live --identity ~/.ssh/id_ed25519.pub
qemu-system-x86_64 -accel tcg -cpu max -smp 1 -m 2048 \
    -kernel build/qemu-live/output/ifs.bin \
    -drive file=build/qemu-live/output/disk-qemu.vmdk,format=vmdk,if=ide \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2223-:22,hostfwd=udp:127.0.0.1:47000-:47000,hostfwd=udp:127.0.0.1:47002-:47002 \
    -device virtio-net-pci,netdev=net0 -display none -monitor none \
    -serial file:build/qemu-live/console.log -daemonize -pidfile build/qemu-live/qemu.pid
```

Save the verified SSH host key for `[127.0.0.1]:2223` in
`build/qemu-live/known_hosts`, then run `make qnx-live-demo`.

For a QNX guest with a reachable address on the simulator's network, deploy both binaries:

```sh
python3 host/fleetctl.py deploy --ssh "$QNX_GUEST" --node fleet-supervisor --binary build/x86_64/fleet-supervisor
python3 host/fleetctl.py deploy --ssh "$QNX_GUEST" --node fleet-guard --binary build/x86_64/fleet-guard
```

In a guest shell:

```sh
cd ~/.qnx-fleet
./fleet-guard "$GUEST_IPV4" "$SIM_IPV4" 47002 47003 ./fleet-supervisor \
    "$GUEST_IPV4" "$SIM_IPV4" 47000 47001 0 "$PWD/fleet.estop"
```

On the Linux host, run `python3 host/fleet_sim.py --target "$GUEST_IPV4" --bind "$SIM_IPV4" --duration 30`.
The guard prints the child PID. From a second guest shell, create `fleet.estop`,
kill the reported test supervisor, and observe the stop through restart. Remove
the file to resume safely. The network layout must allow both bidirectional UDP
pairs. [Protocol and lease](PROTOCOL.md)

Export the other entries with `python3 host/fleetctl.py export /new/toolkit --entry toolkit`
and `python3 host/fleetctl.py export /new/port --entry port`. Each command initializes a local
Git repository.
