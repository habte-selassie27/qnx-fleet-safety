#include <assert.h>
#include <stdio.h>
#include "contact.h"

int main(void)
{
    struct contact_monitor monitor = {0};
    struct contact_event events[CONTACT_MAX_EVENTS];
    struct fleet_snapshot frame = {.present = (1u << 1) | (1u << 9)};
    frame.points[9].x = 1.00;
    assert(contact_update(&monitor, &frame, events) == 0);
    frame.points[9].x = 0.50;
    assert(contact_update(&monitor, &frame, events) == 1);
    assert(events[0].left == 1 && events[0].right == 9 && events[0].state == CONTACT_NEAR);
    assert(contact_update(&monitor, &frame, events) == 0);
    frame.points[9].x = 0.49;
    assert(contact_update(&monitor, &frame, events) == 1 && events[0].state == CONTACT_TOUCH);
    assert(contact_update(&monitor, &frame, events) == 0);
    frame.points[9].x = 0.50;
    assert(contact_update(&monitor, &frame, events) == 0);
    frame.points[9].x = 0.49;
    assert(contact_update(&monitor, &frame, events) == 1 && events[0].state == CONTACT_TOUCH);
    frame.present = 0;
    assert(contact_update(&monitor, &frame, events) == 0);
    frame.present = (1u << 1) | (1u << 9);
    assert(contact_update(&monitor, &frame, events) == 1);
    puts("contact port tests passed");
}
