#include <math.h>
#include "contact.h"

enum contact_state contact_classify(struct fleet_point left, struct fleet_point right,
                                    double touch_m, double near_m)
{
    double distance = hypot(left.x - right.x, left.y - right.y);
    if (distance < touch_m)
        return CONTACT_TOUCH;
    return distance < near_m ? CONTACT_NEAR : CONTACT_CLEAR;
}

size_t contact_update(struct contact_monitor *monitor, const struct fleet_snapshot *snapshot,
                      struct contact_event events[static CONTACT_MAX_EVENTS])
{
    size_t count = 0;
    for (unsigned left = 0; left < FLEET_MAX_ROBOTS; ++left) {
        for (unsigned right = left + 1; right < FLEET_MAX_ROBOTS; ++right) {
            unsigned pair = (1u << left) | (1u << right);
            enum contact_state current = CONTACT_CLEAR;
            if ((snapshot->present & pair) == pair)
                current = contact_classify(snapshot->points[left], snapshot->points[right],
                                           UPSTREAM_CONTACT_M, UPSTREAM_NEAR_M);
            enum contact_state previous = monitor->state[left][right];
            if ((current == CONTACT_TOUCH && previous != CONTACT_TOUCH) ||
                (current == CONTACT_NEAR && previous == CONTACT_CLEAR)) {
                events[count++] = (struct contact_event){left, right, current};
            }
            monitor->state[left][right] = current;
        }
    }
    return count;
}
