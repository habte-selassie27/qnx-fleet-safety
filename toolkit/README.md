# QNX Fleet Node Toolkit

Use Python 3.10+, QNX SDP 8.0, QEMU, and OpenSSH. When working inside the supervisor
workspace, add the `toolkit/` prefix to the example paths below.

```sh
python3 host/fleetctl.py image --identity ~/.ssh/id_ed25519.pub
python3 host/fleetctl.py boot
python3 host/fleetctl.py ip
python3 host/fleetctl.py node build examples/posix/node.json
python3 host/fleetctl.py node deploy examples/posix/node.json --ssh "$QNX_GUEST"
python3 host/fleetctl.py node run examples/posix/node.json --ssh "$QNX_GUEST"
```

The manifest states the build method, source, architecture, guest library paths
and default arguments. Deployment checks the guest version and architecture
and verifies the executable against a SHA-256 digest. Install QNX's `sha256sum`
utility on the guest.

For the ROS example, build and install the ROS 2 Jazzy port for the target.
Use the QNX port's CMake toolchain and staged ROS dependency prefix.

```sh
python3 host/fleetctl.py node build examples/ros/node.json --toolchain "$TOOLCHAIN" --ros-prefix "$ROS_PREFIX"
python3 host/fleetctl.py node deploy examples/ros/node.json --ssh "$QNX_GUEST"
python3 host/fleetctl.py node run examples/ros/node.json --ssh "$QNX_GUEST" --argv pub
# In a second terminal, run before the publisher times out.
python3 host/fleetctl.py node run examples/ros/node.json --ssh "$QNX_GUEST" --argv sub
```

Both ROS processes use the same DDS domain and the `/fleet/toolkit/state` topic.
Update the manifest's guest runtime directory to match the installed target.
Guest builds and DDS execution are pending.
[QNX ROS 2 Jazzy port](https://github.com/qnx-ports/build-files/blob/main/ports/ros2/ros2-jazzy/README.md)

For nodes implementing the integer timing CSV protocol, use the `bench` command
with the deployed node name and its Linux counterpart. Run `--help` on each
subcommand for options.
