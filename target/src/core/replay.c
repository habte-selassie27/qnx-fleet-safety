#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <inttypes.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include "fleet_core.h"
#include "timing.h"

#define MAX_SAMPLES 12000
#define NS_PER_SECOND 1000000000ULL

struct sample {
    uint64_t elapsed_ns, period_ns, lateness_ns, decision_ns, frame_age_ns;
    unsigned slow_count, stop_count;
    bool watchdog;
};

static struct sample samples[MAX_SAMPLES];

static int monotonic_ns(uint64_t *value)
{
    struct timespec clock;
    if (clock_gettime(CLOCK_MONOTONIC, &clock) == -1)
        return -1;
    *value = (uint64_t)clock.tv_sec * NS_PER_SECOND + (uint64_t)clock.tv_nsec;
    return 0;
}

static struct timespec to_timespec(uint64_t ns)
{
    return (struct timespec){(time_t)(ns / NS_PER_SECOND), (long)(ns % NS_PER_SECOND)};
}

static void replay_frame(struct fleet_core *core, unsigned tick, uint64_t release_ns)
{
    /* Repeat a close pass, a publisher outage, and a fresh frame after recovery. */
    unsigned phase = tick % 40;
    if (phase >= 24 && phase < 30)
        return;
    double separation = 1.40;
    if (phase >= 8 && phase < 12)
        separation = 0.85;
    if (phase >= 12 && phase < 16)
        separation = 0.60;

    struct fleet_snapshot frame = {.present = UINT16_MAX};
    frame.points[1].x = separation;
    for (unsigned i = 2; i < FLEET_MAX_ROBOTS; ++i)
        frame.points[i].x = i * 3.0;
    (void)fleet_accept(core, &frame, release_ns);
}

static int collect(unsigned count, uint64_t first_ns)
{
    struct fleet_core core = {0};
    uint64_t previous_ns = 0;
    for (unsigned tick = 0; tick < count; ++tick) {
        uint64_t release_ns = first_ns + tick * FLEET_PERIOD_NS;
        struct timespec deadline = to_timespec(release_ns);
        if (fleet_timer_wait(&deadline) == -1)
            return -1;

        uint64_t wake_ns, begin_ns, end, start;
        if (monotonic_ns(&wake_ns) == -1)
            return -1;
        replay_frame(&core, tick, release_ns < wake_ns ? release_ns : wake_ns);
        if (monotonic_ns(&begin_ns) == -1 || fleet_measure_now(&start) == -1)
            return -1;
        struct fleet_decision decision = fleet_evaluate(&core, begin_ns);
        if (fleet_measure_now(&end) == -1)
            return -1;

        struct sample *sample = &samples[tick];
        sample->elapsed_ns = wake_ns >= first_ns ? wake_ns - first_ns : 0;
        sample->period_ns = tick > 0 ? wake_ns - previous_ns : 0;
        sample->lateness_ns = wake_ns > release_ns ? wake_ns - release_ns : 0;
        sample->decision_ns = fleet_measure_ns(start, end);
        sample->frame_age_ns = begin_ns - core.last_frame_ns;
        sample->watchdog = decision.watchdog;
        for (unsigned robot = 0; robot < FLEET_MAX_ROBOTS; ++robot) {
            sample->slow_count += decision.commands[robot] == FLEET_SLOW;
            sample->stop_count += decision.commands[robot] == FLEET_STOP;
        }
        previous_ns = wake_ns;
    }
    return 0;
}

static int print_samples(unsigned count)
{
    if (puts("tick,elapsed_ns,period_ns,lateness_ns,decision_ns,frame_age_ns,slow_count,stop_count,watchdog") == EOF)
        return -1;
    for (unsigned tick = 0; tick < count; ++tick) {
        const struct sample *s = &samples[tick];
        if (printf("%u,%" PRIu64 ",%" PRIu64 ",%" PRIu64 ",%" PRIu64 ",%" PRIu64 ",%u,%u,%d\n",
                   tick, s->elapsed_ns, s->period_ns, s->lateness_ns, s->decision_ns,
                   s->frame_age_ns, s->slow_count, s->stop_count, s->watchdog) < 0)
            return -1;
    }
    return fflush(stdout);
}

static long parse(const char *value, long minimum, long maximum)
{
    char *end;
    errno = 0;
    long number = strtol(value, &end, 10);
    return errno || end == value || *end || number < minimum || number > maximum ? -1 : number;
}

int main(int argc, char *argv[])
{
    long count = argc > 1 ? parse(argv[1], 2, MAX_SAMPLES) : 200;
    long priority = argc > 2 ? parse(argv[2], 0, 99) : 0;
    if (argc > 3 || count == -1 || priority == -1) {
        fprintf(stderr, "Usage: %s [samples: 2-%d] [FIFO priority: 0-99]\n", argv[0], MAX_SAMPLES);
        return EXIT_FAILURE;
    }
    if (priority > 0) {
        struct sched_param settings = {.sched_priority = (int)priority};
        if (sched_setscheduler(0, SCHED_FIFO, &settings) == -1) {
            perror("sched_setscheduler");
            return EXIT_FAILURE;
        }
    }

    uint64_t now;
    if (monotonic_ns(&now) == -1) {
        perror("clock_gettime");
        return EXIT_FAILURE;
    }
    uint64_t first_ns = now + 2 * FLEET_PERIOD_NS;
    struct timespec first_release = to_timespec(first_ns);
    int status = EXIT_SUCCESS;
    if (fleet_timer_start(&first_release, (int)priority) == -1) {
        perror("start periodic timer");
        status = EXIT_FAILURE;
    } else if (collect((unsigned)count, first_ns) == -1) {
        perror("collect timing samples");
        status = EXIT_FAILURE;
    }
    if (fleet_timer_stop() == -1) {
        perror("stop periodic timer");
        status = EXIT_FAILURE;
    }
    if (status == EXIT_SUCCESS && print_samples((unsigned)count) == -1) {
        perror("write CSV");
        status = EXIT_FAILURE;
    }
    return status;
}
