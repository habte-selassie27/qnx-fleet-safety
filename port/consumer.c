#include <stdio.h>
#include "contact.h"

int main(void)
{
    struct contact_monitor monitor = {0};
    struct fleet_snapshot robots = {.present = 3, .points = {{0.0, 0.0}, {0.35, 0.0}}};
    struct contact_event events[CONTACT_MAX_EVENTS];
    size_t count = contact_update(&monitor, &robots, events);
    if (count != 1 || events[0].state != CONTACT_TOUCH)
        return 1;
    printf("contact: robots %u and %u\n", events[0].left, events[0].right);
    return 0;
}
