#include <assert.h>
#include <math.h>
#include "fleet_core.h"

int main(void)
{
    struct fleet_core core = {0};
    struct fleet_snapshot frame = {.present = 7, .points = {{0, 0}, {0.70, 0}, {1.30, 0}}};
    assert(fleet_evaluate(&core, 0).watchdog);
    assert(fleet_accept(&core, &frame, 100));
    assert(!fleet_accept(&core, &frame, 100));
    struct fleet_decision decision = fleet_evaluate(&core, 100);
    assert(!decision.watchdog);
    assert(decision.commands[0] == FLEET_SLOW);
    assert(decision.commands[1] == FLEET_STOP);
    assert(decision.commands[2] == FLEET_STOP);

    frame.points[0].x = NAN;
    assert(!fleet_accept(&core, &frame, 101));
    assert(!fleet_evaluate(&core, 100 + FLEET_FRAME_TIMEOUT_NS - 1).watchdog);
    decision = fleet_evaluate(&core, 100 + FLEET_FRAME_TIMEOUT_NS);
    assert(decision.watchdog);
    for (unsigned i = 0; i < FLEET_MAX_ROBOTS; ++i)
        assert(decision.commands[i] == FLEET_STOP);

    frame.points[0].x = -3;
    assert(fleet_accept(&core, &frame, 100 + FLEET_FRAME_TIMEOUT_NS));
    assert(fleet_evaluate(&core, 100 + FLEET_FRAME_TIMEOUT_NS).commands[0] == FLEET_OK);

    struct fleet_core planar = {0};
    struct fleet_snapshot northbound = {.present = 3, .points = {{0, 0}, {0, 1.2}}};
    assert(fleet_accept(&planar, &northbound, 100));
    assert(fleet_evaluate(&planar, 100).commands[0] == FLEET_OK);
    northbound.points[1].y = .85;
    assert(fleet_accept(&planar, &northbound, 101));
    assert(fleet_evaluate(&planar, 101).commands[0] == FLEET_SLOW);
    northbound.points[1].y = .60;
    assert(fleet_accept(&planar, &northbound, 102));
    assert(fleet_evaluate(&planar, 102).commands[0] == FLEET_STOP);

    struct fleet_core health = {0};
    struct fleet_snapshot solo = {.present = 1, .moving = 1, .health_known = 1, .battery = {20}};
    const uint64_t step = FLEET_FRAME_TIMEOUT_NS / 2;
    for (uint64_t now = 0; now <= FLEET_STUCK_NS; now += step)
        assert(fleet_accept(&health, &solo, now));
    decision = fleet_evaluate(&health, FLEET_STUCK_NS);
    assert(decision.stuck == 1 && decision.commands[0] == FLEET_STOP);
    assert(decision.low_battery == 1 && decision.commands[1] == FLEET_STOP);
    solo.points[0].x = FLEET_STUCK_M;
    solo.battery[0] = 10;
    assert(fleet_accept(&health, &solo, FLEET_STUCK_NS + step));
    decision = fleet_evaluate(&health, FLEET_STUCK_NS + step);
    assert(decision.stuck == 0 && decision.commands[0] == FLEET_STOP);
    solo.battery[0] = 20;
    assert(fleet_accept(&health, &solo, FLEET_STUCK_NS + 2 * step));
    decision = fleet_evaluate(&health, FLEET_STUCK_NS + 2 * step);
    assert(decision.low_battery == 1 && decision.commands[0] == FLEET_OK);
}
