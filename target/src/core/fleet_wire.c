#include <string.h>
#include "fleet_wire.h"

#define HEADER 32u
#define CRC_BYTES 4u
#define STATE_BYTES 12u
#define STATE 1u
#define COMMAND 2u

static uint32_t crc32(const unsigned char *bytes, size_t length)
{
    uint32_t crc = UINT32_MAX;
    for (size_t i = 0; i < length; ++i) {
        crc ^= bytes[i];
        for (unsigned bit = 0; bit < 8; ++bit)
            crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u)));
    }
    return ~crc;
}

static uint64_t read_uint(const unsigned char *bytes, size_t length)
{
    uint64_t value = 0;
    for (size_t i = 0; i < length; ++i)
        value = (value << 8) | bytes[i];
    return value;
}

static void write_uint(unsigned char *bytes, size_t length, uint64_t value)
{
    while (length > 0) {
        bytes[--length] = (unsigned char)value;
        value >>= 8;
    }
}

static double metres(const unsigned char *bytes)
{
    int64_t value = (int64_t)read_uint(bytes, 4);
    if (value > INT32_MAX)
        value -= INT64_C(4294967296);
    return (double)value / 1000.0;
}

bool fleet_wire_decode(const unsigned char *bytes, size_t length, struct fleet_wire_frame *frame)
{
    if (length < HEADER + CRC_BYTES || memcmp(bytes, "FLET", 4) != 0 ||
        bytes[4] != 1 || bytes[5] != STATE || bytes[6] > FLEET_BEGIN ||
        bytes[7] == 0 || bytes[7] > FLEET_MAX_ROBOTS ||
        length != HEADER + STATE_BYTES * bytes[7] + CRC_BYTES ||
        read_uint(bytes + 24, 8) != 0 ||
        read_uint(bytes + length - CRC_BYTES, CRC_BYTES) != crc32(bytes, length - CRC_BYTES))
        return false;

    struct fleet_wire_frame decoded = {
        .session = read_uint(bytes + 8, 8),
        .sequence = read_uint(bytes + 16, 8),
        .begin = bytes[6] == FLEET_BEGIN,
    };
    if (decoded.session == 0 || decoded.sequence == 0 ||
        (decoded.begin && decoded.sequence != 1))
        return false;

    for (unsigned i = 0; i < bytes[7]; ++i) {
        const unsigned char *robot = bytes + HEADER + STATE_BYTES * i;
        unsigned id = robot[0];
        if (id >= FLEET_MAX_ROBOTS || decoded.snapshot.present & (1u << id) ||
            robot[1] > 1 || robot[2] > 100 || robot[3] != 0)
            return false;
        decoded.snapshot.present |= 1u << id;
        decoded.snapshot.points[id] = (struct fleet_point){metres(robot + 4), metres(robot + 8)};
        if (robot[1])
            decoded.snapshot.moving |= 1u << id;
        decoded.snapshot.battery[id] = robot[2];
    }
    decoded.snapshot.health_known = decoded.snapshot.present;
    *frame = decoded;
    return true;
}

bool fleet_receive(struct fleet_receiver *receiver, const struct fleet_wire_frame *frame,
                   uint64_t arrival_ns)
{
    if (frame->session != receiver->session) {
        if (!frame->begin || frame->session <= receiver->session ||
            (receiver->core.received_frame &&
             (arrival_ns < receiver->core.last_frame_ns ||
              arrival_ns - receiver->core.last_frame_ns < FLEET_FRAME_TIMEOUT_NS)))
            return false;
    } else if (frame->sequence <= receiver->sequence) {
        return false;
    }

    struct fleet_core next = {0};
    if (frame->session == receiver->session)
        next = receiver->core;
    if (!fleet_accept(&next, &frame->snapshot, arrival_ns))
        return false;
    receiver->core = next;
    receiver->session = frame->session;
    receiver->sequence = frame->sequence;
    return true;
}

size_t fleet_wire_command(unsigned char bytes[static FLEET_WIRE_MAX],
                          const struct fleet_receiver *receiver,
                          const struct fleet_decision *decision, uint64_t decision_ns,
                          bool estop)
{
    const unsigned count = FLEET_MAX_ROBOTS;
    const size_t length = HEADER + count + CRC_BYTES;
    memcpy(bytes, "FLET", 4);
    bytes[4] = 1;
    bytes[5] = COMMAND;
    bytes[6] = (decision->watchdog ? FLEET_WATCHDOG : 0) | (estop ? FLEET_ESTOP : 0);
    bytes[7] = count;
    write_uint(bytes + 8, 8, receiver->session);
    write_uint(bytes + 16, 8, receiver->sequence);
    write_uint(bytes + 24, 8, decision_ns);
    for (unsigned i = 0; i < count; ++i)
        bytes[HEADER + i] = estop ? FLEET_STOP : decision->commands[i];
    write_uint(bytes + length - CRC_BYTES, CRC_BYTES, crc32(bytes, length - CRC_BYTES));
    return length;
}
