#ifndef FLEET_CORE_H
#define FLEET_CORE_H

#include <stdbool.h>
#include "contact.h"

enum fleet_command { FLEET_OK, FLEET_SLOW, FLEET_STOP };

struct fleet_core {
    bool received_frame;
    uint64_t last_frame_ns;
    struct fleet_snapshot snapshot;
    struct fleet_point moving_origin[FLEET_MAX_ROBOTS];
    uint64_t moving_since_ns[FLEET_MAX_ROBOTS];
};

struct fleet_decision {
    bool watchdog;
    uint16_t low_battery, stuck;
    enum fleet_command commands[FLEET_MAX_ROBOTS];
};

bool fleet_accept(struct fleet_core *core, const struct fleet_snapshot *frame, uint64_t now_ns);
struct fleet_decision fleet_evaluate(const struct fleet_core *core, uint64_t now_ns);

#endif
