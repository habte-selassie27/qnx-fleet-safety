#include <math.h>
#include "fleet_core.h"

bool fleet_accept(struct fleet_core *core, const struct fleet_snapshot *frame, uint64_t now_ns)
{
    if (core->received_frame && now_ns <= core->last_frame_ns)
        return false;
    for (unsigned slot = 0; slot < FLEET_MAX_ROBOTS; ++slot) {
        if ((frame->present & (1u << slot)) &&
            (!isfinite(frame->points[slot].x) || !isfinite(frame->points[slot].y) ||
             ((frame->health_known & (1u << slot)) && frame->battery[slot] > 100)))
            return false;
    }
    for (unsigned slot = 0; slot < FLEET_MAX_ROBOTS; ++slot) {
        const unsigned bit = 1u << slot;
        if (!(frame->present & frame->moving & bit))
            continue;
        const struct fleet_point point = frame->points[slot];
        const struct fleet_point origin = core->moving_origin[slot];
        if (!(core->snapshot.present & core->snapshot.moving & bit) ||
            now_ns - core->last_frame_ns >= FLEET_FRAME_TIMEOUT_NS ||
            hypot(point.x - origin.x, point.y - origin.y) >= FLEET_STUCK_M) {
            core->moving_origin[slot] = point;
            core->moving_since_ns[slot] = now_ns;
        }
    }
    core->received_frame = true;
    core->last_frame_ns = now_ns;
    core->snapshot = *frame;
    return true;
}

struct fleet_decision fleet_evaluate(const struct fleet_core *core, uint64_t now_ns)
{
    struct fleet_decision decision = {0};
    decision.watchdog = !core->received_frame || now_ns < core->last_frame_ns ||
                        now_ns - core->last_frame_ns >= FLEET_FRAME_TIMEOUT_NS;
    for (unsigned left = 0; left < FLEET_MAX_ROBOTS; ++left) {
        if (decision.watchdog) {
            decision.commands[left] = FLEET_STOP;
            continue;
        }
        unsigned bit = 1u << left;
        if (!(core->snapshot.present & bit)) {
            decision.commands[left] = FLEET_STOP;
            continue;
        }
        if (core->snapshot.health_known & bit) {
            if (core->snapshot.battery[left] <= FLEET_BATTERY_WARN)
                decision.low_battery |= bit;
            if (core->snapshot.battery[left] <= FLEET_BATTERY_STOP)
                decision.commands[left] = FLEET_STOP;
        }
        if ((core->snapshot.moving & bit) && now_ns - core->moving_since_ns[left] >= FLEET_STUCK_NS) {
            decision.stuck |= bit;
            decision.commands[left] = FLEET_STOP;
        }
        for (unsigned right = left + 1; right < FLEET_MAX_ROBOTS; ++right) {
            unsigned pair = (1u << left) | (1u << right);
            if ((core->snapshot.present & pair) != pair)
                continue;
            enum contact_state contact = contact_classify(core->snapshot.points[left],
                                                          core->snapshot.points[right],
                                                          FLEET_STOP_M, FLEET_SLOW_M);
            enum fleet_command command = FLEET_OK;
            if (contact == CONTACT_TOUCH)
                command = FLEET_STOP;
            else if (contact == CONTACT_NEAR)
                command = FLEET_SLOW;
            if (command > decision.commands[left])
                decision.commands[left] = command;
            if (command > decision.commands[right])
                decision.commands[right] = command;
        }
    }
    return decision;
}

static double zone_distance(struct fleet_point point, const struct fleet_rect *zone)
{
    double dx = fmax(fmax(zone->x - point.x, point.x - (zone->x + zone->width)), 0.0);
    double dy = fmax(fmax(zone->y - point.y, point.y - (zone->y + zone->depth)), 0.0);
    return hypot(dx, dy);
}

void fleet_keepout(const struct fleet_core *core, const struct fleet_rect *zones, size_t count,
                   struct fleet_decision *decision)
{
    if (decision->watchdog)
        return;
    for (unsigned slot = 0; slot < FLEET_MAX_ROBOTS; ++slot) {
        if (!(core->snapshot.present & (1u << slot)))
            continue;
        double nearest = INFINITY;
        for (size_t index = 0; index < count; ++index)
            nearest = fmin(nearest, zone_distance(core->snapshot.points[slot], &zones[index]));
        enum fleet_command command = nearest < FLEET_KEEPOUT_STOP_M ? FLEET_STOP
                                     : nearest < FLEET_KEEPOUT_SLOW_M ? FLEET_SLOW : FLEET_OK;
        if (command != FLEET_OK)
            decision->keepout |= (uint16_t)(1u << slot);
        if (command > decision->commands[slot])
            decision->commands[slot] = command;
    }
}
