#ifndef CONTACT_H
#define CONTACT_H

#include <stddef.h>
#include <stdint.h>
#include "fleet_config.h"

enum contact_state { CONTACT_CLEAR, CONTACT_NEAR, CONTACT_TOUCH };

struct fleet_point { double x, y; };

struct fleet_snapshot {
    /* A slot is a stable robot identity across snapshots. */
    uint16_t present, moving, health_known;
    unsigned char battery[FLEET_MAX_ROBOTS];
    struct fleet_point points[FLEET_MAX_ROBOTS];
};

struct contact_event {
    unsigned left, right;
    enum contact_state state;
};

struct contact_monitor {
    enum contact_state state[FLEET_MAX_ROBOTS][FLEET_MAX_ROBOTS];
};

#define CONTACT_MAX_EVENTS (FLEET_MAX_ROBOTS * (FLEET_MAX_ROBOTS - 1) / 2)

enum contact_state contact_classify(struct fleet_point left, struct fleet_point right,
                                    double touch_m, double near_m);

/* Zero-initialize the monitor before use. The event array holds every pair. */
size_t contact_update(struct contact_monitor *monitor, const struct fleet_snapshot *snapshot,
                      struct contact_event events[static CONTACT_MAX_EVENTS]);

#endif
