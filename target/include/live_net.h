#ifndef LIVE_NET_H
#define LIVE_NET_H

#define FLEET_GUARD_STOP "FLET-GUARD-STOP"

int fleet_link_socket(const char *local_address, const char *peer_address,
                      unsigned local_port, unsigned peer_port);
int fleet_parse_int(const char *arg, int minimum, int maximum);

#endif
