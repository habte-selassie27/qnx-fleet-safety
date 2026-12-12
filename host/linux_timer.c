#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include "timing.h"

int fleet_timer_start(struct timespec *first_release, int priority)
{
    (void)first_release;
    (void)priority;
    return 0;
}

int fleet_timer_wait(const struct timespec *deadline)
{
    int result;
    do {
        result = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, deadline, NULL);
    } while (result == EINTR);
    if (result == 0)
        return 0;
    errno = result;
    return -1;
}

int fleet_timer_stop(void)
{
    return 0;
}

int fleet_measure_now(uint64_t *stamp)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) == -1)
        return -1;
    *stamp = (uint64_t)now.tv_sec * 1000000000ULL + (uint64_t)now.tv_nsec;
    return 0;
}

uint64_t fleet_measure_ns(uint64_t start, uint64_t finish)
{
    return finish - start;
}
