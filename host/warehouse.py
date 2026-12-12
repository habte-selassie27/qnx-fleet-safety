"""Cardinal waypoint navigation and package handling for the host simulator."""

from dataclasses import dataclass, field
from heapq import heappop, heappush
from math import atan2, cos, dist, hypot, pi, sin, tau
from random import Random
from secrets import randbits

STAGING = ((-1.1, 0), (1.1, 0)) + tuple(
    (x, y) for y in (-4.2, -2.1, 2.1, 4.2) for x in (-3.2, 3.2)
)
RACKS = tuple((x, y) for y in (-5.85, 5.05) for x in (-6.35, -4.63, -2.91, 1.29, 3.01, 4.73))
RACK_SIZE = (1.59, .78)
BOUNDS = (-7.4, 7.4, -6.4, 6.4)
CLEARANCE = .38  # Encloses the displayed .62 m × .42 m chassis during rotation.
HANDLING_SECONDS = .25
INTERSECTION_WAIT_SECONDS = 40
BLOCKED_WAIT_SECONDS = 20  # A loaded robot with no route keeps its cargo and retries this long.
OPERATOR_CLEAR_SECONDS = 6  # Blocked-route demo: the simulated operator removes the pallet after this wait.
EPSILON = 1e-7
INTERSECTION_HOLD = ((-.85, 0), (.85, 0))
INTERSECTION_ENTRY = (-.30, 0)
CORRIDOR_HALF_WIDTH = 1.1  # Central couriers wait at x = ±1.1 m, outside FLEET_SLOW_M of x = 0.


FACTORY_MACHINES = (
    ("Production", -6.8, -3.5, 1.55, 1.45),
    ("Assembly", 5.25, -3.5, 1.55, 1.45),
    ("Raw materials", -6.8, 1.65, 1.55, 1.45),
    ("Finished goods", 5.25, 1.65, 1.55, 1.45),
)
STATIC_OBSTACLES = tuple((x, y, *RACK_SIZE) for x, y in RACKS) + tuple(
    item[1:] for item in FACTORY_MACHINES
)


def aisle_clear(start, end, obstacles=None):
    """Check a cardinal segment against inflated physical obstacles."""
    if abs(start[0] - end[0]) > EPSILON and abs(start[1] - end[1]) > EPSILON:
        return False
    obstacles = PHYSICAL_OBSTACLES if obstacles is None else obstacles
    left, right = sorted((start[0], end[0]))
    bottom, top = sorted((start[1], end[1]))
    west, east, south, north = BOUNDS
    return (west + CLEARANCE <= left <= right <= east - CLEARANCE
            and south + CLEARANCE <= bottom <= top <= north - CLEARANCE
            and not any(left < x + w + CLEARANCE and right > x - CLEARANCE
                        and bottom < y + d + CLEARANCE and top > y - CLEARANCE
                        for x, y, w, d in obstacles))


# Both central couriers share the vertical section through the intersection.
CENTRAL = (
    ((-1.1, 0), (-1.1, -1.15), (0, -1.15), (0, 1.15), (1.1, 1.15)),
    ((1.1, 0), (1.1, -1.15), (0, -1.15), (0, 1.15), (-1.1, 1.15)),
)
def side_aisle(home):
    x, y = home
    sign = -1 if x < 0 else 1
    pickup = (round(x - sign * .45, 2), y)
    bend = (pickup[0], round(y + (.38 if y < 0 else -.38), 2))
    return home, pickup, bend, (round(x + sign * .95, 2), bend[1])


SIDE = tuple(map(side_aisle, STAGING[2:]))
AISLES = CENTRAL + SIDE
STATIONS = tuple((route[0] if index < 2 else route[1], route[-1])
                 for index, route in enumerate(AISLES))
STORAGE_BAYS = tuple(
    (dispatch, (dispatch[0], dispatch[1] + .70) if index < 2 else
     (dispatch[0] + (.68 if dispatch[0] > 0 else -.68), dispatch[1]))
    for index, (_, dispatch) in enumerate(STATIONS)
)


# Side aisles stop at the unload pad, with storage on its far edge.
STORAGE_SLOTS = {
    f"S{index + 1:02}-{slot + 1}": (f"S{index + 1:02}", (round(x + offset, 3), y))
    for index, (_, (x, y)) in enumerate(STORAGE_BAYS)
    for slot, offset in enumerate((-.125, .125))
}
PHYSICAL_OBSTACLES = STATIC_OBSTACLES + tuple(
    (x - .26, y - .235, .52, .47) for _, (x, y) in STORAGE_BAYS
)
OBSTACLE_ROBOT = 2
_, _, OBSTACLE_BEND, OBSTACLE_GOAL = SIDE[0]
DETOUR = (OBSTACLE_BEND, (OBSTACLE_BEND[0], OBSTACLE_BEND[1] + .78),
          (OBSTACLE_GOAL[0], OBSTACLE_GOAL[1] + .78), OBSTACLE_GOAL)
BLOCKED_AISLE = (-3.57, OBSTACLE_BEND[1] - .15, .24, .30)


def obstacle_distance(point, obstacles=None):
    """Centre distance from a point to the nearest edge of a physical obstacle footprint."""
    obstacles = PHYSICAL_OBSTACLES if obstacles is None else obstacles
    return min(hypot(max(x - point[0], 0, point[0] - x - w), max(y - point[1], 0, point[1] - y - d))
               for x, y, w, d in obstacles)


def nearest_obstacle_point(point, obstacles=None):
    """Closest point on the nearest physical obstacle footprint."""
    obstacles = PHYSICAL_OBSTACLES if obstacles is None else obstacles
    return min(((min(max(point[0], x), x + w), min(max(point[1], y), y + d)) for x, y, w, d in obstacles),
               key=lambda corner: dist(point, corner))


def build_graph(aisles=AISLES):
    graph = {}
    for route in aisles:
        for start, end in zip(route, route[1:]):
            if not aisle_clear(start, end):
                raise ValueError(f"Warehouse aisle intersects a rack: {start} to {end}")
            graph.setdefault(start, set()).add(end)
            graph.setdefault(end, set()).add(start)
    return graph


GRAPH = build_graph()


def point_on_aisle(start, end, fraction):
    return tuple(round(a + (b - a) * fraction, 3) for a, b in zip(start, end))


def plan(start, goal, graph=GRAPH):
    """Return the shortest safe waypoint list, or None when unreachable."""
    if start not in graph or goal not in graph:
        return None
    cost = {start: 0.0}
    previous = {}
    queue = [(dist(start, goal), 0.0, start)]
    while queue:
        _, current_cost, point = heappop(queue)
        if current_cost != cost[point]:
            continue
        if point == goal:
            route = []
            while point != start:
                route.append(point)
                point = previous[point]
            return list(reversed(route))
        for neighbour in sorted(graph[point]):
            candidate = current_cost + dist(point, neighbour)
            if candidate < cost.get(neighbour, float("inf")):
                cost[neighbour] = candidate
                previous[neighbour] = point
                heappush(queue, (candidate + dist(neighbour, goal), candidate, neighbour))
    return None


@dataclass
class Mission:
    id: str
    pickup: tuple
    delivery: tuple
    storage_bay: str
    created: float = 0.0
    robot: int | None = None
    state: str = "Pending"
    picked_up: float | None = None
    completed: float | None = None
    reason: str | None = None
    storage_slot: str | None = None


@dataclass
class Robot:
    position: tuple
    heading: float = 0.0
    waypoints: list = field(default_factory=list)
    mission: Mission | None = None
    cargo: str | None = None
    handling: float = 0.0
    execution: str = "Idle"
    deliveries: int = 0
    reservation_wait: float = 0.0
    intersection_parked: bool = False
    blocked_since: float | None = None


class Warehouse:
    def __init__(self, seed=None, obstacle_demo=False, blocked_demo=False):
        self.seed = randbits(32) if seed is None else seed
        rng = Random(self.seed)
        self.robots = [Robot(home, pi if index % 2 else 0) for index, home in enumerate(STAGING)]
        first_pickups = list(STAGING[:2])
        second_pickups = list(STAGING[:2])
        aisles = list(CENTRAL)
        for side, (home, turn, bend, dispatch) in enumerate(SIDE):
            along_ingress = rng.choice((True, False))
            start, end = (home, turn) if along_ingress else (turn, bend)
            first = point_on_aisle(start, end, rng.uniform(.25, .81))
            second = point_on_aisle(bend, dispatch, rng.uniform(.26, .59))
            first_pickups.append(first)
            aisle = [home, turn, bend, second, dispatch]
            if (obstacle_demo or blocked_demo) and side == 0:
                second = point_on_aisle(home, turn, .94)
                aisle = [home, second, turn, bend, dispatch]
                if obstacle_demo:
                    aisles.append(DETOUR)
            second_pickups.append(second)
            aisle.insert(aisle.index(end), first)
            aisles.append(tuple(aisle))
        self.graph = self.base_graph = build_graph(aisles)
        self.missions = [Mission(f"M{batch * len(STATIONS) + index + 1:02}", pickup,
                                 STATIONS[index][1], f"S{index + 1:02}")
                         for batch, pickups in enumerate((first_pickups, second_pickups))
                         for index, pickup in enumerate(pickups)]
        self.slots = {slot: None for slot in STORAGE_SLOTS}
        self.obstacle_demo = obstacle_demo
        self.blocked_demo = blocked_demo
        self.obstacle_event = None
        self.obstacles = PHYSICAL_OBSTACLES
        self.cleared_now = False
        # Fault injection: this robot's host motion skips the clearance check (a planner fault).
        self.planner_fault = None
        self.intersection = None
        self.directions = set()
        self.moving_seconds = 0.0
        self.congestion_seconds = 0.0

    def inventory(self):
        """One record per package, including its current placement and handling history."""
        carried = {robot.cargo: index for index, robot in enumerate(self.robots) if robot.cargo}
        records = []
        for mission in self.missions:
            carrier = carried.get(mission.id)
            slot = mission.storage_slot
            if slot:
                state, position = "Stored", STORAGE_SLOTS[slot][1]
            elif carrier is not None:
                state, position = "Carrying", self.robots[carrier].position
            else:
                state = "Available" if mission.state in ("Pending", "Failed") else "Reserved"
                position = mission.pickup
            records.append({"id": mission.id, "state": state, "position": position,
                            "robot": mission.robot, "slot": slot, "bay": mission.storage_bay,
                            "pickedUp": mission.picked_up, "storedAt": mission.completed})
        return records

    def add_demo_obstacle(self, now):
        robot = self.robots[OBSTACLE_ROBOT]
        if (not (self.obstacle_demo or self.blocked_demo) or self.obstacle_event or not robot.cargo
                or dist(robot.position, OBSTACLE_BEND) > EPSILON):
            return
        upcoming = [point for point in robot.waypoints if point != OBSTACLE_BEND]
        if all(aisle_clear(a, b, (BLOCKED_AISLE,)) for a, b in
               zip([OBSTACLE_BEND, *upcoming], upcoming)):
            return
        self.obstacles = (*self.obstacles, BLOCKED_AISLE)
        self.graph = {point: {end for end in neighbours if aisle_clear(point, end, self.obstacles)}
                      for point, neighbours in self.graph.items()}
        robot.position = OBSTACLE_BEND
        routed = self.route(robot, robot.mission.delivery, now)
        if not routed:
            robot.mission.state = "Loaded"  # Retry planning every tick while waiting.
        self.obstacle_event = {"robot": OBSTACLE_ROBOT, "package": robot.cargo,
                               "at": now, "footprint": BLOCKED_AISLE,
                               "start": OBSTACLE_BEND, "previous": upcoming,
                               "route": robot.waypoints[:], "blocked": not routed,
                               "cleared": None, "replanned": now if routed else None}

    def clear_demo_obstacle(self, now):
        """Scripted operator action in the blocked-route demo: remove the pallet and restore the aisle."""
        event = self.obstacle_event
        robot = self.robots[OBSTACLE_ROBOT]
        if (not self.blocked_demo or not event or event["cleared"] is not None
                or robot.blocked_since is None or now - robot.blocked_since < OPERATOR_CLEAR_SECONDS):
            return False
        self.obstacles = PHYSICAL_OBSTACLES
        self.graph = self.base_graph
        event["cleared"] = now
        return True

    def note_replan(self, robot, now):
        event = self.obstacle_event
        if event and event["blocked"] and event["replanned"] is None and robot is self.robots[event["robot"]]:
            event["replanned"] = now
            event["route"] = robot.waypoints[:]

    def assign(self, excluded):
        pending = [mission for mission in self.missions if mission.state == "Pending"]
        available = {index for index, robot in enumerate(self.robots)
                     if index not in excluded and robot.mission is None and robot.execution == "Idle"
                     and not robot.intersection_parked}
        for mission in pending:
            candidates = []
            for index in sorted(available):
                position = self.robots[index].position
                route = plan(position, mission.pickup, self.graph)
                if route is not None:
                    length = sum(dist(a, b) for a, b in zip([position, *route], route))
                    candidates.append((length, index, route))
            if candidates:
                _, index, route = min(candidates)
                robot = self.robots[index]
                robot.mission, robot.waypoints = mission, route
                mission.robot, mission.state = index, "Assigned"
                available.remove(index)

    def route(self, robot, goal, now=0.0):
        path = plan(robot.position, goal, self.graph)
        if path is None and robot.cargo and robot.mission and robot.mission.state not in ("Completed", "Failed"):
            # Keep the package on board and wait in an explicit blocked state; advance() retries.
            if robot.blocked_since is None:
                robot.blocked_since = now
            robot.mission.reason = "Route blocked"
            robot.execution = "Route blocked"
            robot.waypoints = []
            return False
        if path is None:
            if robot.mission and robot.mission.state != "Completed":
                robot.mission.state = "Failed"
                robot.mission.reason = "Destination is unreachable"
            robot.execution = "Route blocked"
            robot.waypoints = []
            return False
        robot.waypoints = path
        robot.blocked_since = None
        return True

    def requests(self, commands, held, now, dt, conflict):
        if not held:
            self.assign({0, 1} if conflict else set())
        if not held:
            self.add_demo_obstacle(now)
            self.cleared_now = self.clear_demo_obstacle(now)
        actions = []
        waiting = False
        for index, (robot, command) in enumerate(zip(self.robots, commands)):
            if held:
                actions.append((0.0, 0.0))
                continue
            if index < 2 and conflict:
                target = self.demo_target(index, conflict)
                robot.execution = "Assigned" if conflict == "standby" else "Proximity test"
                if conflict == "traffic":
                    robot.execution = "Intersection approach"
                    if index != self.intersection and dist(robot.position, target) < EPSILON:
                        robot.execution = "Waiting for intersection"
                        waiting = True
                if command == 2:
                    robot.execution = "Safety hold"
                actions.append(self.steer(robot, target, dt, .60))
                continue
            if command == 2:
                robot.execution = "Safety hold"
                if robot.mission and robot.mission.state != "Completed":
                    robot.mission.reason = robot.execution
                actions.append(self.follow(robot, dt))
                continue
            if robot.mission is None:
                if robot.intersection_parked and self.intersection is None:
                    robot.intersection_parked = False
                robot.execution = "Parked at intersection" if robot.intersection_parked else "Idle"
                actions.append((0.0, 0.0))
                continue
            if index < 2 and self.intersection not in (None, index) and self.needs_corridor(robot):
                robot.execution = "Waiting for intersection"
                robot.mission.reason = robot.execution
                robot.reservation_wait += dt
                if robot.reservation_wait >= INTERSECTION_WAIT_SECONDS and robot.cargo is None:
                    robot.mission.state = "Failed"
                    robot.mission.reason = "Intersection wait timed out"
                    robot.mission = None
                    robot.waypoints = []
                    robot.intersection_parked = True
                    robot.execution = "Parked at intersection"
                waiting = True
                actions.append((0.0, 0.0))
                continue
            if index < 2:
                robot.reservation_wait = 0.0
            if robot.mission.state != "Failed":
                robot.mission.reason = None
            # SLOW is a speed limit; only STOP inhibits stationary package handling.
            self.advance(index, robot, now, dt, command != 2)
            if index < 2 and robot.mission is not None:
                # Reserve the shared corridor only while entering, inside, or leaving it.
                if self.needs_corridor(robot):
                    if self.intersection not in (None, index):
                        robot.execution = "Waiting for intersection"
                        waiting = True
                        actions.append((0.0, 0.0))
                        continue
                    self.intersection = index
                elif self.intersection == index:
                    self.intersection = None
            actions.append(self.follow(robot, dt))
        if waiting and not held:
            self.congestion_seconds += dt
        return actions

    @staticmethod
    def needs_corridor(robot):
        """True while a central courier is in, or about to enter, the shared corridor."""
        targets = robot.waypoints[:2]
        if targets and dist(robot.position, targets[0]) < EPSILON:
            targets = targets[1:]
        return any(abs(point[0]) < CORRIDOR_HALF_WIDTH - EPSILON
                   for point in (robot.position, *targets[:1]))

    def demo_target(self, index, conflict):
        if conflict == "approach":
            return (0, 0)
        if conflict == "traffic":
            if index == self.intersection and dist(self.robots[1].position, INTERSECTION_HOLD[1]) < EPSILON:
                return INTERSECTION_ENTRY
            return INTERSECTION_HOLD[index]
        return self.robots[index].position

    @staticmethod
    def steer(robot, target, dt, speed):
        x, y = robot.position
        dx, dy = target[0] - x, target[1] - y
        remaining = dist(robot.position, target)
        if remaining < EPSILON:
            return (0.0, 0.0)
        heading_error = (atan2(dy, dx) - robot.heading + pi) % tau - pi
        if abs(heading_error) > EPSILON:
            return (0.0, max(-3.6, min(3.6, heading_error / dt)))
        return (min(speed, remaining / dt), 0.0)

    def follow(self, robot, dt):
        return self.steer(robot, robot.waypoints[0], dt, .85) if robot.waypoints else (0.0, 0.0)

    def advance(self, index, robot, now, dt, handling_allowed):
        mission = robot.mission
        if mission.state == "Failed":
            robot.execution = "Route blocked"
            return
        if robot.waypoints and dist(robot.position, robot.waypoints[0]) < EPSILON:
            robot.position = robot.waypoints.pop(0)
        if mission.state == "Assigned":
            mission.state = "To pickup"
        elif mission.state == "To pickup" and not robot.waypoints and robot.position == mission.pickup:
            mission.state, robot.handling = "Picking up", HANDLING_SECONDS
        elif mission.state == "Picking up" and handling_allowed:
            robot.handling -= dt
            if robot.handling < EPSILON and robot.position == mission.pickup and robot.cargo is None:
                robot.cargo, mission.state = mission.id, "Loaded"
                mission.picked_up = now
        elif mission.state == "Loaded":
            if self.route(robot, mission.delivery, now):
                mission.state = "To delivery"
                self.note_replan(robot, now)
            elif robot.blocked_since is not None and now - robot.blocked_since >= BLOCKED_WAIT_SECONDS:
                mission.state, mission.reason = "Failed", "Destination is unreachable"
            else:
                return
        elif mission.state == "To delivery" and not robot.waypoints and robot.position == mission.delivery:
            mission.state, robot.handling = "Unloading", HANDLING_SECONDS
        elif mission.state == "Unloading" and handling_allowed:
            robot.handling -= dt
            if robot.handling < EPSILON and robot.position == mission.delivery and robot.cargo == mission.id:
                slot = next((key for key, (bay, _) in STORAGE_SLOTS.items()
                             if bay == mission.storage_bay and self.slots[key] is None), None)
                if slot is None:
                    mission.reason = "Storage full"
                    robot.execution = "Waiting for storage"
                    return
                self.slots[slot] = mission.id
                mission.storage_slot = slot
                robot.cargo = None
                mission.state, mission.completed = "Completed", now
                robot.deliveries += 1
                self.route(robot, STAGING[index], now)
        elif mission.state == "Completed" and not robot.waypoints:
            robot.mission = None
            if self.intersection == index:
                self.intersection = None
        robot.execution = "Idle" if robot.mission is None else (
            "Returning to staging" if mission.state == "Completed" else mission.state
        )

    def integrate(self, actions, commands, dt):
        applied = []
        for index, (robot, (linear, angular), command) in enumerate(zip(self.robots, actions, commands)):
            factor = (1.0, .5, 0.0)[command]
            linear, angular = linear * factor, angular * factor
            if linear:
                x, y = robot.position
                destination = (x + cos(robot.heading) * linear * dt, y + sin(robot.heading) * linear * dt)
                if index == self.planner_fault or aisle_clear(robot.position, destination, self.obstacles):
                    robot.position = destination
                    self.directions.add(("east", "north", "west", "south")[round(robot.heading / (pi / 2)) % 4])
                else:
                    linear = 0.0
            if angular:
                robot.heading = (robot.heading + angular * dt) % tau
            self.moving_seconds += dt if linear or angular else 0.0
            applied.append((linear, angular))
        return applied
