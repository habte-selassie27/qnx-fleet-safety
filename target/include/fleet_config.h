#ifndef FLEET_CONFIG_H
#define FLEET_CONFIG_H

#define FLEET_MAX_ROBOTS 16
#define FLEET_HZ 20
#define FLEET_PERIOD_NS (1000000000ULL / FLEET_HZ)
#define FLEET_FRAME_TIMEOUT_NS 100000000ULL
#define FLEET_STUCK_NS 30000000000ULL
#define FLEET_STUCK_M 0.15
#define FLEET_BATTERY_STOP 10
#define FLEET_BATTERY_WARN 20
#define FLEET_STOP_M 0.70
#define FLEET_SLOW_M 1.00
#define UPSTREAM_CONTACT_M 0.50
#define UPSTREAM_NEAR_M 1.00
/* Fixed keep-out zones, measured from a robot's reported centre to the nearest edge of a
 * rack, machine or storage pallet footprint. STOP: the host broke its own 0.38 m planning
 * clearance (planned motion stays at or beyond 0.42 m). SLOW: a speed limit band wide enough
 * (12 cm, about three 50 ms steps at full speed) for half speed to apply before the STOP line.
 * Normal docking at storage pallets enters it briefly. Head-on chassis contact begins below 0.31 m. */
#define FLEET_KEEPOUT_SLOW_M 0.50
#define FLEET_KEEPOUT_STOP_M 0.38

#endif
