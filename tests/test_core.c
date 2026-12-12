#include <assert.h>
#include <math.h>
#include "fleet_core.h"
#include "fleet_map.h"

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

    /* Fixed keep-out: one 1 m x 10 m zone; robots 2 m apart approach its east face. */
    const struct fleet_rect zone = {0, 0, 1, 10};
    struct fleet_core keep = {0};
    struct fleet_snapshot approach = {.present = 15, .points = {
        {1 + FLEET_KEEPOUT_SLOW_M + .01, 1}, {1 + FLEET_KEEPOUT_SLOW_M - .01, 3},
        {1 + FLEET_KEEPOUT_STOP_M - .01, 5}, {.5, 7}}};
    assert(fleet_accept(&keep, &approach, 10));
    decision = fleet_evaluate(&keep, 10);
    fleet_keepout(&keep, &zone, 1, &decision);
    assert(decision.commands[0] == FLEET_OK);
    assert(decision.commands[1] == FLEET_SLOW);
    assert(decision.commands[2] == FLEET_STOP);
    assert(decision.commands[3] == FLEET_STOP);
    assert(decision.keepout == 14);
    /* Robots absent from telemetry keep their STOP; no zones leaves the decision unchanged. */
    assert(decision.commands[4] == FLEET_STOP && !(decision.keepout & 16));
    struct fleet_decision untouched = fleet_evaluate(&keep, 10);
    fleet_keepout(&keep, &zone, 0, &untouched);
    assert(untouched.keepout == 0 && untouched.commands[0] == FLEET_OK && untouched.commands[3] == FLEET_OK);
    /* Corner distance is Euclidean. */
    approach.points[0] = (struct fleet_point){1 + .37, -.37};
    assert(fleet_accept(&keep, &approach, 11));
    decision = fleet_evaluate(&keep, 11);
    fleet_keepout(&keep, &zone, 1, &decision);
    assert(decision.commands[0] == FLEET_OK);
    /* Keep-out never lowers a separation STOP, and it is not latched. */
    struct fleet_snapshot pair = {.present = 3, .points = {{1 + FLEET_KEEPOUT_SLOW_M - .01, 5},
                                                           {1 + FLEET_KEEPOUT_SLOW_M - .01, 5.5}}};
    assert(fleet_accept(&keep, &pair, 12));
    decision = fleet_evaluate(&keep, 12);
    fleet_keepout(&keep, &zone, 1, &decision);
    assert(decision.commands[0] == FLEET_STOP && decision.commands[1] == FLEET_STOP && decision.keepout == 3);
    pair.points[0].x = 3;
    pair.points[1] = (struct fleet_point){5, 8};
    assert(fleet_accept(&keep, &pair, 13));
    decision = fleet_evaluate(&keep, 13);
    fleet_keepout(&keep, &zone, 1, &decision);
    assert(decision.commands[0] == FLEET_OK && decision.keepout == 0);
    /* Watchdog STOP already covers every slot; keep-out does not report while stale. */
    decision = fleet_evaluate(&keep, 13 + FLEET_FRAME_TIMEOUT_NS);
    fleet_keepout(&keep, &zone, 1, &decision);
    assert(decision.watchdog && decision.keepout == 0);

    /* Every staging position in the generated warehouse map is clear of the keep-out band. */
    const struct fleet_point staging[] = {{-1.1, 0}, {1.1, 0}, {-3.2, -4.2}, {3.2, -4.2}, {-3.2, -2.1},
                                          {3.2, -2.1}, {-3.2, 2.1}, {3.2, 2.1}, {-3.2, 4.2}, {3.2, 4.2}};
    struct fleet_core floor = {0};
    struct fleet_snapshot homes = {.present = 1023};
    for (unsigned slot = 0; slot < 10; ++slot)
        homes.points[slot] = staging[slot];
    assert(fleet_map_count == 26);
    assert(fleet_accept(&floor, &homes, 1));
    decision = fleet_evaluate(&floor, 1);
    fleet_keepout(&floor, fleet_map_zones, fleet_map_count, &decision);
    assert(decision.keepout == 0);
}
