#define _POSIX_C_SOURCE 200809L
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <unistd.h>
#include "live_net.h"

int fleet_link_socket(const char *local_address, const char *peer_address, unsigned local_port,
                       unsigned peer_port)
{
    struct sockaddr_in local = {.sin_family = AF_INET, .sin_port = htons(local_port)};
    struct sockaddr_in peer = {.sin_family = AF_INET, .sin_port = htons(peer_port)};
    if (inet_pton(AF_INET, local_address, &local.sin_addr) != 1 ||
        inet_pton(AF_INET, peer_address, &peer.sin_addr) != 1) {
        errno = EINVAL;
        return -1;
    }
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd == -1)
        return -1;
    if (fcntl(fd, F_SETFD, FD_CLOEXEC) == -1 ||
        fcntl(fd, F_SETFL, O_NONBLOCK) == -1 ||
        bind(fd, (struct sockaddr *)&local, sizeof(local)) == -1 ||
        connect(fd, (struct sockaddr *)&peer, sizeof(peer)) == -1) {
        int saved = errno;
        if (close(fd) == -1)
            perror("close after socket setup failure");
        errno = saved;
        return -1;
    }
    return fd;
}

int fleet_parse_int(const char *arg, int minimum, int maximum)
{
    char *end;
    errno = 0;
    long number = strtol(arg, &end, 10);
    return errno || end == arg || *end || number < minimum || number > maximum ? -1 : (int)number;
}
