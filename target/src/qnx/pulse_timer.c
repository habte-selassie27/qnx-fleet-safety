#define _QNX_SOURCE
#include <errno.h>
#include <signal.h>
#include <stdbool.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include "fleet_config.h"
#include "timing.h"

static int channel = -1;
static int connection = -1;
static timer_t timer;
static bool timer_created;
static double ns_per_cycle;

int fleet_timer_start(struct timespec *first_release, int priority)
{
    uint64_t cycles_per_sec = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    if (cycles_per_sec == 0) {
        errno = EINVAL;
        return -1;
    }
    ns_per_cycle = 1000000000.0 / (double)cycles_per_sec;
    channel = ChannelCreate(_NTO_CHF_PRIVATE | _NTO_CHF_FIXED_PRIORITY);
    if (channel == -1)
        return -1;
    connection = ConnectAttach(0, 0, channel, _NTO_SIDE_CHANNEL, 0);
    if (connection == -1)
        return -1;

    struct sigevent event;
    SIGEV_PULSE_INIT(&event, connection,
                     priority ? priority : SIGEV_PULSE_PRIO_INHERIT, _PULSE_CODE_MINAVAIL, 0);
    if (timer_create(CLOCK_MONOTONIC, &event, &timer) == -1)
        return -1;
    timer_created = true;

    struct itimerspec schedule = {
        .it_value = *first_release,
        .it_interval = {.tv_nsec = FLEET_PERIOD_NS},
    };
    return timer_settime(timer, TIMER_ABSTIME, &schedule, NULL);
}

int fleet_timer_wait(const struct timespec *deadline)
{
    (void)deadline;
    struct _pulse pulse;
    rcvid_t result;
    do {
        result = MsgReceive(channel, &pulse, sizeof(pulse), NULL);
        if (result > 0 && MsgError(result, ENOSYS) == -1 && errno != ESRCH)
            return -1;
    } while (result > 0 || (result == -1 && errno == EINTR) ||
             (result == 0 && pulse.code != _PULSE_CODE_MINAVAIL));
    return result == 0 ? 0 : -1;
}

int fleet_timer_stop(void)
{
    int error = 0;
    if (timer_created && timer_delete(timer) == -1)
        error = errno;
    if (connection != -1 && ConnectDetach(connection) == -1 && error == 0)
        error = errno;
    if (channel != -1 && ChannelDestroy(channel) == -1 && error == 0)
        error = errno;
    if (error == 0)
        return 0;
    errno = error;
    return -1;
}

int fleet_measure_now(uint64_t *stamp)
{
    *stamp = ClockCycles();
    return 0;
}

uint64_t fleet_measure_ns(uint64_t start, uint64_t finish)
{
    return (uint64_t)((finish - start) * ns_per_cycle);
}
