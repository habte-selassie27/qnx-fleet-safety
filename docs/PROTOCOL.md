# Live simulator protocol

Two connected IPv4 UDP sockets carry state and decisions across the isolated
simulation network. The supervisor is configured with the simulator's address
and port. CRC-32 detects accidental corruption. Peer binding and the CRC provide
no cryptographic authentication.

All integers use network byte order. The 32-byte header is:

| Field | Size | Meaning |
| --- | --- | --- |
| Magic | 4 | ASCII `FLET` |
| Version | 1 | 1 |
| Type | 1 | 1 for state, 2 for decision |
| Flags | 1 | State bit 0 begins a session. Decision bit 0 is watchdog and bit 1 is manual stop. |
| Count | 1 | Robot count in state, 16 slots for a decision |
| Session | 8 | Increasing publisher session ID |
| Sequence | 8 | State sequence or the sequence the decision evaluated |
| Time | 8 | Zero in state; target monotonic decision time in commands |

State has one 12-byte record per robot. Each record contains ID, moving flag,
battery percent, a zero byte, and signed 32-bit X and Y coordinates in
millimeters. IDs are unique in each frame and map to slots 0–15. Commands have
one byte per slot, ordered by ID. 0 means OK, 1 SLOW, and 2 STOP. An absent slot
receives STOP. Each packet ends with the four-byte IEEE CRC-32 over the preceding bytes.

A BEGIN frame uses sequence 1. The supervisor accepts a higher session once the
current one has no fresh state. Corrupt, duplicate, and rejected frames never
refresh the input watchdog. The simulator treats the initial acknowledgement as
session establishment and grants motion only when a decision matches a more
recent sent frame. A command's 150 ms lease starts when that frame was sent, so a
late decision cannot extend the lease after replay or delayed delivery.

The guard has its own configured UDP pair and can send `FLET-GUARD-STOP`.
This independently revokes motion in the simulator. The simulator opens a fresh
session and waits for new decisions. The command lease also expires if both
processes or the network are unavailable.

The local e-stop is latched by a file in the supervisor's working directory or
at the configured path. Use a location writable only by the operator and
accessible to the supervisor. Creating the file stops all slots. The operator
removes the file to resume evaluation against fresh state. A supervisor restart
preserves the file. This control is currently file-based.
