# Collision monitor port

The upstream reference is the [Konnex Fleet Intelligence collision monitor](https://github.com/habte-selassie27/qnx-fleet-safety/blob/9fd6aeaaf5a53e55aff5d311e053f8b7f61cb7d1/fleet/collision/monitor.py), pinned to its historical source revision. Verify the source URL is publicly reachable before submitting.

[contact.h](../target/include/contact.h) is the public API for `libfleet-contact.a`. The port preserves the upstream distance boundaries and the edge events for entering a near miss, contact, and escalation from near miss to contact. The port takes a fixed snapshot with stable numeric identities. Clients supply the output array and can look up positions and timestamps from their original snapshots. The C port adds no Python runtime dependency.

The supervisor uses the library's distance classifier with its own intervention thresholds. The port's event reporting and the supervisor's STOP/SLOW decisions each have their own tests. Use [the target test procedure](BUILD_AND_RUN.md#qnx-80-on-qemu-x86_64) to demonstrate the static library working on QNX.

Run `make -C port test` for the standalone C consumer and contact regressions.
The port keeps a pair stable using numeric robot IDs. The Python reference keys
pairs by encounter order, so reversing its input list can report a contact again.
