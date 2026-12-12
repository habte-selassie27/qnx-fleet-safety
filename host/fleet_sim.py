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
    from .warehouse import (EPSILON, INTERSECTION_ENTRY, STAGING as WAREHOUSE_POSITIONS, Warehouse,
                            nearest_obstacle_point, obstacle_distance)
else:
    from warehouse import (EPSILON, INTERSECTION_ENTRY, STAGING as WAREHOUSE_POSITIONS, Warehouse,
                           nearest_obstacle_point, obstacle_distance)

LOG = logging.getLogger("fleet-sim")
HEADER = struct.Struct("!4sBBBBQQQ")
ROBOT = struct.Struct("!BBBBii")
CRC = struct.Struct("!I")
PERIOD_NS = 50_000_000
LEASE_NS = 150_000_000
SESSION_RETRY_NS = 500_000_000
GUARD_STOP = b"FLET-GUARD-STOP"
OK, SLOW, STOP = range(3)
SCENARIOS = ("full", "normal", "congestion", "obstacle", "blocked", "keepout", "telemetry", "battery", "supervisor",
             "estop")
CONFIG = Path(__file__).resolve().parents[1] / "target/include/fleet_config.h"
SAFETY = {name: float(value) for name, value in re.findall(
    r"^#define (FLEET_(?:STOP_M|SLOW_M|BATTERY_STOP|KEEPOUT_SLOW_M|KEEPOUT_STOP_M)|UPSTREAM_CONTACT_M) ([\d.]+)$",
    CONFIG.read_text(), re.MULTILINE,
)}


# Fresh QNX decisions that permit motion. A docking speed limit is not a stop.
MOTION_PERMITTED = ("ALL OK", "KEEP-OUT SPEED LIMIT")
KEEPOUT_ROBOT = 4  # Default: the keep-out scenario injects a host planner fault into R05.
KEEPOUT_FAULT_TICK = 120
KEEPOUT_RELEASE_TICKS = 40  # Simulated operator repositions the stopped robot after 2 s.
CHASSIS_HALF_LENGTH = .31  # Displayed .62 m chassis; head-on contact below this centre distance.


def reason(status, commands, positions, previous=None):
    """Host-side label for a QNX SLOW/STOP. The wire carries only the command, so the host
    recomputes which configured condition explains it: robot separation or a fixed keep-out zone."""
    if status not in ("COLLISION SLOW", "COLLISION STOP"):
        return status
    level = max(commands)
    separation = SAFETY["FLEET_STOP_M"] if level == STOP else SAFETY["FLEET_SLOW_M"]
    keepout = SAFETY["FLEET_KEEPOUT_STOP_M"] if level == STOP else SAFETY["FLEET_KEEPOUT_SLOW_M"]
    flagged = [index for index, command in enumerate(commands) if command == level]
    if any(min((dist(positions[index], other) for j, other in enumerate(positions) if j != index),
               default=99) < separation for index in flagged):
        return status
    if any(obstacle_distance(positions[index]) < keepout for index in flagged):
        return "KEEP-OUT STOP" if level == STOP else "KEEP-OUT SPEED LIMIT"
    # A reply can lag a scripted reposition or a docking step by one cycle; keep the explained reason.
    if previous == ("KEEP-OUT STOP" if level == STOP else "KEEP-OUT SPEED LIMIT"):
        return previous
    return status


@dataclass
class KeepoutFault:
    robot: int
    origin: tuple
    heading: float
    target: tuple
    started: int
    start_distance: float = 0.0
    last_command: int = OK
    slow_distance: float | None = None
    crossing_command: int | None = None
    stopped: int | None = None
    released: int | None = None
    resumed: bool = False
    closest: float = 99.0
    stop_distance: float | None = None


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
            if self.watchdog_ms is not None and guard_seen and latched and status in MOTION_PERMITTED:
                self.delivered_at_recovery = sum(robot.deliveries for robot in warehouse.robots)
                self.enter(5, tick)


def keepout_step(warehouse, fault, tick, commands, requests, dt, robot_index=KEEPOUT_ROBOT,
                 fault_tick=KEEPOUT_FAULT_TICK):
    """Inject a host planner fault: drive one robot at full speed toward its nearest fixed obstacle
    with the host's own clearance check disabled, so only the QNX keep-out can stop it. Records the
    clearance at the first applied SLOW, the command applied on the step that crossed the STOP line,
    and the closest clearance. A simulated operator then repositions the stopped robot."""
    robot = warehouse.robots[robot_index]
    stop_m = SAFETY["FLEET_KEEPOUT_STOP_M"]
    if fault is None:
        if tick != fault_tick:
            return None, requests
        fault = KeepoutFault(robot_index, robot.position, robot.heading, nearest_obstacle_point(robot.position),
                             tick, obstacle_distance(robot.position))
        warehouse.planner_fault = robot_index
        LOG.info("Injected host planner fault: R%02d at (%.2f, %.2f) drives at the obstacle %.3f m away, "
                 "host clearance disabled", robot_index + 1, *robot.position, fault.start_distance)
    clearance = obstacle_distance(robot.position)
    fault.closest = min(fault.closest, clearance)
    if fault.released is None:
        if fault.crossing_command is None and clearance < stop_m:
            # The position now reflects the step integrated with last tick's command.
            fault.crossing_command = fault.last_command
        if fault.slow_distance is None and commands[robot_index] == SLOW:
            fault.slow_distance = clearance
        if fault.stopped is None and commands[robot_index] == STOP and clearance < stop_m:
            fault.stopped, fault.stop_distance = tick, clearance
        fault.last_command = commands[robot_index]
        if fault.stopped is not None and tick >= fault.stopped + KEEPOUT_RELEASE_TICKS:
            robot.position, robot.heading = fault.origin, fault.heading
            warehouse.planner_fault = None
            fault.released = tick
            LOG.info("operator repositioned R%02d outside the keep-out zone", robot_index + 1)
            return fault, requests
        requests = list(requests)
        requests[robot_index] = warehouse.steer(robot, fault.target, dt, .85)
    elif not fault.resumed and commands[robot_index] != STOP:
        # Released from STOP; the reposition point may still be inside the speed-limit band.
        fault.resumed = True
        LOG.info("R%02d released by QNX after the reposition (%s)", robot_index + 1, ("OK", "SLOW")[commands[robot_index]])
    return fault, requests

def simulate(transport, guard, duration, fault=None, *, scenario="full", capture=None, pause_file=None, seed=None,
             keepout_fault=(KEEPOUT_ROBOT, KEEPOUT_FAULT_TICK)):
    now = time.monotonic_ns()
    start = now
    deadline = start
    link = Link(time.time_ns(), last_reply_ns=now)
    previous = None
    seen = set()
    recovered = False
    guard_seen = False
    latched_after_restart = False
    warehouse = Warehouse(seed, obstacle_demo=scenario == "obstacle", blocked_demo=scenario == "blocked")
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
    keepout = None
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
        status = reason(status, commands, positions, previous)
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
        event = warehouse.obstacle_event
        if event and not reported_obstacle:
            if event["blocked"]:
                LOG.info("Obstacle blocks robot=%d with %s on board: no alternative route, waiting",
                         event["robot"] + 1, event["package"])
            else:
                LOG.info("Obstacle replan robot=%d waypoints=%d", event["robot"] + 1, len(event["route"]))
            reported_obstacle = True
        if warehouse.cleared_now:
            # Scripted simulated operator action, like the walkthrough's repositioning.
            LOG.info("operator cleared the blocking pallet after %.1f s of waiting", event["cleared"] - event["at"])
        if event and event["blocked"] and event["replanned"] is not None and reported_obstacle != "replanned":
            LOG.info("Blocked robot=%d replanned waypoints=%d", event["robot"] + 1, len(event["route"]))
            reported_obstacle = "replanned"
        if scenario == "keepout" and not held:
            keepout, requests = keepout_step(warehouse, keepout, tick, commands, requests, dt, *keepout_fault)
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
        if guard_seen and status in MOTION_PERMITTED:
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
    if scenario == "keepout":
        if keepout:
            crossing = ("OK full speed", "SLOW half speed", "STOP")[keepout.crossing_command] \
                if keepout.crossing_command is not None else "not crossed"
            LOG.info("Keep-out measurement: robot=R%02d start=%.3f m first_slow=%s stop_line_crossed_under=%s "
                     "stopped_at=%s closest=%.3f m released=%s", keepout.robot + 1, keepout.start_distance,
                     "none" if keepout.slow_distance is None else f"{keepout.slow_distance:.3f} m", crossing,
                     "none" if keepout.stop_distance is None else f"{keepout.stop_distance:.3f} m",
                     keepout.closest, keepout.resumed)
        if not keepout or keepout.stopped is None or not keepout.resumed:
            raise RuntimeError("Keep-out scenario did not record a QNX keep-out STOP and a release")
        if keepout.closest <= CHASSIS_HALF_LENGTH:
            raise RuntimeError(f"Faulted robot reached {keepout.closest:.3f} m from the obstacle")
        LOG.info("Keep-out stop verified: R%02d stopped %.3f m from the obstacle (closest %.3f m) and resumed",
                 keepout.robot + 1, keepout.stop_distance, keepout.closest)
    if scenario == "blocked":
        event = warehouse.obstacle_event
        mission = next((item for item in warehouse.missions if event and item.id == event["package"]), None)
        if (not event or not event["blocked"] or event["cleared"] is None or event["replanned"] is None
                or mission is None or mission.completed is None or mission.completed <= event["cleared"]):
            raise RuntimeError("Blocked-route scenario did not wait, clear, replan and store its package")
        LOG.info("Blocked-route delivery verified: %s waited %.1f s and was stored after the clear",
                 event["package"], event["cleared"] - event["at"])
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
    parser.add_argument("--fault-robot", type=int, choices=range(1, len(WAREHOUSE_POSITIONS) + 1),
                        default=KEEPOUT_ROBOT + 1, help="keepout scenario: robot that receives the planner fault")
    parser.add_argument("--fault-time", type=float, default=KEEPOUT_FAULT_TICK * PERIOD_NS / 1e9,
                        help="keepout scenario: simulated seconds before the planner fault")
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
                        keepout_fault=(args.fault_robot - 1, round(args.fault_time * 1e9 / PERIOD_NS)),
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
