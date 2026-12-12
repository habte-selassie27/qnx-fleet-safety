#ifndef FLEET_CORE_H
#define FLEET_CORE_H

#include <stdbool.h>
#include <stddef.h>
#include "contact.h"

enum fleet_command { FLEET_OK, FLEET_SLOW, FLEET_STOP };

/* Axis-aligned fixed obstacle footprint: lower-left corner, width (x) and depth (y), metres. */
struct fleet_rect { double x, y, width, depth; };

struct fleet_core {
    bool received_frame;
    uint64_t last_frame_ns;
    struct fleet_snapshot snapshot;
    struct fleet_point moving_origin[FLEET_MAX_ROBOTS];
    uint64_t moving_since_ns[FLEET_MAX_ROBOTS];
};

struct fleet_decision {
    bool watchdog;
    uint16_t low_battery, stuck, keepout;
    enum fleet_command commands[FLEET_MAX_ROBOTS];
};

bool fleet_accept(struct fleet_core *core, const struct fleet_snapshot *frame, uint64_t now_ns);
struct fleet_decision fleet_evaluate(const struct fleet_core *core, uint64_t now_ns);

/* Raise each present robot's command when its reported centre is within FLEET_KEEPOUT_SLOW_M
 * (SLOW) or FLEET_KEEPOUT_STOP_M (STOP) of a zone. Commands are only ever raised, so STOP keeps
 * precedence. The check is not latched: it follows the latest accepted telemetry. It trusts
 * the reported positions and checks only the zones it is given. */
void fleet_keepout(const struct fleet_core *core, const struct fleet_rect *zones, size_t count,
                   struct fleet_decision *decision);

#endif
