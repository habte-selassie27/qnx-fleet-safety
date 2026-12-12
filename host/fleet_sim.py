#!/usr/bin/env python3
"""Run a ten-robot warehouse scenario against the live QNX or Linux supervisor."""

import argparse
from contextlib import nullcontext
from dataclasses import asdict, dataclass
import errno
from itertools import combinations
import json
import logging
from math import dist
import os
import re
import select
import signal
from pathlib import Path
import socket
import struct
import subprocess
import tempfile
import time
import zlib

if __package__:
    from .warehouse import EPSILON, INTERSECTION_ENTRY, STAGING as WAREHOUSE_POSITIONS, Warehouse
else:
    from warehouse import EPSILON, INTERSECTION_ENTRY, STAGING as WAREHOUSE_POSITIONS, Warehouse

LOG = logging.getLogger("fleet-sim")
HEADER = struct.Struct("!4sBBBBQQQ")
ROBOT = struct.Struct("!BBBBii")
CRC = struct.Struct("!I")
PERIOD_NS = 50_000_000
LEASE_NS = 150_000_000
SESSION_RETRY_NS = 500_000_000
GUARD_STOP = b"FLET-GUARD-STOP"
OK, SLOW, STOP = range(3)
SCENARIOS = ("full", "normal", "congestion", "obstacle", "telemetry", "battery", "supervisor", "estop")
CONFIG = Path(__file__).resolve().parents[1] / "target/include/fleet_config.h"
SAFETY = {name: float(value) for name, value in re.findall(
    r"^#define (FLEET_(?:STOP_M|SLOW_M|BATTERY_STOP)|UPSTREAM_CONTACT_M) ([\d.]+)$",
    CONFIG.read_text(), re.MULTILINE,
)}


def frame_packet(session, sequence, positions, moving, batteries=None):
    begin = sequence == 1
    packet = HEADER.pack(b"FLET", 1, 1, int(begin), len(positions), session, sequence, 0)
    packet += b"".join(
        ROBOT.pack(index, int(moving[index]), batteries[index] if batteries else 80,
                   0, round(x * 1000), round(y * 1000))
        for index, (x, y) in enumerate(positions)
    )
    return packet + CRC.pack(zlib.crc32(packet))


def decode_command(packet):
    if len(packet) != HEADER.size + 16 + CRC.size:
        return None
    if CRC.unpack_from(packet, len(packet) - CRC.size)[0] != zlib.crc32(packet[:-CRC.size]):
        return None
    magic, version, kind, flags, count, session, sequence, stamp = HEADER.unpack_from(packet)
    commands = tuple(packet[HEADER.size:-CRC.size])
    if (magic, version, kind, count) != (b"FLET", 1, 2, 16) or flags & ~3 or max(commands) > STOP:
        return None
    return session, sequence, stamp, flags, commands


@dataclass
class Link:
    session: int
    robot_count: int = len(WAREHOUSE_POSITIONS)
    sequence: int = 1
    last_stamp: int = 0
    last_reply_ns: int = 0
    lease_from_ns: int = 0
    flags: int = 0

    def __post_init__(self):
        self.stops = (STOP,) * self.robot_count
        self.commands = self.stops
        self.sent = {}
        self.command_rtt_ms = None

    def publish(self, transport, now, positions, moving, batteries):
        packet = frame_packet(self.session, self.sequence, positions, moving, batteries)
        try:
            transport.send(packet)
        except OSError as error:
            if error.errno not in (errno.EAGAIN, errno.ECONNREFUSED, errno.ENETUNREACH,
                                   errno.EHOSTUNREACH, errno.ENOBUFS):
                raise
            return
        self.sent.setdefault(self.sequence, now)
        self.sent = {seq: sent for seq, sent in self.sent.items()
                     if now - sent < max(LEASE_NS, SESSION_RETRY_NS)}
        if self.last_stamp:
            self.sequence += 1

    def accept(self, packet, now):
        decoded = decode_command(packet)
        if decoded is None:
            return
        session, sequence, stamp, flags, commands = decoded
        if session != self.session or stamp <= self.last_stamp or sequence == 0:
            return
        self.last_stamp = stamp
        self.last_reply_ns = now
        sent = self.sent.get(sequence, 0)
        if flags:
            self.flags, self.commands = flags, self.stops
            return
        if sequence > 1 and sent and now - sent < LEASE_NS:
            self.flags, self.commands, self.lease_from_ns = flags, commands[:self.robot_count], sent
            self.command_rtt_ms = (now - sent) / 1e6

    def output(self, now):
        if self.flags & 2:
            return self.stops, "MANUAL E-STOP"
        if now - self.last_reply_ns < LEASE_NS and self.flags & 1:
            return self.stops, "WATCHDOG"
        if now - self.lease_from_ns >= LEASE_NS:
            return self.stops, "COMMAND LEASE EXPIRED"
        return self.commands, ("ALL OK", "COLLISION SLOW", "COLLISION STOP")[max(self.commands)]


def drain(transport, link, now):
    for _ in range(32):
        try:
            packet = transport.recv(256)
        except (BlockingIOError, ConnectionRefusedError):
            break
        link.accept(packet, now)


def wait_until(deadline):
    remaining = deadline - time.monotonic_ns()
    if remaining > 0:
        time.sleep(remaining / 1e9)
    return time.monotonic_ns()


def guard_stopped(guard):
    for _ in range(16):
        try:
            if guard.recv(64) == GUARD_STOP:
                return True
        except (BlockingIOError, ConnectionRefusedError):
            break
    return False


def close_process(child):
    if child and child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


@dataclass
class Walkthrough:
    stage: int = 1
    stage_tick: int = 0
    first_delivery_tick: int | None = None
    traffic_ready_tick: int | None = None
    stop_tick: int | None = None
    watchdog_ms: float | None = None
    blackout_ns: int | None = None
    stop_separation: float | None = None
    delivered_at_recovery: int = 0

    def enter(self, stage, tick):
        self.stage, self.stage_tick = stage, tick
        LOG.info("Walkthrough stage %d", stage)

    def prepare(self, warehouse, tick):
        if self.stage == 1 and any(robot.deliveries for robot in warehouse.robots):
            if self.first_delivery_tick is None:
                self.first_delivery_tick = tick
            elif tick >= self.first_delivery_tick + 20:
                warehouse.intersection = 0
                self.enter(2, tick)
        if self.stage == 2 and dist(warehouse.robots[0].position, INTERSECTION_ENTRY) < EPSILON:
            if self.traffic_ready_tick is None:
                self.traffic_ready_tick = tick
            elif tick >= self.traffic_ready_tick + 14:
                self.enter(3, tick)
        if self.stage == 3 and self.stop_tick is not None and tick >= self.stop_tick + 20:
            # The intentionally blocked pair is repositioned by the simulator operator.
            for robot, home in zip(warehouse.robots[:2], WAREHOUSE_POSITIONS[:2]):
                robot.position = home
            warehouse.intersection = None
            LOG.info("operator reset the simulated positions for the recovery scenario")
            self.enter(4, tick)
        if self.stage == 4 and tick == self.stage_tick + 18:
            LOG.info("External fault requested")

    def observe(self, warehouse, commands, status, tick, now, guard_seen, latched):
        if self.stage == 3 and self.stop_tick is None and status == "COLLISION STOP" and commands[:2] == (STOP, STOP):
            self.stop_tick = tick
            self.stop_separation = dist(warehouse.robots[0].position, warehouse.robots[1].position)
        if self.stage == 4:
            if self.blackout_ns is None:
                self.blackout_ns = now
            if self.watchdog_ms is None and status == "WATCHDOG":
                self.watchdog_ms = (now - self.blackout_ns) / 1e6
            if self.watchdog_ms is not None and guard_seen and latched and status == "ALL OK":
                self.delivered_at_recovery = sum(robot.deliveries for robot in warehouse.robots)
                self.enter(5, tick)


def simulate(transport, guard, duration, fault=None, *, scenario="full", capture=None, pause_file=None, seed=None):
    now = time.monotonic_ns()
    start = now
    deadline = start
    link = Link(time.time_ns(), last_reply_ns=now)
    previous = None
    seen = set()
    recovered = False
    guard_seen = False
    latched_after_restart = False
    warehouse = Warehouse(seed, obstacle_demo=scenario == "obstacle")
    LOG.info("Floor package seed: %d", warehouse.seed)
    moving = [False] * len(warehouse.robots)
    batteries = [80] * len(warehouse.robots)
    dt = PERIOD_NS / 1e9
    collision_demo = scenario in ("full", "congestion")
    walkthrough = Walkthrough() if scenario == "full" and fault is None else None
    if walkthrough:
        warehouse.assign(set())
        walkthrough.enter(1, 0)
    contact_pairs = set()
    contacts = 0
    telemetry_paused = False
    previous_held = False
    reported_obstacle = False
    tick = 0
    frame = 0
    while tick < round(duration * 1e9 / PERIOD_NS):
        now = wait_until(deadline)
        # Rebase after an overrun so a host stall cannot cause a burst of old ticks.
        deadline = max(deadline + PERIOD_NS, now)
        held = pause_file is not None and pause_file.exists()
        if not held:
            if fault:
                fault(tick)
            if walkthrough:
                walkthrough.prepare(warehouse, tick)
            if tick == 140 and fault is None and scenario in ("estop", "supervisor"):
                LOG.info("External fault requested")
            if tick == 80 and collision_demo and not walkthrough:
                for robot, home in zip(warehouse.robots[:2], WAREHOUSE_POSITIONS[:2]):
                    robot.position = home
                LOG.info("operator reset the simulated positions for the recovery scenario")
        guard_event = bool(guard and guard_stopped(guard))
        if guard_event:
            link = Link(max(time.time_ns(), link.session + 1), last_reply_ns=now)
            guard_seen = True
            LOG.info("guard sent independent STOP; negotiating a fresh session")
        link.command_rtt_ms = None
        drain(transport, link, now)
        if now - link.last_reply_ns >= SESSION_RETRY_NS:
            link = Link(max(time.time_ns(), link.session + 1), last_reply_ns=now)
        next_pause = (walkthrough.stage == 4 and tick - walkthrough.stage_tick < 11 if walkthrough
                      else scenario in ("full", "telemetry") and 90 <= tick < 101)
        if telemetry_paused != next_pause:
            LOG.info("telemetry %s", "paused" if next_pause else "resumed")
            telemetry_paused = next_pause
        batteries[-1] = int(SAFETY["FLEET_BATTERY_STOP"]) if scenario == "battery" and 100 <= tick < 155 else 80
        positions = [robot.position for robot in warehouse.robots]
        if not telemetry_paused:
            link.publish(transport, now, positions, moving, batteries)
        commands, status = link.output(now)
        if scenario == "battery" and status == "COLLISION STOP" and commands[-1] == STOP:
            status = "LOW BATTERY STOP"
        if walkthrough:
            walkthrough.observe(warehouse, commands, status, tick, now, guard_seen, latched_after_restart)

        policy_start = time.perf_counter_ns()
        conflict = None
        if walkthrough:
            conflict = {1: "standby", 2: "traffic", 3: "approach"}.get(walkthrough.stage)
        elif collision_demo and tick < 80:
            conflict = "approach"
        requests = warehouse.requests(commands, held, tick * dt, dt, conflict)
        if warehouse.obstacle_event and not reported_obstacle:
            LOG.info("Obstacle replan robot=%d waypoints=%d",
                     warehouse.obstacle_event["robot"] + 1, len(warehouse.obstacle_event["route"]))
            reported_obstacle = True
        policy_us = (time.perf_counter_ns() - policy_start) / 1e3
        headings = [robot.heading for robot in warehouse.robots]
        inventory = warehouse.inventory() if capture else None
        applied = warehouse.integrate(requests, commands, dt)
        moving = [bool(linear or angular) for linear, angular in applied]

        if capture or status != previous:
            distances = [(a, b, dist(positions[a], positions[b]))
                         for a, b in combinations(range(len(positions)), 2)]
            nearest = min(distance for _, _, distance in distances)
        if capture and (not held or held != previous_held or status != previous or guard_event):
            current_contacts = {(a, b) for a, b, distance in distances if distance < SAFETY["UPSTREAM_CONTACT_M"]}
            contacts += len(current_contacts - contact_pairs)
            contact_pairs = current_contacts
            observations = [min((distance, b if a == index else a) for a, b, distance in distances
                                if index in (a, b)) for index in range(len(positions))]
            events = []
            if guard_event:
                events.append(["Independent guard STOP", []])
            if status != previous:
                affected = [index for index, command in enumerate(commands) if command != OK]
                events.append([status, affected])
            json.dump({
                "index": frame, "time": (now - start) / 1e9, "elapsed": tick * PERIOD_NS / 1e9,
                "positions": positions, "headings": headings,
                "commands": [("OK", "SLOW", "STOP")[command] for command in commands],
                "requested": [linear for linear, _ in requests],
                "velocities": [linear for linear, _ in applied],
                "requestedAngular": [angular for _, angular in requests],
                "appliedAngular": [angular for _, angular in applied],
                "routes": [[warehouse.demo_target(index, conflict)] if conflict and index < 2 else robot.waypoints
                           for index, robot in enumerate(warehouse.robots)],
                "robots": [{"execution": "Paused" if held else robot.execution,
                            "mission": robot.mission.id if robot.mission else None, "cargo": robot.cargo}
                           for robot in warehouse.robots],
                "missions": [asdict(mission) for mission in warehouse.missions],
                "inventory": inventory,
                "obstacle": warehouse.obstacle_event,
                "seed": warehouse.seed,
                "directions": sorted(warehouse.directions),
                "movingSeconds": warehouse.moving_seconds,
                "congestionSeconds": warehouse.congestion_seconds,
                "intersection": warehouse.intersection,
                "batteries": batteries, "observations": observations,
                "trips": [robot.deliveries for robot in warehouse.robots],
                "contacts": contacts, "nearest": nearest, "status": status,
                "telemetryPaused": telemetry_paused, "held": held, "events": events,
                "policyUs": policy_us, "rttMs": link.command_rtt_ms, "duration": duration,
                "replyAgeMs": (now - link.last_reply_ns) / 1e6 if link.last_stamp else None,
                "leaseRemainingMs": max(0, LEASE_NS - (now - link.lease_from_ns)) / 1e6,
                "guardSeen": guard_seen,
                "walkthrough": asdict(walkthrough) if walkthrough else None,
            }, capture, separators=(",", ":"))
            capture.write("\n")
        seen.add(status)
        if guard_seen and status == "MANUAL E-STOP":
            latched_after_restart = True
        if guard_seen and status == "ALL OK":
            if fault and not latched_after_restart:
                raise RuntimeError("motion resumed before verifying the latched stop")
            recovered = True
        if status != previous:
            LOG.info("%.2fs  %-22s  separation=%.3f m",
                     (now - start) / 1e9, status, nearest)
            previous = status
        if not held:
            tick += 1
        previous_held = held
        frame += 1

    delivered = sum(robot.deliveries for robot in warehouse.robots)
    if walkthrough:
        if walkthrough.stage != 5 or delivered <= walkthrough.delivered_at_recovery:
            raise RuntimeError("Walkthrough did not verify all stages and a post-recovery delivery")
        LOG.info("Walkthrough verified: %d deliveries after recovery", delivered - walkthrough.delivered_at_recovery)
    if scenario == "obstacle":
        event = warehouse.obstacle_event
        if not event or not event["route"] or not any(
                mission.id == event["package"] and mission.storage_slot for mission in warehouse.missions):
            raise RuntimeError("Blocked-aisle scenario did not replan and store its original package")
        LOG.info("Obstacle delivery verified: %s", event["package"])
    LOG.info("Warehouse outcome directions=%d delivered=%d robots_delivered=%d",
             len(warehouse.directions), delivered,
             sum(robot.deliveries > 0 for robot in warehouse.robots))
    return seen, guard_seen, recovered


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=47000)
    parser.add_argument("--bind", default="0.0.0.0")
    parser.add_argument("--sim-port", type=int, default=47001)
    parser.add_argument("--duration", type=float, default=6.5)
    parser.add_argument("--local-supervisor", type=Path)
    parser.add_argument("--local-guard", type=Path)
    parser.add_argument("--guard-port", type=int, default=47002)
    parser.add_argument("--sim-guard-port", type=int, default=47003)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--scenario", choices=SCENARIOS, default="full")
    parser.add_argument("--capture", type=Path)
    parser.add_argument("--pause-file", type=Path)
    parser.add_argument("--seed", type=int, help="repeat a randomized floor package layout")
    parser.add_argument("--estop-file", type=Path, default=Path("fleet.estop"))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if args.verify and not (args.local_guard and args.local_supervisor):
        parser.error("--verify requires the local supervisor and guard")
    child = None
    with tempfile.TemporaryDirectory(prefix="fleet-demo-") as temporary:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as transport, \
                socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as guard:
            for link, local_port, peer_port in (
                (transport, args.sim_port, args.port),
                (guard, args.sim_guard_port, args.guard_port),
            ):
                link.bind((args.bind, local_port))
                link.connect((args.target, peer_port))
                link.setblocking(False)
            try:
                fault = None
                if args.local_supervisor:
                    local = transport.getsockname()[0]
                    estop = Path(temporary) / "fleet.estop" if args.verify else args.estop_file
                    command = [str(args.local_supervisor.resolve()), args.target, local,
                               str(args.port), str(args.sim_port), "0", str(estop)]
                    if args.local_guard:
                        command = [str(args.local_guard.resolve()), args.target, local,
                                   str(args.guard_port), str(args.sim_guard_port), *command]
                    child = subprocess.Popen(command, stdout=subprocess.PIPE if args.verify else None,
                                             text=True)
                    if args.verify:
                        if not select.select([child.stdout], [], [], 2)[0]:
                            raise RuntimeError("guard did not report its worker PID")
                        status = child.stdout.readline().strip()
                        if not status.startswith("supervisor pid="):
                            raise RuntimeError(f"unexpected guard startup: {status!r}")
                        pid = int(status.split("=", 1)[1])

                        def fault(tick):
                            if tick == 108:
                                estop.touch(exist_ok=False)
                            if tick == 118:
                                os.kill(pid, signal.SIGKILL)
                            if tick == 135:
                                estop.unlink()
                duration = max(args.duration, 8.0) if args.verify else args.duration
                if not args.local_supervisor:
                    # Prime the return path when the simulated actuator is behind QEMU forwarding.
                    guard.send(b"")
                LOG.info("Simulation started")
                output = args.capture.open("x", buffering=1) if args.capture else nullcontext()
                with output as capture:
                    seen, guard_seen, recovered = simulate(
                        transport, guard, duration, fault, scenario=args.scenario, capture=capture,
                        pause_file=args.pause_file, seed=args.seed,
                    )
                if child and child.poll() is not None:
                    raise RuntimeError(f"local runtime exited with code {child.returncode}")
                if args.verify:
                    expected = {"ALL OK", "COLLISION SLOW", "COLLISION STOP", "WATCHDOG", "MANUAL E-STOP"}
                    if expected - seen or not guard_seen or not recovered:
                        raise RuntimeError(
                            f"missing states={expected - seen}, guard={guard_seen}, recovery={recovered}"
                        )
                    LOG.info("live scenario checks passed")
            finally:
                close_process(child)


if __name__ == "__main__":
    main()
