#ifndef FLEET_TIMING_H
#define FLEET_TIMING_H

#include <stdint.h>
#include <time.h>

int fleet_timer_start(struct timespec *first_release, int priority);
int fleet_timer_wait(const struct timespec *deadline);
int fleet_timer_stop(void);
int fleet_measure_now(uint64_t *stamp);
uint64_t fleet_measure_ns(uint64_t start, uint64_t finish);

#endif
