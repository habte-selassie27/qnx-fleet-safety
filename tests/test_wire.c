#include <assert.h>
#include <string.h>
#include "fleet_wire.h"

int main(void)
{
    /* Golden frame built with the host network-order encoder. */
    const unsigned char golden[] = {
        0x46, 0x4c, 0x45, 0x54, 1, 1, 1, 2,
        0, 0, 0, 0, 0, 0, 0, 17,
        0, 0, 0, 0, 0, 0, 0, 1,
        0, 0, 0, 0, 0, 0, 0, 0,
        0, 1, 80, 0, 255, 255, 254, 12, 255, 255, 255, 6,
        1, 0, 80, 0, 0, 0, 1, 244, 0, 0, 1, 44,
        0x67, 0xfc, 0x70, 0x6f
    };

    struct fleet_wire_frame frame;
    assert(fleet_wire_decode(golden, sizeof(golden), &frame));
    assert(frame.session == 17 && frame.sequence == 1 && frame.begin);
    assert(frame.snapshot.present == 3 && frame.snapshot.moving == 1);
    assert(frame.snapshot.points[0].x == -0.5 && frame.snapshot.points[1].x == 0.5);
    assert(frame.snapshot.points[0].y == -0.25 && frame.snapshot.points[1].y == 0.30);
    assert(frame.snapshot.battery[0] == 80 && frame.snapshot.health_known == 3);

    unsigned char corrupt[sizeof(golden)];
    memcpy(corrupt, golden, sizeof(golden));
    corrupt[4] = 2;
    assert(!fleet_wire_decode(corrupt, sizeof(corrupt), &frame));
    memcpy(corrupt, golden, sizeof(golden));
    corrupt[39] ^= 1;
    assert(!fleet_wire_decode(corrupt, sizeof(corrupt), &frame));
    assert(!fleet_wire_decode(golden, sizeof(golden) - 1, &frame));
    assert(frame.sequence == 1 && frame.session == 17);

    struct fleet_receiver receiver = {0};
    assert(fleet_receive(&receiver, &frame, 100));
    assert(!fleet_receive(&receiver, &frame, 101));
    assert(receiver.core.last_frame_ns == 100);
    ++frame.session;
    assert(!fleet_receive(&receiver, &frame, 101));
    struct fleet_decision state = fleet_evaluate(&receiver.core, 100 + FLEET_FRAME_TIMEOUT_NS);
    assert(state.watchdog && state.commands[0] == FLEET_STOP);
    assert(fleet_receive(&receiver, &frame, 100 + FLEET_FRAME_TIMEOUT_NS));
    --frame.session;
    assert(!fleet_receive(&receiver, &frame, 100 + 2 * FLEET_FRAME_TIMEOUT_NS));

    state = fleet_evaluate(&receiver.core, receiver.core.last_frame_ns);
    unsigned char output[FLEET_WIRE_MAX];
    assert(fleet_wire_command(output, &receiver, &state, 50, true) == 52);
    assert(output[6] == FLEET_ESTOP && output[32] == FLEET_STOP);
}
