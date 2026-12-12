#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>
#include "fleet_map.h"
#include "fleet_wire.h"
#include "live_net.h"
#include "timing.h"

#define NS_PER_SECOND UINT64_C(1000000000)

struct cycle_output {
    struct fleet_receiver receiver;
    struct fleet_decision decision;
    uint64_t timestamp_ns;
    bool estop;
};

struct live_link {
    int fd;
    const char *estop_path;
    pthread_mutex_t lock;
    atomic_bool stopped;
    struct fleet_receiver input;
    struct cycle_output output;
    bool estop;
};

static uint64_t monotonic_ns(void)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) == -1)
        return 0;
    return (uint64_t)now.tv_sec * NS_PER_SECOND + (uint64_t)now.tv_nsec;
}

static bool estop_active(const char *path)
{
    struct stat info;
    return lstat(path, &info) == 0 || errno != ENOENT;
}

static bool lock_link(struct live_link *link, bool wait)
{
    int rc = wait ? pthread_mutex_lock(&link->lock) : pthread_mutex_trylock(&link->lock);
    if (rc == 0)
        return true;
    if (!wait && rc == EBUSY)
        return false;
    atomic_store(&link->stopped, true);
    return false;
}

static void unlock_link(struct live_link *link)
{
    if (pthread_mutex_unlock(&link->lock) != 0)
        atomic_store(&link->stopped, true);
}

static bool retry_socket(int error)
{
    return error == EINTR || error == EAGAIN || error == EWOULDBLOCK ||
           error == ECONNREFUSED || error == ENOBUFS || error == EHOSTUNREACH ||
           error == ENETUNREACH;
}

static void *network_worker(void *arg)
{
    struct live_link *link = arg;
    struct fleet_receiver receiver = {0};
    struct pollfd event = {.fd = link->fd, .events = POLLIN};
    uint64_t published_ns = 0, report_ns = 0;
    uint16_t last_low_battery = 0, last_stuck = 0, last_keepout = 0;
    unsigned invalid = 0, rejected = 0, reported = 0;
    while (!atomic_load(&link->stopped)) {
        int ready = poll(&event, 1, 10);
        if (ready < 0 && errno == EINTR)
            continue;
        if (ready < 0) {
            perror("poll telemetry");
            break;
        }
        if (ready > 0) {
            unsigned char input[FLEET_WIRE_MAX + 1];
            ssize_t length = recv(link->fd, input, sizeof(input), 0);
            if (length >= 0) {
                struct fleet_wire_frame frame;
                uint64_t now = monotonic_ns();
                if (now == 0)
                    break;
                if (!fleet_wire_decode(input, (size_t)length, &frame))
                    ++invalid;
                else if (!fleet_receive(&receiver, &frame, now))
                    ++rejected;
            } else if (!retry_socket(errno)) {
                perror("receive telemetry");
                break;
            }
        }

        bool estop = estop_active(link->estop_path);
        if (!lock_link(link, true))
            break;
        link->input = receiver;
        link->estop = estop;
        struct cycle_output output = link->output;
        unlock_link(link);

        uint64_t now = monotonic_ns();
        if (now == 0)
            break;
        if (now - report_ns >= NS_PER_SECOND && invalid + rejected != reported) {
            fprintf(stderr, "telemetry invalid=%u rejected=%u\n", invalid, rejected);
            report_ns = now;
            reported = invalid + rejected;
        }
        if (output.timestamp_ns <= published_ns || now - output.timestamp_ns >= FLEET_FRAME_TIMEOUT_NS ||
            output.receiver.session != receiver.session)
            continue;
        unsigned char packet[FLEET_WIRE_MAX];
        size_t size = fleet_wire_command(packet, &output.receiver, &output.decision,
                                         output.timestamp_ns, estop || output.estop);
        ssize_t sent = send(link->fd, packet, size, 0);
        if (sent == (ssize_t)size) {
            published_ns = output.timestamp_ns;
            if (output.decision.low_battery != last_low_battery || output.decision.stuck != last_stuck) {
                last_low_battery = output.decision.low_battery;
                last_stuck = output.decision.stuck;
                fprintf(stderr, "fleet health low_battery_mask=0x%04x stuck_mask=0x%04x\n",
                        (unsigned)last_low_battery, (unsigned)last_stuck);
            }
            if (output.decision.keepout != last_keepout) {
                last_keepout = output.decision.keepout;
                fprintf(stderr, "fleet keep-out mask=0x%04x\n", (unsigned)last_keepout);
            }
        } else if (sent >= 0 || !retry_socket(errno)) {
            if (sent >= 0)
                errno = EIO;
            perror("send safety decision");
            break;
        }
    }
    atomic_store(&link->stopped, true);
    return NULL;
}

static int control_loop(struct live_link *link, int priority)
{
    if (priority) {
        struct sched_param settings = {.sched_priority = priority};
        if (sched_setscheduler(0, SCHED_FIFO, &settings) == -1)
            return -1;
    }
    uint64_t now = monotonic_ns();
    if (now == 0)
        return -1;
    uint64_t release_ns = now + FLEET_PERIOD_NS;
    struct timespec release = {(time_t)(release_ns / NS_PER_SECOND),
                               (long)(release_ns % NS_PER_SECOND)};
    if (fleet_timer_start(&release, priority) == -1)
        return -1;
    struct fleet_receiver current = {0};
    bool estop = true;
    while (!atomic_load(&link->stopped)) {
        release = (struct timespec){(time_t)(release_ns / NS_PER_SECOND),
                                    (long)(release_ns % NS_PER_SECOND)};
        if (fleet_timer_wait(&release) == -1)
            return -1;
        now = monotonic_ns();
        if (now == 0)
            return -1;
        if (now < release_ns)
            continue;
        if (lock_link(link, false)) {
            current = link->input;
            estop = link->estop;
            unlock_link(link);
        }
        now = monotonic_ns();
        if (now == 0)
            return -1;
        struct cycle_output output = {
            .receiver = current,
            .decision = fleet_evaluate(&current.core, now),
            .timestamp_ns = now,
            .estop = estop,
        };
        fleet_keepout(&current.core, fleet_map_zones, fleet_map_count, &output.decision);
        if (lock_link(link, false)) {
            link->output = output;
            unlock_link(link);
        }
        release_ns += FLEET_PERIOD_NS;
        if (release_ns <= now)
            release_ns += ((now - release_ns) / FLEET_PERIOD_NS + 1) * FLEET_PERIOD_NS;
    }
    errno = EIO;
    return -1;
}

int main(int argc, char *argv[])
{
    int port = argc > 3 ? fleet_parse_int(argv[3], 1, 65535) : 47000;
    int peer_port = argc > 4 ? fleet_parse_int(argv[4], 1, 65535) : 47001;
    int priority = argc > 5 ? fleet_parse_int(argv[5], 0, 99) : 0;
    if (argc < 3 || argc > 7 || port < 0 || peer_port < 0 || priority < 0) {
        fprintf(stderr, "Usage: %s BIND_IPV4 SIMULATOR_IPV4 [PORT [PEER_PORT [FIFO [ESTOP_FILE]]]]\n",
                argv[0]);
        return EXIT_FAILURE;
    }
    struct live_link link = {
        .fd = fleet_link_socket(argv[1], argv[2], (unsigned)port, (unsigned)peer_port),
        .estop_path = argc == 7 ? argv[6] : "fleet.estop",
        .lock = PTHREAD_MUTEX_INITIALIZER,
        .estop = true,
    };
    if (link.fd == -1) {
        perror("open telemetry socket");
        return EXIT_FAILURE;
    }
    atomic_init(&link.stopped, false);
    pthread_t worker;
    int rc = pthread_create(&worker, NULL, network_worker, &link);
    if (rc == 0) {
        fprintf(stderr, "fleet-supervisor 20 Hz requested_fifo=%d e-stop-file=%s keep-out-zones=%zu\n",
                priority, link.estop_path, fleet_map_count);
        if (control_loop(&link, priority) == -1)
            perror("control loop stopped");
        atomic_store(&link.stopped, true);
        if ((rc = pthread_join(worker, NULL)) != 0)
            fprintf(stderr, "join network worker: %s\n", strerror(rc));
        if (fleet_timer_stop() == -1)
            perror("stop live timer");
    } else {
        fprintf(stderr, "start network worker: %s\n", strerror(rc));
    }
    if (close(link.fd) == -1)
        perror("close telemetry socket");
    if ((rc = pthread_mutex_destroy(&link.lock)) != 0)
        fprintf(stderr, "destroy network mutex: %s\n", strerror(rc));
    return EXIT_FAILURE;
}
