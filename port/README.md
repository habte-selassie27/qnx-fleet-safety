# Collision Monitor C11 Port

Build and run the downstream consumer and regression fixture with `make test`.
Use `make ARCH=x86_64` or `make ARCH=aarch64le` in the QNX SDP 8.0 environment.
Copy `contact-consumer` and `contact-test` from the corresponding build directory
to the QNX target and execute both. Link `libfleet-contact.a` with `-lm`.

The upstream collision monitor reports an event when a pair enters a near miss
or collision, or escalates from near miss to collision. This port assigns stable
numeric IDs independent of input ordering. See the pinned upstream reference.
[Konnex fleet collision monitor](https://github.com/habte-selassie27/qnx-fleet-safety/blob/9fd6aeaaf5a53e55aff5d311e053f8b7f61cb7d1/fleet/collision/monitor.py)

Target execution and public upstream link verification are pending.
