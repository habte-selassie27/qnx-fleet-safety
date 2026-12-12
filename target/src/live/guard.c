#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/poll.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include "live_net.h"

extern char **environ;

static void stop_fleet(int fd)
{
    const char stop[] = FLEET_GUARD_STOP;
    if (send(fd, stop, sizeof(stop) - 1, 0) == -1)
        perror("guard fallback send");
}

static int wait_child(pid_t child, const sigset_t *signals)
{
    for (;;) {
        int signal;
        int rc = sigwait(signals, &signal);
        if (rc != 0)
            return rc;
        if (signal == SIGCHLD) {
            pid_t result = waitpid(child, NULL, WNOHANG);
            if (result == child)
                return 0;
            if (result == -1 && errno != EINTR)
                return errno;
            continue;
        }
        if (kill(child, SIGTERM) == -1 && errno != ESRCH)
            return errno;
        while (waitpid(child, NULL, 0) == -1) {
            if (errno != EINTR)
                return errno;
        }
        return ECANCELED;
    }
}

int main(int argc, char **argv)
{
    int port = argc > 3 ? fleet_parse_int(argv[3], 1, 65535) : -1;
    int peer_port = argc > 4 ? fleet_parse_int(argv[4], 1, 65535) : -1;
    if (argc < 8 || port < 0 || peer_port < 0) {
        fprintf(stderr, "Usage: %s BIND PEER GUARD_PORT SIM_GUARD_PORT SUPERVISOR [SUPERVISOR_ARGS...]\n",
                argv[0]);
        return EXIT_FAILURE;
    }

    sigset_t signals, child_mask;
    if (sigemptyset(&signals) == -1 || sigemptyset(&child_mask) == -1 ||
        sigaddset(&signals, SIGCHLD) == -1 || sigaddset(&signals, SIGTERM) == -1 ||
        sigaddset(&signals, SIGINT) == -1 || sigprocmask(SIG_BLOCK, &signals, NULL) == -1) {
        perror("initialize guard signals");
        return EXIT_FAILURE;
    }
    int fd = fleet_link_socket(argv[1], argv[2], (unsigned)port, (unsigned)peer_port);
    if (fd == -1) {
        perror("open guard socket");
        return EXIT_FAILURE;
    }

    posix_spawnattr_t attributes;
    int rc = posix_spawnattr_init(&attributes);
    if (rc != 0) {
        fprintf(stderr, "initialize spawn attributes: %s\n", strerror(rc));
        return EXIT_FAILURE;
    }
    rc = posix_spawnattr_setsigmask(&attributes, &child_mask);
    if (rc == 0)
        rc = posix_spawnattr_setflags(&attributes, POSIX_SPAWN_SETSIGMASK);
    while (rc == 0) {
        pid_t pid;
        rc = posix_spawn(&pid, argv[5], NULL, &attributes, &argv[5], environ);
        if (rc != 0) {
            stop_fleet(fd);
            break;
        }
        printf("supervisor pid=%ld\n", (long)pid);
        if (fflush(stdout) == EOF) {
            perror("write guard status");
        }
        rc = wait_child(pid, &signals);
        stop_fleet(fd);
        if (rc == 0) {
            fprintf(stderr, "supervisor exited; guard requested fallback STOP and is restarting\n");
            if (poll(NULL, 0, 200) == -1 && errno != EINTR)
                rc = errno;
        }
    }
    int result = posix_spawnattr_destroy(&attributes);
    if (result != 0) {
        fprintf(stderr, "destroy spawn attributes: %s\n", strerror(result));
        rc = result;
    }
    if (close(fd) == -1) {
        perror("close guard socket");
        rc = errno;
    }
    if (rc == ECANCELED)
        return EXIT_SUCCESS;
    fprintf(stderr, "guard stopped: %s\n", strerror(rc));
    return EXIT_FAILURE;
}
