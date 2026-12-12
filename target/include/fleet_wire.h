#ifndef FLEET_WIRE_H
#define FLEET_WIRE_H

#include "fleet_core.h"

#define FLEET_WIRE_MAX (36 + 12 * FLEET_MAX_ROBOTS)
#define FLEET_BEGIN 1u
#define FLEET_WATCHDOG 1u
#define FLEET_ESTOP 2u

struct fleet_wire_frame {
    uint64_t session, sequence;
    bool begin;
    struct fleet_snapshot snapshot;
};

struct fleet_receiver {
    struct fleet_core core;
    uint64_t session, sequence;
};

bool fleet_wire_decode(const unsigned char *bytes, size_t length, struct fleet_wire_frame *frame);
bool fleet_receive(struct fleet_receiver *receiver, const struct fleet_wire_frame *frame,
                   uint64_t arrival_ns);
size_t fleet_wire_command(unsigned char bytes[static FLEET_WIRE_MAX],
                          const struct fleet_receiver *receiver,
                          const struct fleet_decision *decision, uint64_t decision_ns,
                          bool estop);

#endif
